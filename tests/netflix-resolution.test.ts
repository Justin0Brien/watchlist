import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
vi.mock("../src/server/settings", () => ({
  getPrivateSettings: () => ({ tmdbToken: "test", country: "GB" }),
  getSetting: () => null,
}));
vi.mock("../src/server/integrations", () => ({
  integration: () => ({ key: null }),
  cachedAvailability: () => undefined,
}));
vi.mock("../src/server/tmdb", () => ({ searchTmdb: vi.fn() }));
vi.mock("../src/server/http", async (original) => ({
  ...(await original<typeof import("../src/server/http")>()),
  fetchJson: vi.fn(),
}));
let db: typeof import("../src/server/db").db;
let netflix: typeof import("../src/server/netflix");
let close: () => void;
let directory: string;
let search: ReturnType<typeof vi.fn>;
let fetch: ReturnType<typeof vi.fn>;
beforeAll(async () => {
  directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "watchlist-netflix-resolve-"),
  );
  process.env.DATA_DIR = directory;
  ({ db, closeDatabase: close } = await import("../src/server/db"));
  netflix = await import("../src/server/netflix");
  search = (await import("../src/server/tmdb")).searchTmdb as any;
  fetch = (await import("../src/server/http")).fetchJson as any;
});
afterAll(() => {
  close();
  fs.rmSync(directory, { recursive: true, force: true });
});
beforeEach(() => {
  db.exec(
    "DELETE FROM watch_events; DELETE FROM netflix_history; DELETE FROM episodes; DELETE FROM media_items; DELETE FROM metadata_cache; DELETE FROM netflix_resolution_attempts;",
  );
  search.mockReset();
  fetch.mockReset();
});
it("adds an exactly matched film to history-only library with the real Netflix date", async () => {
  netflix.importNetflix('Title,Date\n"A Film",2020-05-01');
  search.mockResolvedValue([
    {
      id: 123,
      kind: "movie",
      title: "A Film",
      imageUrl: "https://image.tmdb.org/t/p/w500/a.jpg",
    },
  ]);
  fetch.mockResolvedValue({
    id: 123,
    title: "A Film",
    release_date: "2019-01-01",
    genres: [],
    external_ids: { imdb_id: "tt123" },
  });
  await netflix.resolveNetflixHistory();
  expect(
    db
      .prepare(
        "SELECT kind,watched,last_watched_at,missing_from_jellyfin,tmdb_id FROM media_items",
      )
      .get(),
  ).toEqual({
    kind: "movie",
    watched: 1,
    last_watched_at: "2020-05-01",
    missing_from_jellyfin: 1,
    tmdb_id: "123",
  });
  expect(netflix.netflixSummary().matched).toBe(1);
});
it("retains ambiguous records without assigning a guessed media type", async () => {
  netflix.importNetflix('Title,Date\n"Ambiguous",2020-05-01');
  search.mockResolvedValue([
    { id: 1, kind: "movie", title: "Ambiguous" },
    { id: 2, kind: "series", title: "Ambiguous" },
  ]);
  await netflix.resolveNetflixHistory();
  expect(db.prepare("SELECT media_item_id FROM netflix_history").get()).toEqual(
    { media_item_id: null },
  );
  expect(db.prepare("SELECT COUNT(*) AS count FROM media_items").get()).toEqual(
    { count: 0 },
  );
});
it("a series title without episode evidence does not mark episodes watched", async () => {
  netflix.importNetflix('Title,Date\n"A Show",2020-05-01');
  search.mockResolvedValue([
    { id: 200, kind: "series", title: "A Show", imageUrl: null },
  ]);
  fetch.mockResolvedValue({
    id: 200,
    name: "A Show",
    genres: [],
    external_ids: {},
  });
  await netflix.resolveNetflixHistory();
  expect(
    db.prepare("SELECT COUNT(*) AS count FROM episodes WHERE watched=1").get(),
  ).toEqual({ count: 0 });
  expect(
    db
      .prepare(
        "SELECT media_item_id IS NOT NULL AS linked FROM netflix_history",
      )
      .get(),
  ).toEqual({ linked: 1 });
  expect(db.prepare("SELECT watched_at FROM watch_events").get()).toEqual({
    watched_at: "2020-05-01",
  });
});
it("continues through bounded batches instead of stopping after the first batch", async () => {
  netflix.importNetflix(
    'Title,Date\n"One",2020-05-01\n"Two",2020-05-01\n"Three",2020-05-01',
  );
  search.mockResolvedValue([]);
  const job = netflix.resolveNetflixHistory(2);
  expect(netflix.netflixResolving()).toBe(true);
  await job;
  expect(search).toHaveBeenCalledTimes(3);
  expect(netflix.netflixResolving()).toBe(false);
  expect(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM netflix_history WHERE media_item_id IS NULL",
      )
      .get(),
  ).toEqual({ count: 3 });
});

function seriesFixture(id: number, title: string, names: string[]) {
  fetch.mockImplementation(async (url: string) =>
    url.includes(`/season/`)
      ? {
          episodes: names.map((name, i) => ({
            name,
            season_number: 1,
            episode_number: i + 1,
            air_date: "2020-01-01",
          })),
        }
      : {
          id,
          name: title,
          genres: [],
          external_ids: {},
          seasons: [{ season_number: 1 }],
        },
  );
}

it("identifies Netflix episode names without season markers and preserves each viewing date", async () => {
  netflix.importNetflix(
    'Title,Date\n"The New Stanford Prison Experiment: Identity Crisis",2026-11-09\n"The New Stanford Prison Experiment: The Rebellion",2026-10-29',
  );
  search.mockImplementation(async (_token: string, q: string) =>
    q === "The New Stanford Prison Experiment"
      ? [{ id: 801, kind: "series", title: q }]
      : [],
  );
  seriesFixture(801, "The New Stanford Prison Experiment", [
    "Identity Crisis",
    "The Rebellion",
    "Unwatched",
  ]);
  await netflix.resolveNetflixHistory();
  expect(netflix.netflixSummary()).toEqual({ total: 2, matched: 2 });
  expect(
    db
      .prepare(
        "SELECT title,watched,watched_at FROM episodes ORDER BY episode_number",
      )
      .all(),
  ).toEqual([
    { title: "Identity Crisis", watched: 1, watched_at: "2026-11-09" },
    { title: "The Rebellion", watched: 1, watched_at: "2026-10-29" },
    { title: "Unwatched", watched: 0, watched_at: null },
  ]);
  expect(db.prepare("SELECT COUNT(*) AS count FROM media_items").get()).toEqual(
    { count: 1 },
  );
});

it("uses the complete title first for a movie containing a colon", async () => {
  netflix.importNetflix('Title,Date\n"A Film: A Subtitle",2020-05-01');
  search.mockResolvedValue([
    { id: 802, kind: "movie", title: "A Film: A Subtitle" },
  ]);
  fetch.mockResolvedValue({
    id: 802,
    title: "A Film: A Subtitle",
    genres: [],
    external_ids: {},
  });
  await netflix.resolveNetflixHistory();
  expect(search).toHaveBeenCalledTimes(1);
  expect(netflix.netflixSummary().matched).toBe(1);
  expect(db.prepare("SELECT kind,title FROM media_items").get()).toEqual({
    kind: "movie",
    title: "A Film: A Subtitle",
  });
});

it("does not guess a colon interpretation when the episode cannot be confirmed", async () => {
  netflix.importNetflix(
    'Title,Date\n"Trinity: The Boat Comes First",2026-12-06',
  );
  search.mockImplementation(async (_token: string, q: string) =>
    q === "Trinity" ? [{ id: 803, kind: "series", title: q }] : [],
  );
  seriesFixture(803, "Trinity", ["Different episode"]);
  await netflix.resolveNetflixHistory();
  expect(netflix.netflixSummary().matched).toBe(0);
  expect(db.prepare("SELECT COUNT(*) AS count FROM media_items").get()).toEqual(
    { count: 0 },
  );
});

it("manual identification connects sibling entries and rewatches to the library without marking other episodes", async () => {
  netflix.importNetflix(
    'Title,Date\n"Trinity: The Boat Comes First",2026-12-06\n"Trinity: Another episode",2026-12-07\n"Trinity: The Boat Comes First",2026-12-08',
  );
  seriesFixture(804, "Trinity", [
    "The Boat Comes First",
    "Another episode",
    "Unwatched",
  ]);
  const id = (
    db.prepare("SELECT id FROM netflix_history LIMIT 1").get() as { id: number }
  ).id;
  const result = await netflix.identifyNetflix(id, "series", 804);
  expect(result.item?.title).toBe("Trinity");
  expect(result.item?.historyOnly).toBe(true);
  expect(netflix.netflixSummary()).toEqual({ total: 3, matched: 3 });
  expect(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM watch_events WHERE episode_id IS NOT NULL",
      )
      .get(),
  ).toEqual({ count: 3 });
  expect(
    db.prepare("SELECT watched FROM episodes WHERE title='Unwatched'").get(),
  ).toEqual({ watched: 0 });
  await netflix.identifyNetflix(id, "series", 804);
  expect(db.prepare("SELECT COUNT(*) AS count FROM media_items").get()).toEqual(
    { count: 1 },
  );
  expect(
    db.prepare("SELECT COUNT(*) AS count FROM watch_events").get(),
  ).toEqual({ count: 3 });
});

it("rejects identification of a missing history entry before creating a library record", async () => {
  await expect(netflix.identifyNetflix(99999, "movie", 805)).rejects.toThrow(
    "not found",
  );
  expect(fetch).not.toHaveBeenCalled();
});

it("repairs previously imported records when local episode metadata becomes available", async () => {
  netflix.importNetflix('Title,Date\n"Local Show: Pilot",2020-05-01');
  db.prepare(
    "INSERT INTO media_items(jellyfin_id,kind,title,sort_title) VALUES ('local','series','Local Show','Local Show')",
  ).run();
  const mediaId = (
    db.prepare("SELECT id FROM media_items").get() as { id: number }
  ).id;
  db.prepare("UPDATE netflix_history SET media_item_id=?").run(mediaId);
  netflix.reconcileNetflix();
  expect(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM watch_events WHERE episode_id IS NULL",
      )
      .get(),
  ).toEqual({ count: 1 });
  db.prepare(
    "INSERT INTO episodes(media_item_id,title,season_number,episode_number) VALUES (?,'Pilot',2,4)",
  ).run(mediaId);
  netflix.reconcileNetflix();
  expect(netflix.netflixSummary().matched).toBe(1);
  expect(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM watch_events WHERE episode_id IS NULL",
      )
      .get(),
  ).toEqual({ count: 0 });
  expect(db.prepare("SELECT watched_at FROM episodes").get()).toEqual({
    watched_at: "2020-05-01",
  });
});

it("keeps ambiguous repeated episode names unresolved across seasons", async () => {
  netflix.importNetflix('Title,Date\n"Repeated: Pilot",2020-05-01');
  db.prepare(
    "INSERT INTO media_items(jellyfin_id,kind,title,sort_title) VALUES ('repeated','series','Repeated','Repeated')",
  ).run();
  const mediaId = (
    db.prepare("SELECT id FROM media_items").get() as { id: number }
  ).id;
  for (const season of [1, 2])
    db.prepare(
      "INSERT INTO episodes(media_item_id,title,season_number,episode_number) VALUES (?,'Pilot',?,1)",
    ).run(mediaId, season);
  netflix.reconcileNetflix();
  expect(netflix.netflixSummary().matched).toBe(0);
  expect(
    db.prepare("SELECT COUNT(*) AS count FROM episodes WHERE watched=1").get(),
  ).toEqual({ count: 0 });
});

it("handles colons inside both production and episode names", async () => {
  netflix.importNetflix(
    'Title,Date\n"A Show: Returns: Pilot: Part Two",2020-05-01',
  );
  search.mockImplementation(async (_token: string, q: string) =>
    q === "A Show: Returns" ? [{ id: 806, kind: "series", title: q }] : [],
  );
  seriesFixture(806, "A Show: Returns", ["Pilot: Part Two"]);
  await netflix.resolveNetflixHistory();
  expect(netflix.netflixSummary().matched).toBe(1);
  expect(db.prepare("SELECT title FROM media_items").get()).toEqual({
    title: "A Show: Returns",
  });
});

it("manual identification supports a different catalogue name for the same Netflix show", async () => {
  netflix.importNetflix(
    'Title,Date\n"Netflix Show Name: Pilot",2020-05-01\n"Netflix Show Name: Finale",2020-05-02',
  );
  seriesFixture(807, "Official Catalogue Name", ["Pilot", "Finale"]);
  const id = (
    db.prepare("SELECT id FROM netflix_history LIMIT 1").get() as { id: number }
  ).id;
  await netflix.identifyNetflix(id, "series", 807);
  expect(netflix.netflixSummary()).toEqual({ total: 2, matched: 2 });
});

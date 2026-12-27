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
  netflix.importNetflix('Title,Date\n"One",2020-05-01\n"Two",2020-05-01\n"Three",2020-05-01');
  search.mockResolvedValue([]);
  const job = netflix.resolveNetflixHistory(2);
  expect(netflix.netflixResolving()).toBe(true);
  await job;
  expect(search).toHaveBeenCalledTimes(3);
  expect(netflix.netflixResolving()).toBe(false);
  expect(db.prepare("SELECT COUNT(*) AS count FROM netflix_history WHERE media_item_id IS NULL").get()).toEqual({count:3});
});

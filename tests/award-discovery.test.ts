import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
vi.mock("../src/server/settings", () => ({
  getPrivateSettings: () => ({ tmdbToken: "test", country: "GB" }),
}));
vi.mock("../src/server/integrations", () => ({
  integration: () => ({ key: null, url: null }),
}));
vi.mock("../src/server/http", async (original) => ({
  ...(await original<typeof import("../src/server/http")>()),
  fetchJson: vi.fn(),
}));
let db: typeof import("../src/server/db").db;
let awards: typeof import("../src/server/award-discovery");
let directory: string;
let close: () => void;
let fetch: ReturnType<typeof vi.fn>;
beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "watchlist-awards-"));
  process.env.DATA_DIR = directory;
  ({ db, closeDatabase: close } = await import("../src/server/db"));
  awards = await import("../src/server/award-discovery");
  fetch = (await import("../src/server/http")).fetchJson as any;
});
afterAll(() => {
  close();
  fs.rmSync(directory, { recursive: true, force: true });
});
beforeEach(() => {
  db.exec(
    "DELETE FROM metadata_cache; DELETE FROM media_items; DELETE FROM discover_hidden;",
  );
  fetch.mockReset();
  fetch.mockImplementation(async (url: string) =>
    url.includes("wikidata")
      ? {
          results: {
            bindings: [
              {
                imdb: { value: "tt100" },
                awardLabel: { value: "Academy Award for Best Picture" },
              },
            ],
          },
        }
      : {
          movie_results: [
            {
              id: 100,
              title: "Award Film",
              overview: "",
              poster_path: null,
              backdrop_path: null,
              vote_average: 8,
              release_date: "2020-01-01",
            },
          ],
          tv_results: [],
        },
  );
});
it("returns source-backed winners with their specific award category", async () => {
  const result = await awards.awardDiscovery("best-picture");
  expect(result.items[0]).toMatchObject({
    id: 100,
    kind: "movie",
    awardTags: ["Academy Award for Best Picture"],
  });
});
it("excludes titles with media files but retains history-only titles", async () => {
  db.prepare(
    "INSERT INTO media_items(jellyfin_id,kind,title,sort_title,tmdb_id,missing_from_jellyfin) VALUES ('history','movie','Award Film','Award Film','100',1)",
  ).run();
  expect((await awards.awardDiscovery("best-picture")).items).toHaveLength(1);
  db.prepare("UPDATE media_items SET missing_from_jellyfin=0").run();
  expect((await awards.awardDiscovery("best-picture")).items).toHaveLength(0);
});
it("applies hide preferences even when winner results are cached", async () => {
  await awards.awardDiscovery("best-picture");
  db.prepare(
    "INSERT INTO discover_hidden(media_type,tmdb_id) VALUES ('movie',100)",
  ).run();
  expect((await awards.awardDiscovery("best-picture")).items).toHaveLength(0);
  expect(fetch).toHaveBeenCalledTimes(2);
});

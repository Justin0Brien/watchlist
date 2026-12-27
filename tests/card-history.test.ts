import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, afterAll, it, expect } from "vitest";
let db: typeof import("../src/server/db").db;
let repository: typeof import("../src/server/repository");
let close: () => void;
let directory: string;
beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "watchlist-card-events-"));
  process.env.DATA_DIR = directory;
  ({ db, closeDatabase: close } = await import("../src/server/db"));
  repository = await import("../src/server/repository");
  db.prepare(
    "INSERT INTO media_items(id,jellyfin_id,kind,title,sort_title) VALUES(1,'test','series','A programme','A programme')",
  ).run();
  db.prepare(
    "INSERT INTO episodes(id,media_item_id,title,season_number,episode_number) VALUES(1,1,'Episode eight',2,8),(2,1,'Episode two',2,2)",
  ).run();
});
afterAll(() => {
  close();
  fs.rmSync(directory, { recursive: true, force: true });
});
it("uses the actual latest viewing event rather than the largest episode ordinal", () => {
  db.prepare(
    "INSERT INTO watch_events(media_item_id,episode_id,watched_at,source) VALUES(1,1,'2026-01-01T20:00:00Z','manual'),(1,2,'2026-01-02T20:00:00Z','manual')",
  ).run();
  expect(repository.listRecentViewing()[0].episode?.episodeNumber).toBe(2);
});
it("honours a later rewatch and ignores future viewing timestamps", () => {
  db.prepare(
    "INSERT INTO watch_events(media_item_id,episode_id,watched_at,source) VALUES(1,1,'2026-01-03T20:00:00Z','manual'),(1,2,'2099-01-04T20:00:00Z','manual')",
  ).run();
  const recent = repository.listRecentViewing()[0];
  expect(recent.episode?.episodeNumber).toBe(8);
  expect(recent.watchedAt).toBe("2026-01-03T20:00:00Z");
  expect(recent.completion).toBe("completed");
});
it("retains real film runtime from Jellyfin for compact captions", () => {
  repository.importJellyfinItems([
    {
      Id: "film",
      Type: "Movie",
      Name: "A film",
      RunTimeTicks: 102 * 600000000,
    },
  ]);
  expect(
    repository.listMedia().find((item) => item.jellyfinId === "film")
      ?.runtimeMinutes,
  ).toBe(102);
});

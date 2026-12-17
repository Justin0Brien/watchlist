import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { baselineSchema, migrate, schemaVersion } from "../src/server/migrations";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "watchlist-migrate-"));
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

describe("upgrading an existing database", () => {
  it("backs up, keeps every title, and clears dates that came from bulk marking", () => {
    const db = new Database(path.join(directory, "watchlist.db"));
    db.exec(baselineSchema);
    db.prepare("INSERT INTO media_items (id, jellyfin_id, kind, title, sort_title, tracking_status, last_watched_at) VALUES (1, 'a', 'series', 'The Rookie', 'Rookie', 'paused', '2026-12-10 09:00:00')").run();
    db.prepare("INSERT INTO media_items (id, jellyfin_id, kind, title, sort_title, watched, last_watched_at) VALUES (2, 'b', 'movie', 'Dune', 'Dune', 1, '2026-11-01T20:00:00.000Z')").run();
    const insert = db.prepare("INSERT INTO episodes (media_item_id, title, season_number, episode_number, air_date, watched, watched_at) VALUES (1, ?, 1, ?, '2019-01-01', 1, ?)");
    // Four episodes ticked within one minute ("All aired watched"), one really watched.
    for (let number = 1; number <= 4; number += 1) insert.run(`Episode ${number}`, number, `2026-12-10 09:00:0${number}`);
    insert.run("Episode 5", 5, "2026-12-12T21:30:00.000Z");
    db.prepare("INSERT INTO netflix_history (title, watched_on, media_item_id) VALUES ('The Rookie: Season 1', '2026-12-01', 1)").run();

    migrate(db, directory);

    expect(db.pragma("user_version", { simple: true })).toBe(schemaVersion);
    expect(fs.readdirSync(path.join(directory, "backups")).some((file) => file.startsWith("watchlist-before-v"))).toBe(true);
    expect(db.prepare("SELECT tracking_status FROM media_items WHERE id = 1").get()).toEqual({ tracking_status: "archived" });

    const episodes = db.prepare("SELECT episode_number, watched, watched_at, watched_source FROM episodes ORDER BY episode_number").all() as Array<{ episode_number: number; watched: number; watched_at: string | null; watched_source: string | null }>;
    expect(episodes.every((episode) => episode.watched === 1)).toBe(true);
    expect(episodes.slice(0, 4).every((episode) => episode.watched_at === null && episode.watched_source === "bulk")).toBe(true);
    expect(episodes[4].watched_at).toBe("2026-12-12T21:30:00Z");

    const events = db.prepare("SELECT media_item_id, episode_id IS NOT NULL AS episode, watched_at FROM watch_events ORDER BY watched_at").all();
    expect(events).toEqual([
      { media_item_id: 2, episode: 0, watched_at: "2026-11-01T20:00:00Z" },
      { media_item_id: 1, episode: 0, watched_at: "2026-12-01" },
      { media_item_id: 1, episode: 1, watched_at: "2026-12-12T21:30:00Z" },
    ]);

    // Running again does nothing.
    migrate(db, directory);
    expect(db.prepare("SELECT COUNT(*) AS count FROM media_items").get()).toEqual({ count: 2 });
    db.close();
  });
});

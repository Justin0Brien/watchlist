import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config";

fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });

export const db = new Database(path.join(config.dataDir, "watchlist.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`
  CREATE TABLE IF NOT EXISTS service_media (
    service TEXT NOT NULL,
    external_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    tmdb_id TEXT,
    tvdb_id TEXT,
    title TEXT NOT NULL,
    year INTEGER,
    status TEXT,
    file_count INTEGER NOT NULL DEFAULT 0,
    episode_count INTEGER,
    monitored INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(service, external_id)
  );
  CREATE TABLE IF NOT EXISTS netflix_history (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    watched_on TEXT NOT NULL,
    media_item_id INTEGER REFERENCES media_items(id),
    episode_id INTEGER REFERENCES episodes(id),
    UNIQUE(title, watched_on)
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS media_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jellyfin_id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('series', 'movie')),
    title TEXT NOT NULL,
    sort_title TEXT NOT NULL,
    year INTEGER,
    overview TEXT,
    premiere_date TEXT,
    community_rating REAL,
    image_tag TEXT,
    backdrop_tag TEXT,
    tmdb_id TEXT,
    tvdb_id TEXT,
    imdb_id TEXT,
    tvmaze_id INTEGER,
    network TEXT,
    series_status TEXT,
    tracking_status TEXT NOT NULL DEFAULT 'following'
      CHECK (tracking_status IN ('following', 'paused', 'archived')),
    watched INTEGER NOT NULL DEFAULT 0,
    last_watched_at TEXT,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    missing_from_jellyfin INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_media_kind_status
    ON media_items(kind, tracking_status);
  CREATE INDEX IF NOT EXISTS idx_media_tvmaze
    ON media_items(tvmaze_id);

  CREATE TABLE IF NOT EXISTS episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_item_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    jellyfin_id TEXT UNIQUE,
    tvmaze_id INTEGER UNIQUE,
    title TEXT NOT NULL,
    season_number INTEGER NOT NULL DEFAULT 0,
    episode_number INTEGER NOT NULL DEFAULT 0,
    air_date TEXT,
    air_time TEXT,
    air_timestamp TEXT,
    runtime_minutes INTEGER,
    overview TEXT,
    image_url TEXT,
    watched INTEGER NOT NULL DEFAULT 0,
    watched_at TEXT,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(media_item_id, season_number, episode_number)
  );

  CREATE INDEX IF NOT EXISTS idx_episodes_air_timestamp
    ON episodes(air_timestamp);
  CREATE INDEX IF NOT EXISTS idx_episodes_media_watched
    ON episodes(media_item_id, watched);

  CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TEXT,
    items_imported INTEGER NOT NULL DEFAULT 0,
    schedules_updated INTEGER NOT NULL DEFAULT 0,
    message TEXT
  );
`);

export function closeDatabase() {
  db.close();
}

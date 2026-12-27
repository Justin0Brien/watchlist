import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

type Migration = { name: string; run: (db: Database.Database) => void };

/** The original (version 0) schema, created before migrations run. */
export const baselineSchema = `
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
`;

/** SQL that turns SQLite/Jellyfin timestamps into ISO UTC, keeping date-only values. */
const iso = (column: string) =>
  `CASE WHEN ${column} IS NULL THEN NULL WHEN length(${column}) = 10 THEN ${column} ELSE strftime('%Y-%m-%dT%H:%M:%SZ', ${column}) END`;

const migrations: Migration[] = [
  {
    name: "sections, viewing history and metadata",
    run(db) {
      db.exec(`
        CREATE TABLE media_items_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          jellyfin_id TEXT NOT NULL UNIQUE,
          kind TEXT NOT NULL CHECK (kind IN ('series', 'movie', 'sport')),
          title TEXT NOT NULL,
          sort_title TEXT NOT NULL,
          year INTEGER,
          overview TEXT,
          premiere_date TEXT,
          community_rating REAL,
          image_tag TEXT,
          backdrop_tag TEXT,
          poster_url TEXT,
          tmdb_id TEXT,
          tvdb_id TEXT,
          imdb_id TEXT,
          tvmaze_id INTEGER,
          sportarr_league_id INTEGER,
          network TEXT,
          series_status TEXT,
          tracking_status TEXT NOT NULL DEFAULT 'following'
            CHECK (tracking_status IN ('following', 'archived')),
          watched INTEGER NOT NULL DEFAULT 0,
          last_watched_at TEXT,
          unwatched_at TEXT,
          want_to_watch INTEGER NOT NULL DEFAULT 0,
          auto_request INTEGER NOT NULL DEFAULT 1,
          library_name TEXT,
          genres TEXT,
          keywords TEXT,
          studios TEXT,
          countries TEXT,
          official_rating TEXT,
          original_title TEXT,
          original_language TEXT,
          end_date TEXT,
          date_added TEXT,
          collections TEXT,
          award_tags TEXT,
          awards_text TEXT,
          ratings TEXT,
          awards_checked_at TEXT,
          omdb_checked_at TEXT,
          release_cinema TEXT,
          release_digital TEXT,
          release_physical TEXT,
          first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          missing_from_jellyfin INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO media_items_new (
          id, jellyfin_id, kind, title, sort_title, year, overview, premiere_date, community_rating,
          image_tag, backdrop_tag, tmdb_id, tvdb_id, imdb_id, tvmaze_id, network, series_status,
          tracking_status, watched, last_watched_at, first_seen_at, last_seen_at, missing_from_jellyfin
        )
        SELECT id, jellyfin_id, kind, title, sort_title, year, overview, premiere_date, community_rating,
          image_tag, backdrop_tag, tmdb_id, tvdb_id, imdb_id, tvmaze_id, network, series_status,
          CASE WHEN tracking_status = 'following' THEN 'following' ELSE 'archived' END,
          watched, ${iso("last_watched_at")}, first_seen_at, last_seen_at, missing_from_jellyfin
        FROM media_items;
        DROP TABLE media_items;
        ALTER TABLE media_items_new RENAME TO media_items;
        CREATE INDEX idx_media_kind_status ON media_items(kind, tracking_status);
        CREATE INDEX idx_media_tvmaze ON media_items(tvmaze_id);
        CREATE INDEX idx_media_tmdb ON media_items(tmdb_id);

        ALTER TABLE episodes ADD COLUMN watched_source TEXT;
        ALTER TABLE episodes ADD COLUMN unwatched_at TEXT;
        ALTER TABLE episodes ADD COLUMN in_library INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE episodes ADD COLUMN sportarr_id INTEGER;
        ALTER TABLE episodes ADD COLUMN round_name TEXT;
        ALTER TABLE episodes ADD COLUMN session_name TEXT;
        ALTER TABLE episodes ADD COLUMN venue TEXT;
        ALTER TABLE episodes ADD COLUMN monitored INTEGER;
        UPDATE episodes SET in_library = CASE WHEN jellyfin_id IS NOT NULL THEN 1 ELSE 0 END;
        UPDATE episodes SET watched_at = ${iso("watched_at")};

        -- Many episodes of one show stamped in the same minute were marked in
        -- bulk (here or in Jellyfin), not watched then. Netflix dates are
        -- date-only and are real viewing days, so they are left alone.
        UPDATE episodes SET watched_at = NULL, watched_source = 'bulk'
        WHERE watched = 1 AND length(watched_at) > 10
          AND (media_item_id, substr(watched_at, 1, 16)) IN (
            SELECT media_item_id, substr(watched_at, 1, 16) FROM episodes
            WHERE watched = 1 AND length(watched_at) > 10
            GROUP BY 1, 2 HAVING COUNT(*) >= 3
          );
        UPDATE episodes SET watched_source = CASE
            WHEN watched_at IS NULL THEN 'bulk'
            WHEN length(watched_at) = 10 THEN 'netflix'
            WHEN jellyfin_id IS NOT NULL THEN 'jellyfin'
            ELSE 'manual' END
        WHERE watched = 1 AND watched_source IS NULL;

        CREATE TABLE watch_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          media_item_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
          episode_id INTEGER REFERENCES episodes(id) ON DELETE CASCADE,
          watched_at TEXT NOT NULL,
          source TEXT NOT NULL CHECK (source IN ('jellyfin', 'netflix', 'manual')),
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE UNIQUE INDEX idx_watch_events_unique ON watch_events(media_item_id, IFNULL(episode_id, 0), watched_at);
        CREATE INDEX idx_watch_events_recent ON watch_events(watched_at);

        INSERT OR IGNORE INTO watch_events (media_item_id, episode_id, watched_at, source)
          SELECT media_item_id, episode_id, watched_on, 'netflix' FROM netflix_history WHERE media_item_id IS NOT NULL;
        INSERT OR IGNORE INTO watch_events (media_item_id, episode_id, watched_at, source)
          SELECT media_item_id, id, watched_at, watched_source FROM episodes
          WHERE watched = 1 AND watched_at IS NOT NULL AND watched_source IN ('jellyfin', 'manual');
        INSERT OR IGNORE INTO watch_events (media_item_id, episode_id, watched_at, source)
          SELECT id, NULL, last_watched_at, CASE WHEN length(last_watched_at) = 10 THEN 'netflix' ELSE 'jellyfin' END
          FROM media_items WHERE kind = 'movie' AND watched = 1 AND last_watched_at IS NOT NULL;
        -- Series "last watched" is now derived from real viewing events.
        UPDATE media_items SET last_watched_at = NULL WHERE kind != 'movie';

        DROP TABLE service_media;
        CREATE TABLE service_media (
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
          original_language TEXT,
          network TEXT,
          collection_title TEXT,
          collection_tmdb_id TEXT,
          in_cinemas TEXT,
          digital_release TEXT,
          physical_release TEXT,
          next_airing TEXT,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(service, external_id)
        );
        CREATE INDEX idx_service_media_tmdb ON service_media(kind, tmdb_id);

        CREATE TABLE request_cache (
          media_type TEXT NOT NULL,
          tmdb_id TEXT NOT NULL,
          request_id INTEGER,
          request_status INTEGER,
          media_status INTEGER,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(media_type, tmdb_id)
        );
        CREATE TABLE auto_request_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          media_item_id INTEGER REFERENCES media_items(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          seasons TEXT NOT NULL,
          result TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE discover_hidden (
          media_type TEXT NOT NULL,
          tmdb_id INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(media_type, tmdb_id)
        );
        CREATE TABLE tmdb_cache (
          media_type TEXT NOT NULL,
          tmdb_id INTEGER NOT NULL,
          data TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(media_type, tmdb_id)
        );
      `);
    },
  },
  {
    name: "people and episode credits",
    run(db) {
      db.exec(`
        CREATE TABLE metadata_cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT NOT NULL, image_url TEXT);
        CREATE TABLE credits (
          source_key TEXT NOT NULL, person_id INTEGER NOT NULL REFERENCES people(id),
          kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, season INTEGER NOT NULL DEFAULT -1,
          episode INTEGER NOT NULL DEFAULT -1, credit_type TEXT NOT NULL, role TEXT NOT NULL,
          PRIMARY KEY(source_key, person_id, credit_type, role)
        );
        CREATE INDEX idx_credits_person ON credits(person_id, kind, tmdb_id, season, episode);
      `);
    },
  },
  { name: "Netflix metadata resolution queue", run(db) { db.exec("CREATE TABLE netflix_resolution_attempts (title_key TEXT PRIMARY KEY, last_attempt INTEGER NOT NULL)"); } },

  { name: "runtime and episode coverage for compact cards", run(db) { db.exec("ALTER TABLE media_items ADD COLUMN runtime_minutes REAL; ALTER TABLE media_items ADD COLUMN schedule_complete INTEGER NOT NULL DEFAULT 0"); } },

];

export const schemaVersion = migrations.length;

export function migrate(db: Database.Database, dataDir: string) {
  const current = db.pragma("user_version", { simple: true }) as number;
  if (current >= migrations.length) return;
  const hasData = (db.prepare("SELECT COUNT(*) AS count FROM media_items").get() as { count: number }).count > 0;
  if (hasData) {
    const directory = path.join(dataDir, "backups");
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    db.prepare("VACUUM INTO ?").run(path.join(directory, `watchlist-before-v${migrations.length}-${stamp}.db`));
  }
  db.pragma("foreign_keys = OFF");
  try {
    for (let version = current; version < migrations.length; version += 1) {
      db.transaction(() => {
        const before = (db.pragma("foreign_key_check") as unknown[]).length;
        migrations[version].run(db);
        const after = (db.pragma("foreign_key_check") as unknown[]).length;
        if (after > before) throw new Error(`Migration "${migrations[version].name}" left ${after - before} broken references`);
        db.pragma(`user_version = ${version + 1}`);
      })();
    }
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

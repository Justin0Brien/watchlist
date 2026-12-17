import { db } from "./db";
import { HttpError } from "./http";
import { canWatch } from "../shared/media";
import type { EpisodeState, FilmState, HistoryChange, WatchedSource } from "../shared/types";

/**
 * Viewing history rules
 * - A real viewing (Jellyfin playback, a Netflix CSV row, or ticking one
 *   episode/film "today") gets a date and a row in watch_events, which feeds
 *   "Recently watched".
 * - Marking several episodes at once is record-keeping: they become watched
 *   with no date and no activity row.
 * - Un-ticking records unwatched_at, so a later sync only re-ticks it if
 *   Jellyfin reports a newer playback than the un-tick.
 */

export function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function toIso(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Would a viewing at `at` override an explicit un-tick? */
export function acceptsViewing(unwatchedAt: string | null, at: string | null): boolean {
  if (!unwatchedAt) return true;
  return Boolean(at && at > unwatchedAt);
}

interface EpisodeRow {
  id: number;
  media_item_id: number;
  watched: number;
  watched_at: string | null;
  watched_source: WatchedSource | null;
  unwatched_at: string | null;
  air_date: string | null;
  air_timestamp: string | null;
  in_library: number;
}

function toState(row: EpisodeRow): EpisodeState {
  return {
    id: row.id,
    watched: row.watched === 1,
    watchedAt: row.watched_at,
    watchedSource: row.watched_source,
    unwatchedAt: row.unwatched_at,
  };
}

function available(row: EpisodeRow): boolean {
  return canWatch({ airDate: row.air_date, airTimestamp: row.air_timestamp, inLibrary: row.in_library === 1 });
}

export function logViewing(mediaId: number, episodeId: number | null, at: string, source: Exclude<WatchedSource, "bulk">) {
  db.prepare("INSERT OR IGNORE INTO watch_events (media_item_id, episode_id, watched_at, source) VALUES (?, ?, ?, ?)")
    .run(mediaId, episodeId, at, source);
}

/** A real, dated viewing of an episode. Keeps the most recent date. */
export function recordEpisodeViewing(episodeId: number, mediaId: number, at: string, source: Exclude<WatchedSource, "bulk">) {
  db.prepare(`
    UPDATE episodes SET watched = 1,
      watched_source = CASE WHEN watched_at IS NULL OR watched_at < ? THEN ? ELSE watched_source END,
      watched_at = CASE WHEN watched_at IS NULL OR watched_at < ? THEN ? ELSE watched_at END,
      unwatched_at = NULL
    WHERE id = ?
  `).run(at, source, at, at, episodeId);
  logViewing(mediaId, episodeId, at, source);
}

export type EpisodeScope =
  | { type: "aired" }
  | { type: "season"; season: number }
  | { type: "round"; season: number; round: string }
  | { type: "ids"; ids: number[] };

function scopedEpisodes(mediaId: number, scope: EpisodeScope): EpisodeRow[] {
  const base = "SELECT * FROM episodes WHERE media_item_id = ?";
  if (scope.type === "season") return db.prepare(`${base} AND season_number = ?`).all(mediaId, scope.season) as EpisodeRow[];
  if (scope.type === "round") return db.prepare(`${base} AND season_number = ? AND round_name = ?`).all(mediaId, scope.season, scope.round) as EpisodeRow[];
  if (scope.type === "ids") {
    const ids = new Set(scope.ids);
    return (db.prepare(base).all(mediaId) as EpisodeRow[]).filter((row) => ids.has(row.id));
  }
  // "All aired" means the real series, not specials.
  return db.prepare(`${base} AND season_number > 0`).all(mediaId) as EpisodeRow[];
}

function mediaKind(mediaId: number): string {
  const row = db.prepare("SELECT kind FROM media_items WHERE id = ?").get(mediaId) as { kind: string } | undefined;
  if (!row) throw new HttpError("Title not found", 404);
  return row.kind;
}

/** Tick or un-tick episodes. One episode ticked counts as watched today; more than one has no date. */
export function setEpisodesWatched(mediaId: number, scope: EpisodeScope, watched: boolean): Omit<HistoryChange, "item"> {
  if (mediaKind(mediaId) === "movie") throw new HttpError("Films do not have episodes", 400);
  const rows = scopedEpisodes(mediaId, scope);
  const targets = rows.filter((row) => watched ? row.watched === 0 && available(row) : row.watched === 1);
  if (watched && scope.type === "ids" && rows.length === 1 && targets.length === 0 && rows[0].watched === 0) {
    throw new HttpError("This episode has not aired yet", 400);
  }
  const previous = targets.map(toState);
  const single = scope.type === "ids" && scope.ids.length === 1;
  const now = nowIso();
  db.transaction(() => {
    for (const row of targets) {
      if (!watched) {
        db.prepare("UPDATE episodes SET watched = 0, watched_at = NULL, watched_source = NULL, unwatched_at = ? WHERE id = ?").run(now, row.id);
        db.prepare("DELETE FROM watch_events WHERE episode_id = ?").run(row.id);
      } else if (single) {
        recordEpisodeViewing(row.id, mediaId, now, "manual");
      } else {
        db.prepare("UPDATE episodes SET watched = 1, watched_at = NULL, watched_source = 'bulk', unwatched_at = NULL WHERE id = ?").run(row.id);
      }
    }
  })();
  return { changed: targets.length, previous: { episodes: previous, film: null } };
}

interface FilmRow { id: number; kind: string; watched: number; last_watched_at: string | null; unwatched_at: string | null; premiere_date: string | null; missing_from_jellyfin: number; want_to_watch: number }

/** Films: "today" is a dated viewing; "earlier" records the fact with no date. */
export function setFilmWatched(mediaId: number, watched: boolean, when: "today" | "earlier" = "today"): Omit<HistoryChange, "item"> {
  const row = db.prepare("SELECT id, kind, watched, last_watched_at, unwatched_at, premiere_date, missing_from_jellyfin, want_to_watch FROM media_items WHERE id = ?").get(mediaId) as FilmRow | undefined;
  if (!row) throw new HttpError("Title not found", 404);
  if (row.kind !== "movie") throw new HttpError("Only films can be marked this way", 400);
  if (watched && row.missing_from_jellyfin === 1 && (!row.premiere_date || new Date(row.premiere_date).getTime() > Date.now())) {
    throw new HttpError("This film has not been released yet", 400);
  }
  const previous: FilmState = { id: row.id, watched: row.watched === 1, watchedAt: row.last_watched_at, unwatchedAt: row.unwatched_at, wantToWatch: row.want_to_watch === 1 };
  const now = nowIso();
  db.transaction(() => {
    if (!watched) {
      db.prepare("UPDATE media_items SET watched = 0, last_watched_at = NULL, unwatched_at = ? WHERE id = ?").run(now, mediaId);
      db.prepare("DELETE FROM watch_events WHERE media_item_id = ? AND episode_id IS NULL").run(mediaId);
    } else if (when === "today") {
      db.prepare("UPDATE media_items SET watched = 1, last_watched_at = ?, unwatched_at = NULL, want_to_watch = 0 WHERE id = ?").run(now, mediaId);
      logViewing(mediaId, null, now, "manual");
    } else {
      db.prepare("UPDATE media_items SET watched = 1, unwatched_at = NULL, want_to_watch = 0 WHERE id = ?").run(mediaId);
    }
  })();
  return { changed: 1, previous: { episodes: [], film: previous } };
}

/** Put episodes/a film back exactly as they were (Undo). */
export function restoreHistory(previous: HistoryChange["previous"]) {
  db.transaction(() => {
    for (const state of previous.episodes) {
      const row = db.prepare("SELECT media_item_id FROM episodes WHERE id = ?").get(state.id) as { media_item_id: number } | undefined;
      if (!row) continue;
      db.prepare("UPDATE episodes SET watched = ?, watched_at = ?, watched_source = ?, unwatched_at = ? WHERE id = ?")
        .run(state.watched ? 1 : 0, state.watchedAt, state.watched ? state.watchedSource : null, state.unwatchedAt, state.id);
      if (!state.watched) db.prepare("DELETE FROM watch_events WHERE episode_id = ?").run(state.id);
      else if (state.watchedAt && state.watchedSource && state.watchedSource !== "bulk") logViewing(row.media_item_id, state.id, state.watchedAt, state.watchedSource);
    }
    const film = previous.film;
    if (film) {
      db.prepare("UPDATE media_items SET watched = ?, last_watched_at = ?, unwatched_at = ?, want_to_watch = COALESCE(?, want_to_watch) WHERE id = ? AND kind = 'movie'")
        .run(film.watched ? 1 : 0, film.watchedAt, film.unwatchedAt, film.wantToWatch === undefined ? null : film.wantToWatch ? 1 : 0, film.id);
      if (!film.watched) db.prepare("DELETE FROM watch_events WHERE media_item_id = ? AND episode_id IS NULL").run(film.id);
      else if (film.watchedAt) logViewing(film.id, null, film.watchedAt, film.watchedAt.length === 10 ? "netflix" : "manual");
    }
  })();
}

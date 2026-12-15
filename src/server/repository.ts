import type {
  DashboardData,
  EpisodeSummary,
  LibraryItem,
  MediaKind,
  SyncStatus,
  TrackingStatus,
} from "../shared/types";
import { db } from "./db";
import { cleanTitle, hasAired } from "../shared/media";
import { HttpError } from "./http";
import type { JellyfinItem } from "./jellyfin";
import type { TvmazeEpisode, TvmazeShow } from "./tvmaze";

type SqlValue = string | number | null;
type Row = Record<string, SqlValue>;

function bool(value: SqlValue): boolean {
  return value === 1;
}

function episodeFromRow(row: Row): EpisodeSummary {
  return {
    id: Number(row.id),
    title: String(row.title),
    seasonNumber: Number(row.season_number),
    episodeNumber: Number(row.episode_number),
    airDate: row.air_date ? String(row.air_date) : null,
    airTimestamp: row.air_timestamp ? String(row.air_timestamp) : null,
    runtimeMinutes: row.runtime_minutes === null ? null : Number(row.runtime_minutes),
    watched: bool(row.watched),
    overview: row.overview ? String(row.overview) : null,
    imageUrl: row.image_url ? String(row.image_url) : null,
  };
}

function nextEpisode(mediaId: number): EpisodeSummary | null {
  const row = db.prepare(`
    SELECT * FROM episodes
    WHERE media_item_id = ?
      AND watched = 0
      AND air_timestamp IS NOT NULL
      AND datetime(air_timestamp) >= datetime('now', '-12 hours')
    ORDER BY datetime(air_timestamp) ASC
    LIMIT 1
  `).get(mediaId) as Row | undefined;
  return row ? episodeFromRow(row) : null;
}

function mediaFromRow(row: Row): LibraryItem {
  const episodeCount = Number(row.episode_count ?? 0);
  const watchedEpisodeCount = Number(row.watched_episode_count ?? 0);
  const jellyfinId = String(row.jellyfin_id);
  return {
    id: Number(row.id),
    jellyfinId,
    kind: String(row.kind) as MediaKind,
    title: cleanTitle(String(row.title)),
    sortTitle: cleanTitle(String(row.sort_title)),
    year: row.year === null ? null : Number(row.year),
    overview: row.overview ? String(row.overview) : null,
    premiereDate: row.premiere_date ? String(row.premiere_date) : null,
    communityRating: row.community_rating === null ? null : Number(row.community_rating),
    imageUrl: row.image_tag ? `/api/images/jellyfin/${encodeURIComponent(jellyfinId)}/primary` : null,
    backdropUrl: row.backdrop_tag ? `/api/images/jellyfin/${encodeURIComponent(jellyfinId)}/backdrop` : null,
    trackingStatus: String(row.tracking_status) as TrackingStatus,
    watched: bool(row.watched),
    watchedEpisodeCount,
    episodeCount,
    progressPercent: episodeCount ? Math.round((watchedEpisodeCount / episodeCount) * 100) : bool(row.watched) ? 100 : 0,
    tvmazeId: row.tvmaze_id === null ? null : Number(row.tvmaze_id),
    network: row.network ? String(row.network) : null,
    seriesStatus: row.series_status ? String(row.series_status) : null,
    nextEpisode: nextEpisode(Number(row.id)),
    lastWatchedAt: row.last_watched_at ? String(row.last_watched_at) : null,
    firstSeenAt: String(row.first_seen_at),
    lastSeenAt: String(row.last_seen_at),
    missingFromJellyfin: bool(row.missing_from_jellyfin),
    importedViewingCount: Number(row.imported_viewing_count ?? 0),
  };
}

const mediaSelect = `
  SELECT m.*,
    (SELECT COUNT(*) FROM netflix_history n WHERE n.media_item_id = m.id) AS imported_viewing_count,
    (SELECT COUNT(*) FROM episodes e WHERE e.media_item_id = m.id) AS episode_count,
    (SELECT COUNT(*) FROM episodes e WHERE e.media_item_id = m.id AND e.watched = 1) AS watched_episode_count
  FROM media_items m
`;

export function listMedia(filters: {
  kind?: MediaKind;
  status?: TrackingStatus;
  query?: string;
  limit?: number;
} = {}): LibraryItem[] {
  const clauses: string[] = [];
  const values: Array<string | number> = [];
  if (filters.kind) {
    clauses.push("m.kind = ?");
    values.push(filters.kind);
  }
  if (filters.status) {
    clauses.push("m.tracking_status = ?");
    values.push(filters.status);
  }
  if (filters.query) {
    clauses.push("(m.title LIKE ? ESCAPE '\\' OR m.overview LIKE ? ESCAPE '\\')");
    const escaped = filters.query.replace(/[\\%_]/g, "\\$&");
    values.push(`%${escaped}%`, `%${escaped}%`);
  }
  const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  const limit = filters.limit ? " LIMIT ?" : "";
  if (filters.limit) values.push(filters.limit);
  const rows = db.prepare(`${mediaSelect}${where} ORDER BY m.sort_title COLLATE NOCASE${limit}`).all(...values) as Row[];
  return rows.map(mediaFromRow);
}

export function getMedia(id: number): LibraryItem | null {
  const row = db.prepare(`${mediaSelect} WHERE m.id = ?`).get(id) as Row | undefined;
  return row ? mediaFromRow(row) : null;
}

export function updateMedia(
  id: number,
  changes: { trackingStatus?: TrackingStatus; watched?: boolean },
): LibraryItem | null {
  const current = getMedia(id);
  if (!current) return null;
  if (changes.trackingStatus !== undefined) {
    db.prepare("UPDATE media_items SET tracking_status = ? WHERE id = ?").run(changes.trackingStatus, id);
  }
  if (changes.watched !== undefined) {
    if (changes.watched && current.kind === "movie" && (!current.premiereDate || new Date(current.premiereDate).getTime() > Date.now())) {
      throw new HttpError("This film has no confirmed past release date", 400);
    }
    if (current.kind === "series" && changes.watched) {
      for (const episode of listEpisodes(id)) {
        if (!episode.watched && hasAired(episode)) updateEpisodeWatched(episode.id, true);
      }
      return getMedia(id);
    }
    db.prepare("UPDATE media_items SET watched = ?, last_watched_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE last_watched_at END WHERE id = ?")
      .run(changes.watched ? 1 : 0, changes.watched ? 1 : 0, id);
  }
  return getMedia(id);
}

export function updateEpisodeWatched(id: number, watched: boolean): EpisodeSummary | null {
  const existing = db.prepare("SELECT * FROM episodes WHERE id = ?").get(id) as Row | undefined;
  if (watched && existing && !hasAired(episodeFromRow(existing))) throw new HttpError("This episode has not aired yet", 400);
  const episode = db.prepare("SELECT media_item_id FROM episodes WHERE id = ?").get(id) as { media_item_id: number } | undefined;
  if (!episode) return null;
  db.prepare(`
    UPDATE episodes
    SET watched = ?, watched_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END
    WHERE id = ?
  `).run(watched ? 1 : 0, watched ? 1 : 0, id);
  if (watched) {
    db.prepare("UPDATE media_items SET last_watched_at = CURRENT_TIMESTAMP WHERE id = ?").run(episode.media_item_id);
  }
  const row = db.prepare("SELECT * FROM episodes WHERE id = ?").get(id) as Row;
  return episodeFromRow(row);
}

export function listEpisodes(mediaId: number): EpisodeSummary[] {
  return (db.prepare("SELECT * FROM episodes WHERE media_item_id = ? ORDER BY season_number, episode_number").all(mediaId) as Row[]).map(episodeFromRow);
}

export function listCalendar(from: string, to: string) {
  const rows = db.prepare(`
    SELECT e.*, m.id AS show_id, m.title AS show_title, m.jellyfin_id AS show_jellyfin_id,
      m.image_tag AS show_image_tag
    FROM episodes e
    JOIN media_items m ON m.id = e.media_item_id
    WHERE m.tracking_status = 'following'
      AND e.air_date >= ? AND e.air_date <= ?
    ORDER BY datetime(COALESCE(e.air_timestamp, e.air_date)) ASC
  `).all(from, to) as Row[];
  return rows.map((row) => ({
    ...episodeFromRow(row),
    show: {
      id: Number(row.show_id),
      title: cleanTitle(String(row.show_title)),
      imageUrl: row.show_image_tag
        ? `/api/images/jellyfin/${encodeURIComponent(String(row.show_jellyfin_id))}/primary`
        : null,
    },
  }));
}

export function getLastSync(): SyncStatus | null {
  const row = db.prepare("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1").get() as Row | undefined;
  if (!row) return null;
  return {
    id: Number(row.id),
    status: String(row.status) as SyncStatus["status"],
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    itemsImported: Number(row.items_imported),
    schedulesUpdated: Number(row.schedules_updated),
    message: row.message ? String(row.message) : null,
  };
}

export function getDashboard(): DashboardData {
  const items = listMedia();
  const upcoming = listCalendar(
    new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString().slice(0, 10),
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  ).slice(0, 18);
  const continueWatching = items
    .filter((item) => item.kind === "series" && item.trackingStatus === "following" && item.watchedEpisodeCount > 0 && item.progressPercent < 100)
    .sort((a, b) => (b.lastWatchedAt ?? "").localeCompare(a.lastWatchedAt ?? ""))
    .slice(0, 10);
  const recentlyWatched = items
    .filter((item) => item.lastWatchedAt)
    .sort((a, b) => (b.lastWatchedAt ?? "").localeCompare(a.lastWatchedAt ?? ""))
    .slice(0, 8);
  const sevenDays = Date.now() + 7 * 24 * 60 * 60 * 1000;
  return {
    upcoming,
    continueWatching,
    recentlyWatched,
    stats: {
      following: items.filter((item) => item.trackingStatus === "following").length,
      unwatchedEpisodes: items.reduce((total, item) => total + Math.max(0, item.episodeCount - item.watchedEpisodeCount), 0),
      nextSevenDays: upcoming.filter((episode) => episode.airTimestamp && new Date(episode.airTimestamp).getTime() <= sevenDays).length,
      libraryItems: items.length,
    },
    lastSync: getLastSync(),
  };
}

function providerId(item: JellyfinItem, name: string): string | null {
  const entry = Object.entries(item.ProviderIds ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return entry?.[1] ?? null;
}

export function importJellyfinItems(items: JellyfinItem[]): number {
  const mediaItems = items.filter((item) => item.Type === "Series" || item.Type === "Movie");
  const episodes = items.filter((item) => item.Type === "Episode");

  db.transaction(() => {
    db.prepare("UPDATE media_items SET missing_from_jellyfin = 1").run();
    const upsertMedia = db.prepare(`
      INSERT INTO media_items (
        jellyfin_id, kind, title, sort_title, year, overview, premiere_date,
        community_rating, image_tag, backdrop_tag, tmdb_id, tvdb_id, imdb_id,
        watched, last_watched_at, last_seen_at, missing_from_jellyfin
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 0)
      ON CONFLICT(jellyfin_id) DO UPDATE SET
        kind = excluded.kind,
        title = excluded.title,
        sort_title = excluded.sort_title,
        year = excluded.year,
        overview = excluded.overview,
        premiere_date = excluded.premiere_date,
        community_rating = excluded.community_rating,
        image_tag = excluded.image_tag,
        backdrop_tag = excluded.backdrop_tag,
        tmdb_id = COALESCE(excluded.tmdb_id, media_items.tmdb_id),
        tvdb_id = COALESCE(excluded.tvdb_id, media_items.tvdb_id),
        imdb_id = COALESCE(excluded.imdb_id, media_items.imdb_id),
        watched = CASE WHEN media_items.watched = 1 OR excluded.watched = 1 THEN 1 ELSE 0 END,
        last_watched_at = COALESCE(excluded.last_watched_at, media_items.last_watched_at),
        last_seen_at = CURRENT_TIMESTAMP,
        missing_from_jellyfin = 0
    `);
    for (const item of mediaItems) {
      if (item.Type === "Series" && !db.prepare("SELECT id FROM media_items WHERE jellyfin_id = ?").get(item.Id)) {
        const placeholders = db.prepare("SELECT id, title FROM media_items WHERE jellyfin_id LIKE 'netflix:%'").all() as Array<{id: number; title: string}>;
        const normalize = (value: string) => cleanTitle(value).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
        const matches = placeholders.filter(entry => normalize(entry.title) === normalize(item.Name));
        if (matches.length === 1) db.prepare("UPDATE media_items SET jellyfin_id = ? WHERE id = ?").run(item.Id, matches[0].id);
      }
      upsertMedia.run(
        item.Id,
        item.Type === "Series" ? "series" : "movie",
        item.Name,
        item.SortName ?? item.Name,
        item.ProductionYear ?? null,
        item.Overview ?? null,
        item.PremiereDate ?? null,
        item.CommunityRating ?? null,
        item.ImageTags?.Primary ?? null,
        item.BackdropImageTags?.[0] ?? null,
        providerId(item, "tmdb"),
        providerId(item, "tvdb"),
        providerId(item, "imdb"),
        item.UserData?.Played ? 1 : 0,
        item.UserData?.LastPlayedDate ?? null,
      );
    }

    const findSeries = db.prepare("SELECT id FROM media_items WHERE jellyfin_id = ? AND kind = 'series'");
    const upsertEpisode = db.prepare(`
      INSERT INTO episodes (
        media_item_id, jellyfin_id, title, season_number, episode_number,
        air_date, air_timestamp, runtime_minutes, overview, watched, watched_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(media_item_id, season_number, episode_number) DO UPDATE SET
        jellyfin_id = COALESCE(excluded.jellyfin_id, episodes.jellyfin_id),
        title = excluded.title,
        air_date = COALESCE(episodes.air_date, excluded.air_date),
        air_timestamp = COALESCE(episodes.air_timestamp, excluded.air_timestamp),
        runtime_minutes = COALESCE(excluded.runtime_minutes, episodes.runtime_minutes),
        overview = COALESCE(excluded.overview, episodes.overview),
        watched = CASE WHEN episodes.watched = 1 OR excluded.watched = 1 THEN 1 ELSE 0 END,
        watched_at = COALESCE(excluded.watched_at, episodes.watched_at),
        last_seen_at = CURRENT_TIMESTAMP
    `);
    for (const item of episodes) {
      if (!item.SeriesId) continue;
      const series = findSeries.get(item.SeriesId) as { id: number } | undefined;
      if (!series) continue;
      const season = item.ParentIndexNumber ?? 0;
      const number = item.IndexNumber ?? (Number.parseInt(item.Id.slice(-6), 16) || 0);
      upsertEpisode.run(
        series.id,
        item.Id,
        item.Name,
        season,
        number,
        item.PremiereDate?.slice(0, 10) ?? null,
        item.PremiereDate ?? null,
        item.RunTimeTicks ? Math.round(item.RunTimeTicks / 600_000_000) : null,
        item.Overview ?? null,
        item.UserData?.Played ? 1 : 0,
        item.UserData?.LastPlayedDate ?? null,
      );
    }

    db.prepare(`
      UPDATE media_items
      SET last_watched_at = COALESCE(
        (SELECT MAX(watched_at) FROM episodes WHERE media_item_id = media_items.id AND watched = 1),
        last_watched_at
      )
      WHERE kind = 'series'
    `).run();
  })();

  return mediaItems.length + episodes.length;
}

export function seriesForScheduleSync(): Array<{
  id: number;
  title: string;
  year: number | null;
  tvdbId: string | null;
  imdbId: string | null;
  tvmazeId: number | null;
}> {
  const rows = db.prepare(`
    SELECT id, title, year, tvdb_id, imdb_id, tvmaze_id
    FROM media_items
    WHERE kind = 'series' AND tracking_status != 'archived'
    ORDER BY title
  `).all() as Row[];
  return rows.map((row) => ({
    id: Number(row.id),
    title: String(row.title),
    year: row.year === null ? null : Number(row.year),
    tvdbId: row.tvdb_id ? String(row.tvdb_id) : null,
    imdbId: row.imdb_id ? String(row.imdb_id) : null,
    tvmazeId: row.tvmaze_id === null ? null : Number(row.tvmaze_id),
  }));
}

export function updateSeriesTvmaze(mediaId: number, show: TvmazeShow): void {
  db.prepare(`
    UPDATE media_items
    SET tvmaze_id = ?, network = ?, series_status = ?
    WHERE id = ?
  `).run(show.id, show.webChannel?.name ?? show.network?.name ?? null, show.status, mediaId);
}

export function importTvmazeEpisodes(mediaId: number, episodes: TvmazeEpisode[]): void {
  const upsert = db.prepare(`
    INSERT INTO episodes (
      media_item_id, tvmaze_id, title, season_number, episode_number,
      air_date, air_time, air_timestamp, runtime_minutes, overview, image_url, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(media_item_id, season_number, episode_number) DO UPDATE SET
      tvmaze_id = excluded.tvmaze_id,
      title = excluded.title,
      air_date = excluded.air_date,
      air_time = excluded.air_time,
      air_timestamp = excluded.air_timestamp,
      runtime_minutes = COALESCE(excluded.runtime_minutes, episodes.runtime_minutes),
      overview = COALESCE(excluded.overview, episodes.overview),
      image_url = COALESCE(excluded.image_url, episodes.image_url),
      last_seen_at = CURRENT_TIMESTAMP
  `);
  db.transaction(() => {
    for (const episode of episodes) {
      upsert.run(
        mediaId,
        episode.id,
        episode.name,
        episode.season,
        episode.number ?? episode.id,
        episode.airdate || null,
        episode.airtime || null,
        episode.airstamp,
        episode.runtime,
        episode.summary,
        episode.image?.original ?? episode.image?.medium ?? null,
      );
    }
  })();
}

export function createSyncRun(): number {
  const result = db.prepare("INSERT INTO sync_runs (status) VALUES ('running')").run();
  return Number(result.lastInsertRowid);
}

export function finishSyncRun(
  id: number,
  result: { status: "success" | "failed"; itemsImported: number; schedulesUpdated: number; message?: string },
): void {
  db.prepare(`
    UPDATE sync_runs SET status = ?, finished_at = CURRENT_TIMESTAMP,
      items_imported = ?, schedules_updated = ?, message = ?
    WHERE id = ?
  `).run(result.status, result.itemsImported, result.schedulesUpdated, result.message ?? null, id);
}

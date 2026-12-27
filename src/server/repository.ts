import { validViewingAt } from "../shared/card-activity";
import { getPrivateSettings } from "./settings";
import type {
  CalendarEntry,
  DashboardData,
  EpisodeSummary,
  LibraryItem,
  MediaKind,
  RecentViewing,
  RequestBadge,
  ShowRef,
  SyncStatus,
  TrackingStatus,
  WatchedSource,
} from "../shared/types";
import { db } from "./db";
import { cleanTitle, episodeCode, normaliseGenres, seriesState, splitSportTitle } from "../shared/media";
import { HttpError } from "./http";
import type { JellyfinCollection, JellyfinItem } from "./jellyfin";
import type { TvmazeEpisode, TvmazeShow } from "./tvmaze";
import { acceptsViewing, logViewing, recordEpisodeViewing, toIso } from "./history";

type SqlValue = string | number | null;
type Row = Record<string, SqlValue>;

const text = (value: SqlValue | undefined) => value === null || value === undefined || value === "" ? null : String(value);
const number = (value: SqlValue | undefined) => value === null || value === undefined ? null : Number(value);
function json<T>(value: SqlValue | undefined, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

const placeholderPrefixes = ["netflix:", "tmdb:", "sportarr:"];
export function isPlaceholder(jellyfinId: string): boolean {
  return placeholderPrefixes.some((prefix) => jellyfinId.startsWith(prefix));
}

function imageUrl(jellyfinId: string, imageTag: SqlValue | undefined, posterUrl: SqlValue | undefined): string | null {
  if (imageTag) return `/api/images/jellyfin/${encodeURIComponent(jellyfinId)}/primary`;
  return text(posterUrl);
}

export function episodeFromRow(row: Row): EpisodeSummary {
  return {
    id: Number(row.id),
    title: String(row.title),
    seasonNumber: Number(row.season_number),
    episodeNumber: Number(row.episode_number),
    airDate: text(row.air_date),
    airTimestamp: text(row.air_timestamp),
    runtimeMinutes: number(row.runtime_minutes),
    watched: row.watched === 1,
    watchedAt: text(row.watched_at),
    inLibrary: row.in_library === 1,
    overview: text(row.overview),
    imageUrl: text(row.image_url),
    roundName: text(row.round_name),
    sessionName: text(row.session_name),
    venue: text(row.venue),
  };
}

/** 1 when an episode can have been watched: it has aired, or it is already in the library. */
const aired = `(CASE WHEN e.in_library = 1 OR e.watched = 1 THEN 1
  WHEN e.air_timestamp IS NOT NULL THEN datetime(e.air_timestamp) <= datetime('now')
  WHEN e.air_date IS NOT NULL THEN e.air_date < date('now') ELSE 0 END)`;

const mediaSelect = `
  SELECT m.*,
    COALESCE(agg.episode_count, 0) AS episode_count,
    COALESCE(agg.season_count, 0) AS season_count,
    COALESCE(agg.aired_count, 0) AS aired_count,
    COALESCE(agg.watched_aired, 0) AS watched_aired,
    COALESCE(agg.upcoming_count, 0) AS upcoming_count,
    COALESCE(agg.in_library_count, 0) AS in_library_count,
    COALESCE(agg.missing_count, 0) AS missing_count,
    COALESCE(agg.watched_count, 0) AS watched_count,
    ev.last_viewed,
    COALESCE(nf.count, 0) AS imported_viewing_count,
    rc.request_status, rc.media_status
  FROM media_items m
  LEFT JOIN (
    SELECT e.media_item_id,
      COUNT(*) AS episode_count,
      COUNT(DISTINCT e.season_number) AS season_count,
      SUM(${aired}) AS aired_count,
      SUM(CASE WHEN ${aired} = 1 AND e.watched = 1 THEN 1 ELSE 0 END) AS watched_aired,
      SUM(1 - ${aired}) AS upcoming_count,
      SUM(e.in_library) AS in_library_count,
      SUM(CASE WHEN ${aired} = 1 AND e.in_library = 0 THEN 1 ELSE 0 END) AS missing_count,
      SUM(e.watched) AS watched_count
    FROM episodes e WHERE e.season_number > 0 GROUP BY e.media_item_id
  ) agg ON agg.media_item_id = m.id
  LEFT JOIN (SELECT media_item_id, MAX(watched_at) AS last_viewed FROM watch_events GROUP BY media_item_id) ev ON ev.media_item_id = m.id
  LEFT JOIN (SELECT media_item_id, COUNT(*) AS count FROM netflix_history GROUP BY media_item_id) nf ON nf.media_item_id = m.id
  LEFT JOIN request_cache rc ON rc.tmdb_id = m.tmdb_id AND rc.media_type = CASE WHEN m.kind = 'movie' THEN 'movie' ELSE 'tv' END
`;

function requestBadge(row: Row): RequestBadge {
  const request = number(row.request_status);
  const media = number(row.media_status);
  if (request === 1) return "awaiting_approval";
  if (request === 4) return "failed";
  if (media === 5) return null;
  if (request === 2 || media === 2 || media === 3) return "requested";
  return null;
}

function nextEpisodes(ids: number[] | null): { upcoming: Map<number, EpisodeSummary>; toWatch: Map<number, EpisodeSummary> } {
  const scope = ids ? `AND e.media_item_id IN (${ids.map(() => "?").join(",") || "NULL"})` : "";
  const values = ids ?? [];
  const upcomingRows = db.prepare(`
    SELECT * FROM (
      SELECT e.*, ROW_NUMBER() OVER (PARTITION BY e.media_item_id
        ORDER BY COALESCE(datetime(e.air_timestamp), e.air_date), e.season_number, e.episode_number) AS rn
      FROM episodes e
      WHERE e.season_number > 0 AND e.watched = 0 ${scope}
        AND ((e.air_timestamp IS NOT NULL AND datetime(e.air_timestamp) >= datetime('now', '-12 hours'))
          OR (e.air_timestamp IS NULL AND e.air_date >= date('now')))
    ) WHERE rn = 1
  `).all(...values) as Row[];
  const toWatchRows = db.prepare(`
    SELECT * FROM (
      SELECT e.*, ROW_NUMBER() OVER (PARTITION BY e.media_item_id ORDER BY e.season_number, e.episode_number) AS rn
      FROM episodes e WHERE e.season_number > 0 AND e.watched = 0 AND ${aired} = 1 ${scope}
    ) WHERE rn = 1
  `).all(...values) as Row[];
  return {
    upcoming: new Map(upcomingRows.map((row) => [Number(row.media_item_id), episodeFromRow(row)])),
    toWatch: new Map(toWatchRows.map((row) => [Number(row.media_item_id), episodeFromRow(row)])),
  };
}

function mediaFromRow(row: Row, next: ReturnType<typeof nextEpisodes>): LibraryItem {
  const id = Number(row.id);
  const kind = String(row.kind) as MediaKind;
  const jellyfinId = String(row.jellyfin_id);
  const airedCount = Number(row.aired_count);
  const watchedAired = Number(row.watched_aired);
  const placeholder = isPlaceholder(jellyfinId);
  const missing = row.missing_from_jellyfin === 1;
  const inLibrary = kind === "sport" ? !missing || Number(row.in_library_count) > 0 : !missing && !placeholder;
  const hasHistory = Number(row.watched_count) > 0 || row.watched === 1 || Number(row.imported_viewing_count) > 0;
  const studios = json<string[]>(row.studios, []);
  const collections = json<JellyfinCollection[]>(row.collections, []);
  const watched = kind === "movie" ? row.watched === 1 : airedCount > 0 && watchedAired === airedCount;
  return {
    id,
    jellyfinId,
    kind,
    title: cleanTitle(String(row.title)),
    sortTitle: cleanTitle(String(row.sort_title)),
    year: number(row.year),
    overview: text(row.overview),
    premiereDate: text(row.premiere_date),
    communityRating: number(row.community_rating),
    runtimeMinutes: number(row.runtime_minutes),
    imageUrl: imageUrl(jellyfinId, row.image_tag, row.poster_url),
    backdropUrl: row.backdrop_tag ? `/api/images/jellyfin/${encodeURIComponent(jellyfinId)}/backdrop` : null,
    tmdbId: row.tmdb_id ? Number(row.tmdb_id) : null,
    trackingStatus: String(row.tracking_status) as TrackingStatus,
    watched,
    wantToWatch: row.want_to_watch === 1,
    autoRequest: row.auto_request === 1,
    inLibrary,
    historyOnly: !inLibrary && missing && hasHistory && row.want_to_watch !== 1 && !(placeholder && row.tracking_status === "following"),
    releasedSetKnown: row.schedule_complete === 1,
    seasonCount: Number(row.season_count),
    episodeCount: Number(row.episode_count),
    airedEpisodeCount: airedCount,
    watchedEpisodeCount: watchedAired,
    upcomingEpisodeCount: Number(row.upcoming_count),
    inLibraryEpisodeCount: Number(row.in_library_count),
    missingEpisodeCount: Number(row.missing_count),
    progressPercent: airedCount ? Math.round((watchedAired / airedCount) * 100) : watched ? 100 : 0,
    nextEpisode: next.upcoming.get(id) ?? null,
    nextToWatch: next.toWatch.get(id) ?? null,
    tvmazeId: number(row.tvmaze_id),
    network: text(row.network) ?? studios[0] ?? null,
    seriesStatus: text(row.series_status),
    seriesState: kind === "movie" ? null : seriesState(text(row.series_status)),
    genres: normaliseGenres(json<string[]>(row.genres, [])),
    keywords: json<string[]>(row.keywords, []),
    studios,
    countries: json<string[]>(row.countries, []),
    originalLanguage: text(row.original_language),
    officialRating: text(row.official_rating),
    collections: collections.map((collection) => ({ name: collection.name, tmdbId: collection.tmdbId ? Number(collection.tmdbId) : null })),
    awardTags: json<string[]>(row.award_tags, []),
    awardsText: text(row.awards_text),
    ratings: json(row.ratings, {}),
    releaseDates: kind === "movie" && (row.release_cinema || row.release_digital || row.release_physical)
      ? { cinema: text(row.release_cinema), digital: text(row.release_digital), physical: text(row.release_physical) }
      : null,
    request: requestBadge(row),
    lastWatchedAt: (kind === "movie" ? text(row.last_watched_at) : null) ?? text(row.last_viewed),
    dateAdded: text(row.date_added),
    firstSeenAt: String(row.first_seen_at),
    lastSeenAt: String(row.last_seen_at),
    missingFromJellyfin: missing,
    importedViewingCount: Number(row.imported_viewing_count),
  };
}

export function listMedia(filters: { kind?: MediaKind; status?: TrackingStatus; query?: string } = {}): LibraryItem[] {
  const clauses: string[] = [];
  const values: Array<string | number> = [];
  if (filters.kind) { clauses.push("m.kind = ?"); values.push(filters.kind); }
  if (filters.status) { clauses.push("m.tracking_status = ?"); values.push(filters.status); }
  if (filters.query) {
    clauses.push("(m.title LIKE ? ESCAPE '\\' OR m.overview LIKE ? ESCAPE '\\')");
    const escaped = filters.query.replace(/[\\%_]/g, "\\$&");
    values.push(`%${escaped}%`, `%${escaped}%`);
  }
  const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  const rows = db.prepare(`${mediaSelect}${where} ORDER BY m.sort_title COLLATE NOCASE`).all(...values) as Row[];
  const next = nextEpisodes(null);
  return rows.map((row) => mediaFromRow(row, next));
}

export function getMedia(id: number): LibraryItem | null {
  const row = db.prepare(`${mediaSelect} WHERE m.id = ?`).get(id) as Row | undefined;
  return row ? mediaFromRow(row, nextEpisodes([id])) : null;
}

export function findMediaByTmdb(kind: "series" | "movie", tmdbId: number): LibraryItem | null {
  const kinds = kind === "movie" ? ["movie"] : ["series", "sport"];
  const row = db.prepare(`SELECT id FROM media_items WHERE tmdb_id = ? AND kind IN (${kinds.map(() => "?").join(",")})
    ORDER BY missing_from_jellyfin, id LIMIT 1`).get(String(tmdbId), ...kinds) as { id: number } | undefined;
  return row ? getMedia(row.id) : null;
}

export function updateMedia(
  id: number,
  changes: { trackingStatus?: TrackingStatus; wantToWatch?: boolean; autoRequest?: boolean },
): LibraryItem | null {
  const current = getMedia(id);
  if (!current) return null;
  if (changes.trackingStatus !== undefined) {
    if (current.kind === "movie") throw new HttpError("Films use Watched and Want to watch instead", 400);
    db.prepare("UPDATE media_items SET tracking_status = ? WHERE id = ?").run(changes.trackingStatus, id);
  }
  if (changes.wantToWatch !== undefined) {
    if (current.kind !== "movie") throw new HttpError("Want to watch is for films", 400);
    db.prepare("UPDATE media_items SET want_to_watch = ? WHERE id = ?").run(changes.wantToWatch ? 1 : 0, id);
  }
  if (changes.autoRequest !== undefined) {
    db.prepare("UPDATE media_items SET auto_request = ? WHERE id = ?").run(changes.autoRequest ? 1 : 0, id);
  }
  return getMedia(id);
}

export function listEpisodes(mediaId: number): EpisodeSummary[] {
  return (db.prepare("SELECT * FROM episodes WHERE media_item_id = ? ORDER BY season_number, episode_number").all(mediaId) as Row[]).map(episodeFromRow);
}

function showRef(row: Row, prefix = "show_"): ShowRef {
  const jellyfinId = String(row[`${prefix}jellyfin_id`]);
  return {
    id: Number(row[`${prefix}id`]),
    kind: String(row[`${prefix}kind`]) as MediaKind,
    title: cleanTitle(String(row[`${prefix}title`])),
    imageUrl: imageUrl(jellyfinId, row[`${prefix}image_tag`], row[`${prefix}poster_url`]),
    episodeCount: number(row[`${prefix}episode_count`]) ?? undefined, seasonCount: number(row[`${prefix}season_count`]) ?? undefined,
    runtimeMinutes: number(row[`${prefix}runtime_minutes`]), ratings: json(row[`${prefix}ratings`], {}),
    year: number(row[`${prefix}year`]), communityRating: number(row[`${prefix}community_rating`]), network: text(row[`${prefix}network`]),
    genres: json<string[]>(row[`${prefix}genres`], []), awardTags: json<string[]>(row[`${prefix}award_tags`], []),
    seriesState: seriesState(text(row[`${prefix}series_status`])),
  };
}

const showColumns = `m.id AS show_id, m.kind AS show_kind, m.title AS show_title, m.jellyfin_id AS show_jellyfin_id,
  m.image_tag AS show_image_tag, m.poster_url AS show_poster_url, m.year AS show_year, m.community_rating AS show_community_rating, m.network AS show_network, m.genres AS show_genres, m.award_tags AS show_award_tags, m.series_status AS show_series_status, m.runtime_minutes AS show_runtime_minutes, m.ratings AS show_ratings, (SELECT COUNT(*) FROM episodes ex WHERE ex.media_item_id=m.id AND ex.season_number>0) AS show_episode_count, (SELECT COUNT(DISTINCT ex.season_number) FROM episodes ex WHERE ex.media_item_id=m.id AND ex.season_number>0) AS show_season_count`;

/** Episodes and sport sessions of titles you watch, plus releases of films you want or requested. */
export function listCalendar(from: string, to: string): CalendarEntry[] {
  const episodeRows = db.prepare(`
    SELECT e.*, ${showColumns}
    FROM episodes e JOIN media_items m ON m.id = e.media_item_id
    WHERE m.tracking_status = 'following' AND m.kind IN ('series', 'sport')
      AND e.air_date >= ? AND e.air_date <= ?
    ORDER BY COALESCE(datetime(e.air_timestamp), e.air_date) ASC
  `).all(from, to) as Row[];
  const entries: CalendarEntry[] = episodeRows.map((row) => {
    const episode = episodeFromRow(row);
    const show = showRef(row);
    const sport = show.kind === "sport";
    return {
      key: `episode-${episode.id}`,
      type: sport ? "sport" : "episode",
      date: episode.airDate ?? from,
      timestamp: episode.airTimestamp,
      title: show.title,
      subtitle: sport
        ? [episode.roundName, episode.sessionName].filter(Boolean).join(" · ") || episode.title
        : `${episodeCode(episode)} · ${episode.title}`,
      show,
      episode,
    };
  });
  const filmRows = db.prepare(`
    SELECT m.release_cinema, m.release_digital, m.release_physical, ${showColumns}
    FROM media_items m LEFT JOIN request_cache rc ON rc.media_type = 'movie' AND rc.tmdb_id = m.tmdb_id
    WHERE m.kind = 'movie' AND m.watched = 0
      AND (m.want_to_watch = 1 OR rc.request_status IN (1, 2) OR rc.media_status IN (2, 3))
  `).all() as Row[];
  const releaseLabels = { cinema: "In cinemas", digital: "Released to stream or buy", physical: "Out on disc" } as const;
  for (const row of filmRows) {
    for (const type of ["cinema", "digital", "physical"] as const) {
      const value = text(row[`release_${type}`]);
      const date = value?.slice(0, 10);
      if (!date || date < from || date > to) continue;
      entries.push({ key: `film-${row.show_id}-${type}`, type: "film", date, timestamp: null, title: cleanTitle(String(row.show_title)), subtitle: releaseLabels[type], show: showRef(row), episode: null, releaseType: type });
    }
  }
  return entries.sort((a, b) => (a.timestamp ?? `${a.date}T12:00:00Z`).localeCompare(b.timestamp ?? `${b.date}T12:00:00Z`));
}

export function listRecentViewing(limit = 8): RecentViewing[] {
  const rows = db.prepare(`
    SELECT w.watched_at, w.source, w.media_item_id, ${showColumns},
      e.id AS e_id, e.title AS e_title, e.season_number AS e_season, e.episode_number AS e_number,
      e.session_name AS e_session, e.round_name AS e_round, e.runtime_minutes AS e_runtime
    FROM watch_events w
    JOIN media_items m ON m.id = w.media_item_id
    LEFT JOIN episodes e ON e.id = w.episode_id
    ORDER BY w.watched_at DESC, w.id DESC
    LIMIT 200
  `).all() as Row[];
  const seen = new Set<number>();
  const result: RecentViewing[] = [];
  for (const row of rows) {
    const mediaId = Number(row.media_item_id);
    if (!validViewingAt(String(row.watched_at), Date.now(), getPrivateSettings().timezone || "Europe/London")) continue;
    if (seen.has(mediaId)) continue;
    seen.add(mediaId);
    result.push({
      show: showRef(row),
      episode: row.e_id === null ? null : {
        id: Number(row.e_id), title: String(row.e_title), seasonNumber: Number(row.e_season), episodeNumber: Number(row.e_number),
        sessionName: text(row.e_session), roundName: text(row.e_round), runtimeMinutes: number(row.e_runtime),
      },
      watchedAt: String(row.watched_at),
      completion: row.e_id !== null || row.show_kind === "movie" ? "completed" : "unknown",
      source: String(row.source) as WatchedSource,
    });
    if (result.length >= limit) break;
  }
  return result;
}

export function getLastSync(): SyncStatus | null {
  const row = db.prepare("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1").get() as Row | undefined;
  if (!row) return null;
  return {
    id: Number(row.id),
    status: String(row.status) as SyncStatus["status"],
    startedAt: String(row.started_at),
    finishedAt: text(row.finished_at),
    itemsImported: Number(row.items_imported),
    schedulesUpdated: Number(row.schedules_updated),
    message: text(row.message),
  };
}

export function getDashboard(): DashboardData {
  const items = listMedia();
  const now = Date.now();
  const upcoming = listCalendar(
    new Date(now - 12 * 60 * 60 * 1000).toISOString().slice(0, 10),
    new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  ).filter((entry) => !entry.episode?.watched && (entry.timestamp ? new Date(entry.timestamp).getTime() >= now - 12 * 3600_000 : true)).slice(0, 18);
  const continueWatching = items
    .filter((item) => item.kind === "series" && item.trackingStatus === "following" && item.watchedEpisodeCount > 0
      && item.watchedEpisodeCount < item.airedEpisodeCount && item.nextToWatch)
    .sort((a, b) => (b.lastWatchedAt ?? "").localeCompare(a.lastWatchedAt ?? ""))
    .slice(0, 12);
  const wantToWatch = items
    .filter((item) => item.kind === "movie" && item.wantToWatch && !item.watched)
    .sort((a, b) => Number(b.inLibrary) - Number(a.inLibrary) || a.sortTitle.localeCompare(b.sortTitle))
    .slice(0, 12);
  const sevenDays = now + 7 * 24 * 60 * 60 * 1000;
  return {
    upcoming,
    continueWatching,
    wantToWatch,
    recentlyWatched: listRecentViewing(8),
    stats: {
      following: items.filter((item) => item.kind !== "movie" && item.trackingStatus === "following").length,
      nextSevenDays: upcoming.filter((entry) => new Date(entry.timestamp ?? `${entry.date}T12:00:00`).getTime() <= sevenDays).length,
      libraryItems: items.length,
    },
    lastSync: getLastSync(),
  };
}

function providerId(item: JellyfinItem, name: string): string | null {
  const entry = Object.entries(item.ProviderIds ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return entry?.[1] ?? null;
}

/** Sportarr publishes its leagues in the TVDB id slot as 900,000,000 + league number. */
export function isSportarrLeagueId(tvdbId: string | null | undefined): boolean {
  return Boolean(tvdbId && /^9\d{8}$/.test(tvdbId));
}

const normalizeTitle = (value: string) => cleanTitle(value).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const minute = (value: string | null) => value?.slice(0, 16) ?? "";
const jsonOrNull = (value: unknown[] | undefined) => value?.length ? JSON.stringify(value) : null;

/** Several items stamped "played" in the same minute were marked in bulk, not watched then. */
function bulkStamps(items: JellyfinItem[], group: (item: JellyfinItem) => string): Set<string> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const played = toIso(item.UserData?.LastPlayedDate);
    if (!item.UserData?.Played || !played) continue;
    const key = `${group(item)}|${minute(played)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count >= 3).map(([key]) => key));
}

export function importJellyfinItems(items: JellyfinItem[], collections = new Map<string, JellyfinCollection[]>()): number {
  const mediaItems = items.filter((item) => item.Type === "Series" || item.Type === "Movie");
  const episodes = items.filter((item) => item.Type === "Episode");
  const sportLibraries = new Set(mediaItems
    .filter((item) => item.Type === "Series" && isSportarrLeagueId(providerId(item, "tvdb")) && item.LibraryName)
    .map((item) => item.LibraryName as string));
  const kindOf = (item: JellyfinItem) => item.Type === "Movie" ? "movie"
    : isSportarrLeagueId(providerId(item, "tvdb")) || (item.LibraryName && sportLibraries.has(item.LibraryName)) ? "sport" : "series";
  const bulkEpisodes = bulkStamps(episodes, (item) => item.SeriesId ?? "");
  const bulkFilms = bulkStamps(mediaItems.filter((item) => item.Type === "Movie"), () => "films");

  db.transaction(() => {
    db.prepare("UPDATE media_items SET missing_from_jellyfin = 1 WHERE jellyfin_id NOT LIKE 'sportarr:%'").run();
    db.prepare("UPDATE episodes SET in_library = 0 WHERE jellyfin_id IS NOT NULL").run();
    const upsertMedia = db.prepare(`
      INSERT INTO media_items (
        jellyfin_id, kind, title, sort_title, year, overview, premiere_date, community_rating, image_tag, backdrop_tag,
        tmdb_id, tvdb_id, imdb_id, library_name, genres, keywords, studios, countries, official_rating, original_title,
        series_status, end_date, date_added, collections, last_seen_at, missing_from_jellyfin
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 0)
      ON CONFLICT(jellyfin_id) DO UPDATE SET
        kind = excluded.kind,
        title = excluded.title,
        sort_title = excluded.sort_title,
        year = COALESCE(excluded.year, media_items.year),
        overview = COALESCE(excluded.overview, media_items.overview),
        premiere_date = COALESCE(excluded.premiere_date, media_items.premiere_date),
        community_rating = excluded.community_rating,
        image_tag = excluded.image_tag,
        backdrop_tag = excluded.backdrop_tag,
        tmdb_id = COALESCE(excluded.tmdb_id, media_items.tmdb_id),
        tvdb_id = COALESCE(excluded.tvdb_id, media_items.tvdb_id),
        imdb_id = COALESCE(excluded.imdb_id, media_items.imdb_id),
        library_name = excluded.library_name,
        genres = COALESCE(excluded.genres, media_items.genres),
        keywords = COALESCE(excluded.keywords, media_items.keywords),
        studios = COALESCE(excluded.studios, media_items.studios),
        countries = COALESCE(excluded.countries, media_items.countries),
        official_rating = COALESCE(excluded.official_rating, media_items.official_rating),
        original_title = COALESCE(excluded.original_title, media_items.original_title),
        series_status = COALESCE(media_items.series_status, excluded.series_status),
        end_date = COALESCE(excluded.end_date, media_items.end_date),
        date_added = COALESCE(media_items.date_added, excluded.date_added),
        collections = CASE WHEN excluded.collections IS NOT NULL THEN excluded.collections ELSE media_items.collections END,
        last_seen_at = CURRENT_TIMESTAMP,
        missing_from_jellyfin = 0
    `);
    const findByJellyfin = db.prepare("SELECT id, kind, watched, last_watched_at, unwatched_at FROM media_items WHERE jellyfin_id = ?");
    for (const item of mediaItems) {
      const kind = kindOf(item);
      const tmdb = providerId(item, "tmdb");
      if (!findByJellyfin.get(item.Id)) {
        // Adopt a placeholder created from Netflix history or from Discover.
        const tmdbPlaceholder = tmdb ? db.prepare("SELECT id FROM media_items WHERE jellyfin_id = ?").get(`tmdb:${kind === "movie" ? "movie" : "series"}:${tmdb}`) as { id: number } | undefined : undefined;
        if (tmdbPlaceholder) db.prepare("UPDATE media_items SET jellyfin_id = ? WHERE id = ?").run(item.Id, tmdbPlaceholder.id);
        else if (item.Type === "Series") {
          const placeholders = db.prepare("SELECT id, title FROM media_items WHERE jellyfin_id LIKE 'netflix:%'").all() as Array<{ id: number; title: string }>;
          const matches = placeholders.filter((entry) => normalizeTitle(entry.title) === normalizeTitle(item.Name));
          if (matches.length === 1) db.prepare("UPDATE media_items SET jellyfin_id = ? WHERE id = ?").run(item.Id, matches[0].id);
        }
      }
      upsertMedia.run(
        item.Id, kind, item.Name, item.SortName ?? item.Name, item.ProductionYear ?? null, item.Overview ?? null,
        item.PremiereDate ?? null, item.CommunityRating ?? null, item.ImageTags?.Primary ?? null, item.BackdropImageTags?.[0] ?? null,
        tmdb, providerId(item, "tvdb"), providerId(item, "imdb"), item.LibraryName ?? null,
        jsonOrNull(item.Genres), jsonOrNull(item.Tags), jsonOrNull(item.Studios?.map((studio) => studio.Name)),
        jsonOrNull(item.ProductionLocations), item.OfficialRating ?? null, item.OriginalTitle ?? null,
        item.Type === "Series" ? item.Status ?? null : null, item.EndDate ?? null, toIso(item.DateCreated),
        item.Type === "Movie" ? jsonOrNull(collections.get(item.Id)) : null,
      );
      const local = findByJellyfin.get(item.Id) as { id: number; kind: string; watched: number; last_watched_at: string | null; unwatched_at: string | null };
      if (kind === "movie" && item.RunTimeTicks && item.RunTimeTicks > 0) db.prepare("UPDATE media_items SET runtime_minutes=? WHERE id=?").run(item.RunTimeTicks / 600_000_000, local.id);
      if (kind === "sport") {
        // Sport has its own schedule from Sportarr; drop any wrong TV-guide match.
        db.prepare("DELETE FROM episodes WHERE media_item_id = ? AND tvmaze_id IS NOT NULL AND jellyfin_id IS NULL AND sportarr_id IS NULL AND watched = 0").run(local.id);
        db.prepare("UPDATE media_items SET tvmaze_id = NULL, network = CASE WHEN tvmaze_id IS NOT NULL THEN NULL ELSE network END WHERE id = ?").run(local.id);
      }
      if (kind === "movie" && item.UserData?.Played) {
        const played = toIso(item.UserData.LastPlayedDate);
        if (acceptsViewing(local.unwatched_at, played)) {
          const bulk = bulkFilms.has(`films|${minute(played)}`);
          const date = bulk ? null : played;
          db.prepare(`UPDATE media_items SET watched = 1, unwatched_at = NULL, want_to_watch = 0,
            last_watched_at = CASE WHEN ? IS NOT NULL AND (last_watched_at IS NULL OR last_watched_at < ?) THEN ? ELSE last_watched_at END
            WHERE id = ?`).run(date, date, date, local.id);
          if (date) logViewing(local.id, null, date, "jellyfin");
        }
      }
    }

    const findSeries = db.prepare("SELECT id, kind FROM media_items WHERE jellyfin_id = ? AND kind IN ('series', 'sport')");
    const findEpisode = db.prepare("SELECT id, watched, watched_at, unwatched_at, sportarr_id FROM episodes WHERE media_item_id = ? AND season_number = ? AND episode_number = ?");
    const upsertEpisode = db.prepare(`
      INSERT INTO episodes (
        media_item_id, jellyfin_id, title, season_number, episode_number, air_date, air_timestamp, runtime_minutes, overview,
        in_library, round_name, session_name, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(media_item_id, season_number, episode_number) DO UPDATE SET
        jellyfin_id = excluded.jellyfin_id,
        title = CASE WHEN episodes.sportarr_id IS NOT NULL THEN episodes.title ELSE excluded.title END,
        air_date = COALESCE(episodes.air_date, excluded.air_date),
        air_timestamp = COALESCE(episodes.air_timestamp, excluded.air_timestamp),
        runtime_minutes = COALESCE(excluded.runtime_minutes, episodes.runtime_minutes),
        overview = COALESCE(excluded.overview, episodes.overview),
        in_library = MAX(episodes.in_library, excluded.in_library),
        round_name = COALESCE(episodes.round_name, excluded.round_name),
        session_name = COALESCE(episodes.session_name, excluded.session_name),
        last_seen_at = CURRENT_TIMESTAMP
    `);
    // Another series may hold this Jellyfin id from an earlier, different numbering.
    const releaseJellyfinId = db.prepare("UPDATE episodes SET jellyfin_id = NULL WHERE jellyfin_id = ? AND NOT (media_item_id = ? AND season_number = ? AND episode_number = ?)");
    for (const item of episodes) {
      if (!item.SeriesId) continue;
      const series = findSeries.get(item.SeriesId) as { id: number; kind: string } | undefined;
      if (!series) continue;
      const season = item.ParentIndexNumber ?? 0;
      const number = item.IndexNumber ?? (Number.parseInt(item.Id.slice(-6), 16) || 0);
      const sport = series.kind === "sport" ? splitSportTitle(item.Name) : null;
      releaseJellyfinId.run(item.Id, series.id, season, number);
      upsertEpisode.run(
        series.id, item.Id, item.Name, season, number,
        item.PremiereDate?.slice(0, 10) ?? null, item.PremiereDate ?? null,
        item.RunTimeTicks ? Math.round(item.RunTimeTicks / 600_000_000) : null, item.Overview ?? null,
        item.LocationType === "Virtual" ? 0 : 1, sport?.round ?? null, sport?.session ?? null,
      );
      if (!item.UserData?.Played) continue;
      const existing = findEpisode.get(series.id, season, number) as { id: number; watched: number; watched_at: string | null; unwatched_at: string | null };
      const played = toIso(item.UserData.LastPlayedDate);
      if (!acceptsViewing(existing.unwatched_at, played)) continue;
      if (bulkEpisodes.has(`${item.SeriesId}|${minute(played)}`) || !played) {
        if (existing.watched === 0) db.prepare("UPDATE episodes SET watched = 1, watched_at = NULL, watched_source = 'bulk', unwatched_at = NULL WHERE id = ?").run(existing.id);
      } else {
        recordEpisodeViewing(existing.id, series.id, played, "jellyfin");
      }
    }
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
    WHERE kind = 'series' AND tracking_status = 'following'
    ORDER BY title
  `).all() as Row[];
  return rows.map((row) => ({
    id: Number(row.id),
    title: String(row.title),
    year: number(row.year),
    tvdbId: text(row.tvdb_id),
    imdbId: text(row.imdb_id),
    tvmazeId: number(row.tvmaze_id),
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
  const releaseTvmazeId = db.prepare("UPDATE episodes SET tvmaze_id = NULL WHERE tvmaze_id = ? AND media_item_id != ?");
  db.transaction(() => {
    for (const episode of episodes) {
      releaseTvmazeId.run(episode.id, mediaId);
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
    db.prepare("UPDATE media_items SET schedule_complete=1 WHERE id=?").run(mediaId);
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

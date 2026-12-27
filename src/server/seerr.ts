import { genreNames } from "../shared/genres";
import { rememberDiscovery } from "./discovery-cache";
import { serviceJson, serviceSend, cachedAvailability } from "./integrations";
import type { Availability, DiscoveryData, DiscoveryItem } from "../shared/types";
import { HttpError } from "./http";
import { db } from "./db";

/**
 * Seerr adapter. Everything Seerr-specific lives here so the rest of the app
 * talks about "requests" and could use a different request service later.
 *
 * Seerr media status: 1 unknown, 2 pending, 3 processing, 4 partly available,
 * 5 available, 6 blocked, 7 deleted. Request status: 1 pending approval,
 * 2 approved, 3 declined, 4 failed, 5 completed.
 */
export type TitleKind = "series" | "movie";

export interface SeerrRequest {
  id: number;
  status: number;
  type?: "movie" | "tv";
  is4k?: boolean;
  media?: { id: number; tmdbId: number; tvdbId?: number | null; status: number; mediaType?: string; externalServiceId?: number | null };
  seasons?: Array<{ seasonNumber: number; status: number }>;
  createdAt?: string;
}
export interface SeerrMediaInfo {
  id?: number;
  status?: number;
  seasons?: Array<{ seasonNumber: number; status: number }>;
  requests?: SeerrRequest[];
  externalServiceId?: number | null;
}
export interface SeerrTitle {
  id: number; mediaType?: string; title?: string; name?: string; overview?: string;
  firstAirDate?: string; releaseDate?: string; lastAirDate?: string; posterPath?: string; backdropPath?: string;
  voteAverage?: number; voteCount?: number; video?: boolean; status?: string; originCountry?: string[]; inProduction?: boolean; originalLanguage?: string;
  genres?: Array<{ id?: number; name: string }>;
  seasons?: Array<{ seasonNumber: number; name: string; episodeCount?: number; airDate?: string | null }>;
  numberOfSeasons?: number; numberOfEpisodes?: number; popularity?: number; genreIds?: number[];
  runtime?: number; episodeRunTime?: number[]; tagline?: string; productionCompanies?: Array<{ name: string }>;
  credits?: { cast?: Array<{ name: string }> };
  externalIds?: { tvdbId?: number; imdbId?: string };
  networks?: Array<{ id: number; name: string }>;
  keywords?: Array<{ id: number; name: string }>;
  productionCountries?: Array<{ iso_3166_1: string; name: string }>;
  collection?: { id: number; name: string };
  releases?: { results?: Array<{ iso_3166_1: string; release_dates: Array<{ type: number; release_date: string }> }> };
  nextEpisodeToAir?: { seasonNumber: number; episodeNumber: number; airDate?: string } | null;
  mediaInfo?: SeerrMediaInfo;
  watchProviders?: Array<{ iso_3166_1: string; flatrate?: Array<{ name: string }> }>;
}
interface Page { results: SeerrTitle[]; totalResults?: number }

export function isRequestable(status?: number): boolean {
  return !status || status === 1 || status === 7;
}
export const activeRequest = (request: SeerrRequest) => request.status === 1 || request.status === 2;

export function validateRequest(title: SeerrTitle, mediaType: "tv" | "movie", selected: number[] = []) {
  const status = title.mediaInfo?.status;
  if (status === 6 || (mediaType === "movie" && !isRequestable(status))) {
    throw new HttpError("This title is already available, requested, or blocked", 409);
  }
  if (mediaType === "movie") return [];
  const valid = new Set(title.seasons?.map(season => season.seasonNumber));
  const requested = new Set((title.mediaInfo?.requests ?? []).filter(activeRequest).flatMap((request) => request.seasons?.map((season) => season.seasonNumber) ?? []));
  const seasons = [...new Set(selected)];
  if (!seasons.length || seasons.some(number => number < 1 || !valid.has(number) || requested.has(number)
    || !isRequestable(title.mediaInfo?.seasons?.find(season => season.seasonNumber === number)?.status))) {
    throw new HttpError("A selected season is unavailable for request or already requested", 409);
  }
  return seasons;
}

const path = (kind: TitleKind) => kind === "series" ? "tv" : "movie";

export async function seerrTitle(kind: TitleKind, id: number) {
  const title = await serviceJson<SeerrTitle>("seerr", `/api/v1/${path(kind)}/${id}?language=en-GB`);
  cacheTmdb(kind, title);
  rememberDiscovery(`title:${kind}:${id}`, title);
  return title;
}

/** Keep TMDB's networks/keywords/genres for Discover's "more like this" rows. */
export function cacheTmdb(kind: TitleKind, title: SeerrTitle) {
  const data = { networks: title.networks ?? [], keywords: title.keywords ?? [], genres: title.genres ?? [], originalLanguage: title.originalLanguage ?? null };
  db.prepare(`INSERT INTO tmdb_cache (media_type, tmdb_id, data, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(media_type, tmdb_id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`)
    .run(path(kind), title.id, JSON.stringify(data));
}
export async function seerrSeason(id: number, season: number) {
  return serviceJson<{episodes: Array<{name: string; seasonNumber: number; episodeNumber: number; airDate?: string; overview?: string}>}>("seerr", `/api/v1/tv/${id}/season/${season}`);
}
export async function createSeerrRequest(kind: TitleKind, tmdbId: number, seasons?: number[]) {
  return serviceJson<SeerrRequest>("seerr", "/api/v1/request", {
    method: "POST",
    body: JSON.stringify({ mediaType: path(kind), mediaId: tmdbId, ...(kind === "series" ? { seasons } : {}) }),
  });
}
export const deleteSeerrRequest = (id: number) => serviceSend("seerr", `/api/v1/request/${id}`, { method: "DELETE" });
/** Clears Seerr's record of a title (status back to "not requested"). Does not touch Radarr/Sonarr. */
export const deleteSeerrMedia = (id: number) => serviceSend("seerr", `/api/v1/media/${id}`, { method: "DELETE" });
export const retrySeerrRequest = (id: number) => serviceJson<SeerrRequest>("seerr", `/api/v1/request/${id}/retry`, { method: "POST" });

export async function listSeerrRequests(): Promise<SeerrRequest[]> {
  const all: SeerrRequest[] = [];
  for (let skip = 0; skip < 5000; skip += 100) {
    const page = await serviceJson<{ results: SeerrRequest[]; pageInfo?: { results?: number } }>("seerr", `/api/v1/request?take=100&skip=${skip}&filter=all&sort=added`);
    all.push(...page.results);
    if (page.results.length < 100) break;
  }
  return all;
}

/** Remember each title's request status locally, for chips on cards. */
export async function refreshRequestCache(): Promise<number> {
  const requests = await listSeerrRequests();
  const byTitle = new Map<string, SeerrRequest>();
  const rank = (request: SeerrRequest) => request.status === 1 || request.status === 2 ? 3 : request.status === 4 ? 2 : 1;
  for (const request of requests.filter((entry) => !entry.is4k && entry.media?.tmdbId)) {
    const key = `${request.type === "tv" ? "tv" : "movie"}:${request.media!.tmdbId}`;
    const current = byTitle.get(key);
    if (!current || rank(request) > rank(current) || (rank(request) === rank(current) && request.id > current.id)) byTitle.set(key, request);
  }
  db.transaction(() => {
    db.prepare("DELETE FROM request_cache").run();
    const insert = db.prepare("INSERT INTO request_cache (media_type, tmdb_id, request_id, request_status, media_status) VALUES (?, ?, ?, ?, ?)");
    for (const [key, request] of byTitle) {
      const [type, tmdbId] = key.split(":");
      insert.run(type, tmdbId, request.id, request.status, request.media?.status ?? null);
    }
  })();
  return byTitle.size;
}

export function updateRequestCache(kind: TitleKind, tmdbId: number, title: SeerrTitle | null) {
  const request = title?.mediaInfo?.requests?.filter(activeRequest).sort((a, b) => b.id - a.id)[0]
    ?? title?.mediaInfo?.requests?.sort((a, b) => b.id - a.id)[0];
  db.prepare(`INSERT INTO request_cache (media_type, tmdb_id, request_id, request_status, media_status, updated_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(media_type, tmdb_id) DO UPDATE SET
    request_id = excluded.request_id, request_status = excluded.request_status, media_status = excluded.media_status, updated_at = CURRENT_TIMESTAMP`)
    .run(path(kind), String(tmdbId), request?.id ?? null, request?.status ?? null, title?.mediaInfo?.status ?? null);
}

export async function searchSeerr(query: string): Promise<DiscoveryItem[]> {
  const result = await serviceJson<Page>("seerr", `/api/v1/search?query=${encodeURIComponent(query)}&language=en-GB`);
  return result.results.filter(item => item.mediaType === "tv" || item.mediaType === "movie").map(item => mapSeerrItem(item, item.mediaType === "tv" ? "series" : "movie"));
}

const inLocalLibrary = (kind: TitleKind, tmdbId: number) => Boolean(db.prepare(
  `SELECT 1 FROM media_items WHERE tmdb_id = ? AND kind ${kind === "movie" ? "= 'movie'" : "IN ('series', 'sport')"} AND missing_from_jellyfin = 0`,
).get(String(tmdbId)));

export function availabilityOf(item: SeerrTitle, kind: TitleKind): Availability {
  const status = item.mediaInfo?.status;
  if (status === 4 || status === 5 || inLocalLibrary(kind, item.id)) return "in_library";
  if (status === 6) return "blocked";
  if (status === 2 || status === 3 || item.mediaInfo?.requests?.some(activeRequest)) return "requested";
  const cached = cachedAvailability(kind, item.id);
  return cached && cached.fileCount > 0 ? "in_library" : null;
}

export function mapSeerrItem(item: SeerrTitle, kind: TitleKind): DiscoveryItem {
  return {
    genres: item.genres?.map(genre=>genre.name) ?? genreNames(item.genreIds), popularity: item.popularity ?? null,
    id: item.id, kind, title: item.title || item.name || "Untitled", overview: item.overview || "",
    date: item.releaseDate || item.firstAirDate || null,
    imageUrl: item.posterPath ? `https://image.tmdb.org/t/p/w500${item.posterPath}` : null,
    backdropUrl: item.backdropPath ? `https://image.tmdb.org/t/p/w1280${item.backdropPath}` : null,
    rating: item.voteAverage ? Math.round(item.voteAverage * 10) / 10 : null,
    availability: availabilityOf(item, kind),
  };
}

export async function seerrDiscovery(): Promise<DiscoveryData> {
  const query = "language=en-GB";
  // Older Seerr versions accept only language/page on this endpoint.
  const [trending, upcomingShows, upcomingMovies] = await Promise.all([
    Promise.all([1,2,3].map(page => serviceJson<Page>("seerr", `/api/v1/discover/trending?${query}&page=${page}`))),
    serviceJson<Page>("seerr", `/api/v1/discover/tv/upcoming?${query}`),
    serviceJson<Page>("seerr", `/api/v1/discover/movies/upcoming?${query}`),
  ]);
  const unique = (type: string) => [...new Map(trending.flatMap(page => page.results).filter(item => item.mediaType === type).map(item => [item.id, item])).values()];
  return {
    providerReady: true,
    trendingShows: unique("tv").slice(0, 12).map(item => mapSeerrItem(item, "series")),
    trendingMovies: unique("movie").slice(0, 12).map(item => mapSeerrItem(item, "movie")),
    upcomingShows: upcomingShows.results.slice(0, 12).map(item => mapSeerrItem(item, "series")),
    upcomingMovies: upcomingMovies.results.slice(0, 12).map(item => mapSeerrItem(item, "movie")),
  };
}

export async function seerrRecommendations(kind: TitleKind, tmdbId: number): Promise<SeerrTitle[]> {
  const page = await serviceJson<Page>("seerr", `/api/v1/${path(kind)}/${tmdbId}/recommendations?page=1&language=en-GB`);
  return page.results;
}
export async function seerrNetworkShows(networkId: number): Promise<SeerrTitle[]> {
  return (await serviceJson<Page>("seerr", `/api/v1/discover/tv/network/${networkId}?page=1&language=en-GB`)).results;
}
/** Note: on this endpoint Seerr treats `language` as an original-language filter. */
export async function seerrDiscoverTv(params: Record<string, string>, pages = 1): Promise<SeerrTitle[]> {
  const results = await Promise.all(Array.from({ length: pages }, (_, index) =>
    serviceJson<Page>("seerr", `/api/v1/discover/tv?${new URLSearchParams({ ...params, page: String(index + 1) })}`)));
  return results.flatMap((page) => page.results);
}
export async function seerrCollection(id: number) {
  return serviceJson<{ id: number; name: string; parts: SeerrTitle[] }>("seerr", `/api/v1/collection/${id}?language=en-GB`);
}

export async function browseSeerr(kind: TitleKind, filters: Record<string, string>) {
  const data = await serviceJson<Page & { totalPages: number }>("seerr", `/api/v1/discover/${kind === "series" ? "tv" : "movies"}?${new URLSearchParams(filters)}`);
  return { items: data.results.map(item => mapSeerrItem(item, kind)), totalPages: Math.min(500, data.totalPages) };
}

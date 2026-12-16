import { serviceJson, cachedAvailability } from "./integrations";
import type { DiscoveryData, DiscoveryItem, MediaKind } from "../shared/types";
import { HttpError } from "./http";

export interface SeerrMediaInfo {
  status?: number;
  seasons?: Array<{seasonNumber: number; status: number}>;
}
export interface SeerrTitle {
  id: number; mediaType?: string; title?: string; name?: string; overview?: string;
  firstAirDate?: string; releaseDate?: string; posterPath?: string; backdropPath?: string;
  voteAverage?: number; status?: string; genres?: Array<{name: string}>;
  seasons?: Array<{seasonNumber: number; name: string}>;
  credits?: {cast?: Array<{name: string}>}; externalIds?: {tvdbId?: number};
  mediaInfo?: SeerrMediaInfo;
  watchProviders?: Array<{iso_3166_1: string; flatrate?: Array<{name: string}>}>;
}
export function availabilityLabel(status?: number): string {
  return ({2: "Requested", 3: "Processing", 4: "Partly available", 5: "Available", 6: "Blocked"} as Record<number, string>)[status || 0] || "Not requested";
}
export function isRequestable(status?: number): boolean {
  return !status || status === 1;
}
export function validateRequest(title: SeerrTitle, mediaType: "tv" | "movie", selected: number[] = []) {
  const status = title.mediaInfo?.status;
  if (status === 6 || (mediaType === "movie" && !isRequestable(status))) {
    throw new HttpError("This title is already available, requested, or blocked in Seerr", 409);
  }
  if (mediaType === "movie") return [];
  const valid = new Set(title.seasons?.map(season => season.seasonNumber));
  const seasons = [...new Set(selected)];
  if (!seasons.length || seasons.some(number => number < 1 || !valid.has(number) || !isRequestable(title.mediaInfo?.seasons?.find(season => season.seasonNumber === number)?.status))) {
    throw new HttpError("A selected season is unavailable for request or already requested", 409);
  }
  return seasons;
}
export function seerrTitle(kind: MediaKind, id: number) {
  return serviceJson<SeerrTitle>("seerr", `/api/v1/${kind === "series" ? "tv" : "movie"}/${id}`);
}
export async function seerrSeason(id: number, season: number) {
  return serviceJson<{episodes: Array<{name: string; seasonNumber: number; episodeNumber: number; airDate?: string; overview?: string}>}>("seerr", `/api/v1/tv/${id}/season/${season}`);
}
export async function searchSeerr(query: string): Promise<DiscoveryItem[]> {
  const result = await serviceJson<{results: SeerrTitle[]}>("seerr", `/api/v1/search?query=${encodeURIComponent(query)}&language=en-GB`);
  return result.results.filter(item => item.mediaType === "tv" || item.mediaType === "movie").map(item => mapSeerrItem(item, item.mediaType === "tv" ? "series" : "movie"));
}
function mapSeerrItem(item: SeerrTitle, kind: MediaKind): DiscoveryItem {
  return {
    id: item.id, kind, title: item.title || item.name || "Untitled", overview: item.overview || "",
    date: item.releaseDate || item.firstAirDate || null,
    imageUrl: item.posterPath ? `https://image.tmdb.org/t/p/w500${item.posterPath}` : null,
    backdropUrl: item.backdropPath ? `https://image.tmdb.org/t/p/w1280${item.backdropPath}` : null,
    rating: item.voteAverage ? Math.round(item.voteAverage * 10) / 10 : null,
    availability: discoveryAvailability(item, kind),
  };
}
export async function seerrDiscovery(): Promise<DiscoveryData> {
  const query = "language=en-GB";
  // Older Seerr versions accept only language/page on this endpoint.
  const [trending, upcomingShows, upcomingMovies] = await Promise.all([
    Promise.all([1,2,3].map(page => serviceJson<{results: SeerrTitle[]}>("seerr", `/api/v1/discover/trending?${query}&page=${page}`))),
    serviceJson<{results: SeerrTitle[]}>("seerr", `/api/v1/discover/tv/upcoming?${query}`),
    serviceJson<{results: SeerrTitle[]}>("seerr", `/api/v1/discover/movies/upcoming?${query}`),
  ]);
  const map = mapSeerrItem;
  return {
    providerReady: true,
    trendingShows: [...new Map(trending.flatMap(page => page.results).filter(item => item.mediaType === "tv").map(item => [item.id,item])).values()].slice(0,12).map(item => map(item,"series")),
    trendingMovies: [...new Map(trending.flatMap(page => page.results).filter(item => item.mediaType === "movie").map(item => [item.id,item])).values()].slice(0,12).map(item => map(item,"movie")),
    upcomingShows: upcomingShows.results.slice(0,12).map(item => map(item,"series")),
    upcomingMovies: upcomingMovies.results.slice(0,12).map(item => map(item,"movie")),
  };
}

function discoveryAvailability(item: SeerrTitle, kind: MediaKind) {
  if (item.mediaInfo) return availabilityLabel(item.mediaInfo.status);
  const cached = cachedAvailability(kind, item.id);
  return cached ? kind === "series" ? `${cached.fileCount} episodes on disk` : cached.fileCount ? "On disk" : "In Radarr" : undefined;
}

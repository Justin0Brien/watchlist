import { genreNames } from "../shared/genres";
import type { DiscoveryData, DiscoveryItem, MediaKind } from "../shared/types";
import { fetchJson } from "./http";

const API = "https://api.themoviedb.org/3";
const IMAGE = "https://image.tmdb.org/t/p";

interface TmdbItem {
  id: number;
  title?: string;
  name?: string;
  overview: string;
  release_date?: string;
  first_air_date?: string;
  poster_path: string | null;
  backdrop_path: string | null;
  vote_average: number;
  genre_ids?: number[]; popularity?: number;
  media_type?: string;
}
export async function searchTmdb(token: string, query: string): Promise<DiscoveryItem[]> {
  const data = await fetchJson<TmdbPage>(`${API}/search/multi?${new URLSearchParams({query, language: "en-GB", include_adult: "false"})}`, {headers: {Authorization: `Bearer ${token}`}});
  return data.results.filter(item => item.media_type === "tv" || item.media_type === "movie").map(item => mapItem(item, item.media_type === "tv" ? "series" : "movie"));
}

interface TmdbPage {
  results: TmdbItem[];
}

export function mapItem(item: TmdbItem, kind: "series" | "movie"): DiscoveryItem {
  return {
    genres: genreNames(item.genre_ids), popularity: item.popularity ?? null,
    id: item.id,
    kind,
    title: item.title ?? item.name ?? "Untitled",
    overview: item.overview,
    date: item.release_date ?? item.first_air_date ?? null,
    imageUrl: item.poster_path ? `${IMAGE}/w500${item.poster_path}` : null,
    backdropUrl: item.backdrop_path ? `${IMAGE}/w1280${item.backdrop_path}` : null,
    rating: item.vote_average ? Math.round(item.vote_average * 10) / 10 : null,
  };
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function fetchDiscovery(token: string, country: string): Promise<DiscoveryData> {
  const now = new Date();
  const horizon = new Date(now);
  horizon.setUTCDate(horizon.getUTCDate() + 90);
  const common = { language: "en-GB", region: country, page: "1", include_adult: "false" };
  const query = (extra: Record<string, string>) => new URLSearchParams({ ...common, ...extra });
  const headers = { Accept: "application/json", Authorization: `Bearer ${token}` };

  const [trendingShows, upcomingShows, trendingMovies, upcomingMovies] = await Promise.all([
    fetchJson<TmdbPage>(`${API}/trending/tv/week?${query({})}`, { headers }),
    fetchJson<TmdbPage>(`${API}/discover/tv?${query({
      sort_by: "popularity.desc",
      "first_air_date.gte": isoDate(now),
      "first_air_date.lte": isoDate(horizon),
    })}`, { headers }),
    fetchJson<TmdbPage>(`${API}/trending/movie/week?${query({})}`, { headers }),
    fetchJson<TmdbPage>(`${API}/discover/movie?${query({
      sort_by: "popularity.desc",
      "primary_release_date.gte": isoDate(now),
      "primary_release_date.lte": isoDate(horizon),
    })}`, { headers }),
  ]);

  return {
    providerReady: true,
    trendingShows: trendingShows.results.slice(0, 12).map((item) => mapItem(item, "series")),
    upcomingShows: upcomingShows.results.slice(0, 12).map((item) => mapItem(item, "series")),
    trendingMovies: trendingMovies.results.slice(0, 12).map((item) => mapItem(item, "movie")),
    upcomingMovies: upcomingMovies.results.slice(0, 12).map((item) => mapItem(item, "movie")),
  };
}

export async function browseTmdb(token: string, kind: "series" | "movie", filters: Record<string, string>): Promise<{ items: DiscoveryItem[]; totalPages: number }> {
  const query = new URLSearchParams({ ...filters, language: "en-GB", include_adult: "false" });
  const data = await fetchJson<TmdbPage & { total_pages: number }>(`${API}/discover/${kind === "series" ? "tv" : "movie"}?${query}`, { headers: { Authorization: `Bearer ${token}` } });
  return { items: data.results.map(item => mapItem(item, kind)), totalPages: Math.min(500, data.total_pages) };
}

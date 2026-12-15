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
}

interface TmdbPage {
  results: TmdbItem[];
}

function mapItem(item: TmdbItem, kind: MediaKind): DiscoveryItem {
  return {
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
      "vote_count.gte": "10",
    })}`, { headers }),
    fetchJson<TmdbPage>(`${API}/trending/movie/week?${query({})}`, { headers }),
    fetchJson<TmdbPage>(`${API}/discover/movie?${query({
      sort_by: "popularity.desc",
      "primary_release_date.gte": isoDate(now),
      "primary_release_date.lte": isoDate(horizon),
      "vote_count.gte": "5",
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

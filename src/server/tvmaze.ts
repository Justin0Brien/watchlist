import { fetchJson, HttpError } from "./http";

const API = "https://api.tvmaze.com";
export function fetchTvmazeShow(id: number): Promise<TvmazeShow> {
  return fetchJson<TvmazeShow>(`${API}/shows/${id}`, { headers: apiHeaders });
}
const apiHeaders = {
  Accept: "application/json",
  "User-Agent": "Watchlist/0.1 (self-hosted media tracker)",
};

export interface TvmazeShow {
  id: number;
  name: string;
  status: string;
  premiered: string | null;
  network: { name: string } | null;
  webChannel: { name: string } | null;
  externals: { tvrage: number | null; thetvdb: number | null; imdb: string | null };
}

export interface TvmazeEpisode {
  id: number;
  name: string;
  season: number;
  number: number | null;
  airdate: string;
  airtime: string;
  airstamp: string | null;
  runtime: number | null;
  summary: string | null;
  image: { medium: string; original: string } | null;
}

function stripHtml(value: string | null): string | null {
  return value
    ? value.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim()
    : null;
}

async function lookup(param: "thetvdb" | "imdb", value: string): Promise<TvmazeShow | null> {
  try {
    return await fetchJson<TvmazeShow>(
      `${API}/lookup/shows?${param}=${encodeURIComponent(value)}`,
      { headers: apiHeaders },
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

export async function resolveTvmazeShow(input: {
  title: string;
  year: number | null;
  tvdbId: string | null;
  imdbId: string | null;
}): Promise<TvmazeShow | null> {
  if (input.tvdbId) {
    const result = await lookup("thetvdb", input.tvdbId);
    if (result) return result;
  }
  if (input.imdbId) {
    const result = await lookup("imdb", input.imdbId);
    if (result) return result;
  }

  try {
    const show = await fetchJson<TvmazeShow>(
      `${API}/singlesearch/shows?q=${encodeURIComponent(input.title)}`,
      { headers: apiHeaders },
    );
    if (input.year && show.premiered) {
      const matchedYear = Number.parseInt(show.premiered.slice(0, 4), 10);
      if (Math.abs(matchedYear - input.year) > 1) return null;
    }
    return show;
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

export async function fetchTvmazeEpisodes(showId: number): Promise<TvmazeEpisode[]> {
  const episodes = await fetchJson<TvmazeEpisode[]>(
    `${API}/shows/${showId}/episodes?specials=1`,
    { headers: apiHeaders },
    30_000,
  );
  return episodes.map((episode) => ({ ...episode, summary: stripHtml(episode.summary) }));
}

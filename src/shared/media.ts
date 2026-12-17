import type { SeriesState } from "./types";

export function cleanTitle(title: string): string {
  return title.replace(/\s*[\[{](?:tvdb|tmdb|imdb)(?:id)?[-= :][^\]}]*[\]}]/gi, "")
    .replace(/\s*\((?:19|20)\d{2}\)\s*$/, "").trim();
}

export function hasAired(episode: { airTimestamp: string | null; airDate: string | null }, now = Date.now()): boolean {
  if (episode.airTimestamp) return new Date(episode.airTimestamp).getTime() <= now;
  // Without a broadcast time, wait until the date has finished (UTC).
  return Boolean(episode.airDate && new Date(`${episode.airDate}T23:59:59Z`).getTime() <= now);
}

/** An episode can be marked watched once it has aired, or if it is already in the library. */
export function canWatch(episode: { airTimestamp: string | null; airDate: string | null; inLibrary?: boolean }, now = Date.now()): boolean {
  return Boolean(episode.inLibrary) || hasAired(episode, now);
}

/** TVmaze, TMDB, Sonarr and Sportarr all describe show status differently. */
export function seriesState(status: string | null | undefined): SeriesState {
  const value = status?.toLowerCase().trim();
  if (!value) return null;
  if (["ended", "canceled", "cancelled"].includes(value)) return "ended";
  if (["upcoming", "in development", "planned", "pilot"].includes(value)) return "upcoming";
  return "continuing";
}

export function seriesStateLabel(state: SeriesState): string | null {
  return state === "continuing" ? "Continuing" : state === "ended" ? "Ended" : state === "upcoming" ? "Upcoming" : null;
}

const genreAliases: Record<string, string[]> = {
  "sci-fi": ["Sci-fi"],
  "science fiction": ["Sci-fi"],
  "sci-fi & fantasy": ["Sci-fi", "Fantasy"],
  "action & adventure": ["Action", "Adventure"],
  "war & politics": ["War", "Politics"],
  "game show": ["Quiz & game shows"],
  "game-show": ["Quiz & game shows"],
  "games & quizzes": ["Quiz & game shows"],
  "quiz": ["Quiz & game shows"],
  "reality": ["Reality"],
  "reality tv": ["Reality"],
  "reality-tv": ["Reality"],
  "talk": ["Talk shows"],
  "talk show": ["Talk shows"],
  "talk-show": ["Talk shows"],
  "mini-series": ["Miniseries"],
  "miniseries": ["Miniseries"],
  "tv movie": ["TV film"],
  "suspense": ["Thriller"],
  "documentary": ["Documentary & factual"],
  "factual": ["Documentary & factual"],
  "home and garden": ["Home & garden"],
  "kids": ["Children's"],
  "children": ["Children's"],
  "news": ["News"],
  "soap": ["Soap"],
};

/** Merge the many spellings Jellyfin, TMDB and TVDB use into one tag each. */
export function normaliseGenres(genres: Iterable<string>): string[] {
  const result = new Set<string>();
  for (const genre of genres) {
    const key = genre.trim().toLowerCase();
    if (!key) continue;
    for (const tag of genreAliases[key] ?? [genre.trim().replace(/^./, (character) => character.toUpperCase())]) result.add(tag);
  }
  return [...result];
}

export function decadeTag(year: number | null | undefined): string | null {
  return year && year > 1880 ? `${Math.floor(year / 10) * 10}s` : null;
}

/** Split Sportarr titles such as "Abu Dhabi Grand Prix - Practice 1". */
export function splitSportTitle(title: string): { round: string; session: string } {
  const cleaned = title.replace(/\s*\(\d{4}-\d{2}-\d{2}\)\s*$/, "").trim();
  const index = cleaned.lastIndexOf(" - ");
  return index > 0
    ? { round: cleaned.slice(0, index).trim(), session: cleaned.slice(index + 3).trim() }
    : { round: cleaned, session: "Event" };
}

/** Group session names for the calendar filter. */
export function sessionGroup(session: string | null | undefined): "Practice" | "Qualifying" | "Sprint" | "Race" | "Other" {
  const value = session?.toLowerCase() ?? "";
  if (value.includes("practice")) return "Practice";
  // "Sprint Qualifying" and "Sprint Shootout" belong with the sprint.
  if (value.includes("sprint")) return "Sprint";
  if (value.includes("qualifying") || value.includes("shootout")) return "Qualifying";
  if (value.includes("race") || value.includes("grand prix")) return "Race";
  return "Other";
}

/** "S2 E5". TVmaze numbers unnumbered specials by their id, which would read "S72 E3838382". */
export function episodeCode(episode: { seasonNumber: number; episodeNumber: number }): string {
  return episode.episodeNumber > 999 ? `S${episode.seasonNumber} special` : `S${episode.seasonNumber} E${episode.episodeNumber}`;
}

export function cleanTitle(title: string): string {
  return title.replace(/\s*[\[{](?:tvdb|tmdb|imdb)(?:id)?[-= :][^\]}]*[\]}]/gi, "")
    .replace(/\s*\((?:19|20)\d{2}\)\s*$/, "").trim();
}

export function hasAired(episode: { airTimestamp: string | null; airDate: string | null }, now = Date.now()): boolean {
  if (episode.airTimestamp) return new Date(episode.airTimestamp).getTime() <= now;
  // Without a broadcast time, wait until the date has finished (UTC).
  return Boolean(episode.airDate && new Date(`${episode.airDate}T23:59:59Z`).getTime() <= now);
}

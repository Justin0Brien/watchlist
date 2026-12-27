/** Netflix may omit the season marker. Keep every colon boundary as a
 * possibility: a colon is also valid in the production or episode name. */
export function netflixTitleParts(value: string) {
  const explicit = value.match(
    /^(.+?): (?:Season|Series|Limited Series|Volume|Part)\s*(\d*): (.+)$/i,
  );
  if (explicit)
    return [
      {
        title: explicit[1],
        season: Number(explicit[2]) || 1,
        episode: explicit[3],
      },
    ];
  const parts: Array<{
    title: string;
    season: number | null;
    episode: string;
  }> = [];
  for (
    let position = value.lastIndexOf(": ");
    position > 0;
    position = value.lastIndexOf(": ", position - 1)
  ) {
    parts.push({
      title: value.slice(0, position),
      season: null,
      episode: value.slice(position + 2),
    });
  }
  return parts;
}
export function netflixSearchTitle(value: string) {
  const parts = netflixTitleParts(value);
  return parts.at(-1)?.title ?? value;
}

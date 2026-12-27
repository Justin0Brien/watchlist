import { db } from "./db";
import { fetchJson, HttpError } from "./http";
import { getPrivateSettings } from "./settings";
import { cachedDiscovery } from "./discovery-cache";
import { mapItem } from "./tmdb";
import { withoutHidden } from "./discover";
import type { DiscoveryItem } from "../shared/types";
export const awardCategories = {
  "best-picture": {
    label: "Best Picture",
    pattern: "^Academy Award for Best Picture",
  },
  oscar: { label: "Oscar winners", pattern: "^Academy Award" },
  bafta: { label: "BAFTA winners", pattern: "^(BAFTA|British Academy)" },
  emmy: { label: "Emmy winners", pattern: "Emmy Award" },
  "golden-globe": { label: "Golden Globe winners", pattern: "^Golden Globe" },
} as const;
export async function awardDiscovery(category: keyof typeof awardCategories) {
  const token = getPrivateSettings().tmdbToken;
  if (!token)
    throw new HttpError(
      "Add a TMDB read token in Settings to discover award winners.",
      503,
    );
  const categoryInfo = awardCategories[category];
  const data = await cachedDiscovery(
    `awards:v1:${category}`,
    async () => {
      const query = `SELECT DISTINCT ?imdb ?awardLabel ?date WHERE {
   { ?item wdt:P166 ?award. } UNION { ?winner p:P166 ?statement. ?statement ps:P166 ?award; pq:P1686 ?item. }
   ?item wdt:P345 ?imdb. FILTER(STRSTARTS(?imdb,"tt"))
   ?award rdfs:label ?awardLabel. FILTER(LANG(?awardLabel)="en") FILTER(REGEX(?awardLabel,"${categoryInfo.pattern}","i"))
   OPTIONAL { ?item wdt:P577 ?date }
  } ORDER BY DESC(?date) LIMIT 60`;
      const response = await fetchJson<{
        results: {
          bindings: Array<{
            imdb: { value: string };
            awardLabel: { value: string };
          }>;
        };
      }>(
        "https://query.wikidata.org/sparql",
        {
          method: "POST",
          headers: {
            Accept: "application/sparql-results+json",
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent":
              "Watchlist/0.3 (https://github.com/Justin0Brien/watchlist; personal award discovery)",
          },
          body: new URLSearchParams({ query }),
        },
        60000,
      );
      const winners = new Map<string, string[]>();
      for (const row of response.results.bindings)
        if (/^tt\d+$/.test(row.imdb.value))
          winners.set(row.imdb.value, [
            ...new Set([
              ...(winners.get(row.imdb.value) ?? []),
              row.awardLabel.value,
            ]),
          ]);
      const items: DiscoveryItem[] = [];
      const entries = [...winners.entries()];
      for (let index = 0; index < entries.length; index += 3) {
        const batch = await Promise.all(
          entries.slice(index, index + 3).map(async ([imdb, categories]) => {
            const found = await cachedDiscovery(
              `imdb:${imdb}`,
              () =>
                fetchJson<{ movie_results: any[]; tv_results: any[] }>(
                  `https://api.themoviedb.org/3/find/${imdb}?external_source=imdb_id&language=en-GB`,
                  { headers: { Authorization: `Bearer ${token}` } },
                ),
              7 * 86400000,
            );
            return [
              ...found.movie_results.map((raw) => mapItem(raw, "movie")),
              ...found.tv_results.map((raw) => mapItem(raw, "series")),
            ].map((item) => ({ ...item, awardTags: categories }));
          }),
        );
        items.push(...batch.flat());
      }
      return [
        ...new Map(
          items.map((item) => [`${item.kind}:${item.id}`, item]),
        ).values(),
      ];
    },
    7 * 86400000,
  );
  const items = withoutHidden(data).filter(
    (item) =>
      !db
        .prepare(
          "SELECT 1 FROM media_items WHERE kind=? AND tmdb_id=? AND missing_from_jellyfin=0",
        )
        .get(item.kind, String(item.id)),
  );
  return { items, totalPages: 1 };
}

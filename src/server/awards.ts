import { db } from "./db";
import { fetchJson } from "./http";
import { integration } from "./integrations";

/**
 * Award tags come from two sources:
 * - Wikidata (no key): "award received" statements, looked up by IMDb id.
 * - OMDb (your key): an awards summary such as "Won 2 Oscars", plus IMDb,
 *   Rotten Tomatoes and Metacritic scores.
 * Only IMDb ids of titles in the library are sent; never viewing history.
 */

const userAgent = "Watchlist/0.2 (self-hosted media tracker)";
export const awardTagNames = ["Oscar winner", "Best Picture", "BAFTA winner", "Emmy winner", "Golden Globe winner"] as const;

export function tagsFromAwardLabels(labels: string[]): string[] {
  const tags = new Set<string>();
  for (const label of labels) {
    if (/^Academy Award for Best Picture/i.test(label)) tags.add("Best Picture");
    if (/^Academy Award/i.test(label)) tags.add("Oscar winner");
    else if (/^(BAFTA|British Academy)/i.test(label)) tags.add("BAFTA winner");
    else if (/Emmy Award/i.test(label)) tags.add("Emmy winner");
    else if (/^Golden Globe/i.test(label)) tags.add("Golden Globe winner");
  }
  return [...tags];
}

/** Parses OMDb's summary, e.g. "Won 2 Oscars. 126 wins & 375 nominations total". */
export function tagsFromOmdbAwards(text: string | null | undefined): string[] {
  if (!text) return [];
  const tags = new Set<string>();
  if (/Won \d+ Oscars?/i.test(text)) tags.add("Oscar winner");
  if (/Won \d+ Primetime Emmys?/i.test(text)) tags.add("Emmy winner");
  if (/Won \d+ BAFTA/i.test(text)) tags.add("BAFTA winner");
  if (/Won \d+ Golden Globes?/i.test(text)) tags.add("Golden Globe winner");
  return [...tags];
}

function mergeTags(current: string | null, extra: string[]): string {
  const existing = current ? JSON.parse(current) as string[] : [];
  return JSON.stringify([...new Set([...existing, ...extra])].sort((a, b) => awardTagNames.indexOf(a as never) - awardTagNames.indexOf(b as never)));
}

async function wikidataAwards(imdbIds: string[]): Promise<Map<string, string[]>> {
  const query = `SELECT ?imdb ?awardLabel WHERE {
    VALUES ?imdb { ${imdbIds.map((id) => `"${id}"`).join(" ")} }
    ?item wdt:P345 ?imdb ; wdt:P166 ?award .
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
  }`;
  const result = await fetchJson<{ results: { bindings: Array<{ imdb: { value: string }; awardLabel?: { value: string } }> } }>(
    "https://query.wikidata.org/sparql",
    { method: "POST", headers: { Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": userAgent }, body: new URLSearchParams({ query }) },
    60_000,
  );
  const labels = new Map<string, string[]>();
  for (const binding of result.results.bindings) {
    if (binding.awardLabel) labels.set(binding.imdb.value, [...(labels.get(binding.imdb.value) ?? []), binding.awardLabel.value]);
  }
  return labels;
}

export async function refreshAwards(options: { omdbLimit?: number } = {}): Promise<string> {
  const messages: string[] = [];
  const due = db.prepare(`SELECT id, imdb_id FROM media_items WHERE imdb_id LIKE 'tt%' AND kind IN ('series', 'movie')
    AND (awards_checked_at IS NULL OR awards_checked_at < datetime('now', '-30 days'))`).all() as Array<{ id: number; imdb_id: string }>;
  let tagged = 0;
  for (let index = 0; index < due.length; index += 150) {
    const batch = due.slice(index, index + 150);
    try {
      const labels = await wikidataAwards(batch.map((row) => row.imdb_id));
      db.transaction(() => {
        for (const row of batch) {
          const tags = tagsFromAwardLabels(labels.get(row.imdb_id) ?? []);
          if (tags.length) tagged += 1;
          const current = db.prepare("SELECT award_tags FROM media_items WHERE id = ?").get(row.id) as { award_tags: string | null };
          db.prepare("UPDATE media_items SET award_tags = ?, awards_checked_at = CURRENT_TIMESTAMP WHERE id = ?").run(mergeTags(current.award_tags, tags), row.id);
        }
      })();
    } catch {
      messages.push("Wikidata awards lookup failed; will retry next sync");
      break;
    }
  }
  if (due.length) messages.push(`Awards checked for ${due.length} titles (${tagged} winners)`);

  const key = integration("omdb").key;
  if (key) {
    // OMDb's free tier allows 1,000 lookups a day; syncs run every few hours.
    const limit = options.omdbLimit ?? 150;
    const pending = db.prepare(`SELECT id, imdb_id FROM media_items WHERE imdb_id LIKE 'tt%' AND kind IN ('series', 'movie')
      AND (omdb_checked_at IS NULL OR omdb_checked_at < datetime('now', '-60 days'))
      ORDER BY omdb_checked_at IS NOT NULL, missing_from_jellyfin, id LIMIT ?`).all(limit) as Array<{ id: number; imdb_id: string }>;
    let checked = 0;
    for (const row of pending) {
      try {
        const result = await fetchJson<{ Response: string; Error?: string; Awards?: string; Ratings?: Array<{ Source: string; Value: string }>; Language?: string }>(
          `https://www.omdbapi.com/?i=${encodeURIComponent(row.imdb_id)}&apikey=${encodeURIComponent(key)}`,
        );
        if (result.Response !== "True") {
          if (/limit/i.test(result.Error ?? "")) break;
          db.prepare("UPDATE media_items SET omdb_checked_at = CURRENT_TIMESTAMP WHERE id = ?").run(row.id);
          continue;
        }
        const awards = result.Awards && result.Awards !== "N/A" ? result.Awards : null;
        const ratings: Record<string, string> = {};
        for (const rating of result.Ratings ?? []) {
          if (rating.Source === "Internet Movie Database") ratings.imdb = rating.Value;
          if (rating.Source === "Rotten Tomatoes") ratings.rottenTomatoes = rating.Value;
          if (rating.Source === "Metacritic") ratings.metacritic = rating.Value;
        }
        const current = db.prepare("SELECT award_tags FROM media_items WHERE id = ?").get(row.id) as { award_tags: string | null };
        db.prepare(`UPDATE media_items SET awards_text = ?, ratings = ?, award_tags = ?,
            original_language = COALESCE(original_language, ?), omdb_checked_at = CURRENT_TIMESTAMP WHERE id = ?`)
          .run(awards, JSON.stringify(ratings), mergeTags(current.award_tags, tagsFromOmdbAwards(awards)), result.Language?.split(",")[0]?.trim() || null, row.id);
        checked += 1;
      } catch {
        break;
      }
    }
    if (checked) messages.push(`Ratings and awards fetched for ${checked} titles`);
  }
  return messages.join(" · ");
}

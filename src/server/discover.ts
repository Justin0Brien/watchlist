import { db } from "./db";
import { integration } from "./integrations";
import { getMedia } from "./repository";
import {
  mapSeerrItem, seerrCollection, seerrDiscoverTv, seerrRecommendations, seerrTitle,
  type SeerrTitle, type TitleKind,
} from "./seerr";
import { cleanTitle } from "../shared/media";
import { getPrivateSettings } from "./settings";
import type { DiscoveryItem, DiscoveryRow } from "../shared/types";

/**
 * "For you" rows built from what you actually watch and own, using TMDB data
 * through the existing Seerr connection (no extra keys).
 */

interface Cached { networks: Array<{ id: number; name: string }>; keywords: Array<{ id: number; name: string }>; genres: Array<{ id?: number; name: string }>; originalLanguage: string | null }

let cache: { at: number; rows: DiscoveryRow[] } | null = null;
/** TMDB keywords that describe a kind of show, used for "More quiz shows" style rows. */
const showFormats = new Set([
  "quiz show", "quiz", "trivia", "game show", "panel show", "talk show", "cooking competition", "baking competition", "reality competition",
  "competition", "sketch comedy", "stand-up comedy", "mockumentary", "true crime", "nature documentary", "wildlife", "motorsport",
  "car", "cars", "home improvement", "property", "antiques", "travel", "docuseries", "police procedural", "legal drama",
  "medical drama", "period drama", "sitcom", "anthology", "spy", "heist", "time travel", "space", "superhero", "zombie",
  "vampire", "dystopia", "post-apocalyptic future", "cyberpunk", "nordic noir", "scandinavian noir", "whodunit",
  "murder mystery", "cozy mystery", "procedural", "courtroom", "political drama", "political thriller", "espionage",
  "science", "history", "archaeology", "art", "music competition", "singing competition", "dating", "makeover",
]);

function pluralKeyword(name: string): string {
  return /show$/i.test(name) ? `${name}s` : /s$/i.test(name) ? name : `${name} shows`;
}

/** TMDB metadata for every show you watch, weighted by how much of it you've watched. */
function followedProfiles(): Array<{ watched: number; data: Cached }> {
  const rows = db.prepare(`
    SELECT m.tmdb_id, (SELECT COUNT(*) FROM episodes e WHERE e.media_item_id = m.id AND e.watched = 1) AS watched, c.data
    FROM media_items m JOIN tmdb_cache c ON c.media_type = 'tv' AND c.tmdb_id = CAST(m.tmdb_id AS INTEGER)
    WHERE m.kind = 'series' AND m.tracking_status = 'following'
  `).all() as Array<{ watched: number; data: string }>;
  return rows.map((row) => ({ watched: row.watched, data: JSON.parse(row.data) as Cached }));
}

/** Fill in TMDB metadata for shows you watch (a few per sync). */
export async function refreshTmdbProfiles(limit = 40): Promise<number> {
  if (!integration("seerr").key) return 0;
  const rows = db.prepare(`SELECT m.tmdb_id FROM media_items m LEFT JOIN tmdb_cache c ON c.media_type = 'tv' AND c.tmdb_id = CAST(m.tmdb_id AS INTEGER)
    WHERE m.kind = 'series' AND m.tracking_status = 'following' AND m.tmdb_id IS NOT NULL
      AND (c.updated_at IS NULL OR c.updated_at < datetime('now', '-30 days')) LIMIT ?`).all(limit) as Array<{ tmdb_id: string }>;
  let refreshed = 0;
  for (const row of rows) if (await settle(seerrTitle("series", Number(row.tmdb_id)))) refreshed += 1;
  return refreshed;
}
export function clearDiscoveryCache() { cache = null; }

function hiddenKeys(): Set<string> {
  return new Set((db.prepare("SELECT media_type, tmdb_id FROM discover_hidden").all() as Array<{ media_type: string; tmdb_id: number }>)
    .map((row) => `${row.media_type === "tv" ? "series" : "movie"}:${row.tmdb_id}`));
}

function ownedKeys(): Set<string> {
  return new Set((db.prepare("SELECT kind, tmdb_id FROM media_items WHERE tmdb_id IS NOT NULL").all() as Array<{ kind: string; tmdb_id: string }>)
    .map((row) => `${row.kind === "movie" ? "movie" : "series"}:${row.tmdb_id}`));
}

function cachedTmdb(type: "tv" | "movie", tmdbId: string | number): Cached | null {
  const row = db.prepare("SELECT data FROM tmdb_cache WHERE media_type = ? AND tmdb_id = ?").get(type, Number(tmdbId)) as { data: string } | undefined;
  return row ? JSON.parse(row.data) as Cached : null;
}

async function settle<T>(promise: Promise<T>): Promise<T | null> {
  try { return await promise; } catch { return null; }
}

/** Shows you watch, most recently watched first, then those with the most episodes watched. */
function seedShows(limit: number) {
  return db.prepare(`
    SELECT m.id, m.tmdb_id, m.title, MAX(w.watched_at) AS last_viewed,
      (SELECT COUNT(*) FROM episodes e WHERE e.media_item_id = m.id AND e.watched = 1) AS watched
    FROM media_items m LEFT JOIN watch_events w ON w.media_item_id = m.id
    WHERE m.kind = 'series' AND m.tmdb_id IS NOT NULL AND m.tracking_status = 'following'
    GROUP BY m.id ORDER BY last_viewed IS NULL, last_viewed DESC, watched DESC LIMIT ?
  `).all(limit) as Array<{ id: number; tmdb_id: string; title: string; watched: number }>;
}

export async function personalDiscovery(): Promise<DiscoveryRow[]> {
  if (!integration("seerr").key) return [];
  if (cache && Date.now() - cache.at < 60 * 60 * 1000) return filterRows(cache.rows);
  const owned = ownedKeys();
  const country = getPrivateSettings().country;
  /** Shows made in your country first; TMDB's lists are otherwise dominated by the US. */
  const local = (items: SeerrTitle[]) => [...items].sort((a, b) => Number(Boolean(b.originCountry?.includes(country))) - Number(Boolean(a.originCountry?.includes(country))));
  const used = new Set<string>();
  const fresh = (items: SeerrTitle[], kind: TitleKind, max = 16): DiscoveryItem[] => {
    const result: DiscoveryItem[] = [];
    for (const item of items) {
      const key = `${kind}:${item.id}`;
      if (owned.has(key) || used.has(key) || !item.posterPath) continue;
      used.add(key);
      result.push(mapSeerrItem(item, kind));
      if (result.length >= max) break;
    }
    return result;
  };
  const rows: DiscoveryRow[] = [];

  // 1. Because you watch …
  const seeds = seedShows(12);
  const seedRecommendations = await Promise.all(seeds.slice(0, 3).map(seed => settle(seerrRecommendations("series", Number(seed.tmdb_id)))));
  for (const [index, seed] of seeds.slice(0, 3).entries()) {
    const recommendations = seedRecommendations[index];
    const items = fresh(recommendations ?? [], "series");
    if (items.length >= 4) rows.push({ id: `because-${seed.id}`, title: `Because you watch ${cleanTitle(seed.title)}`, items });
  }
  const film = db.prepare(`SELECT m.id, m.tmdb_id, m.title FROM watch_events w JOIN media_items m ON m.id = w.media_item_id
    WHERE m.kind = 'movie' AND m.tmdb_id IS NOT NULL ORDER BY w.watched_at DESC LIMIT 1`).get() as { id: number; tmdb_id: string; title: string } | undefined;
  if (film) {
    const items = fresh(await settle(seerrRecommendations("movie", Number(film.tmdb_id))) ?? [], "movie");
    if (items.length >= 4) rows.push({ id: `because-${film.id}`, title: `Because you watched ${cleanTitle(film.title)}`, items });
  }

  // Make sure the shows you watch most have TMDB networks and keywords cached.
  const missingProfiles = seeds.filter(seed => !cachedTmdb("tv", seed.tmdb_id));
  for (let index = 0; index < missingProfiles.length; index += 3) await Promise.all(missingProfiles.slice(index, index + 3).map(seed => settle(seerrTitle("series", Number(seed.tmdb_id)))));

  // 2. More from the channels you watch most. Big streaming services are too broad to be useful here.
  const profiles = followedProfiles();
  const broad = /netflix|prime video|amazon|disney|apple tv|hulu|paramount|peacock|^max$|hbo max|youtube/i;
  const networks = new Map<number, { name: string; score: number; languages: Map<string, number> }>();
  for (const { watched, data } of profiles) {
    for (const network of data.networks.slice(0, 2).filter((entry) => !broad.test(entry.name))) {
      const current = networks.get(network.id) ?? { name: network.name, score: 0, languages: new Map<string, number>() };
      current.score += 1 + Math.min(watched, 50) / 25;
      if (data.originalLanguage) current.languages.set(data.originalLanguage, (current.languages.get(data.originalLanguage) ?? 0) + 1);
      networks.set(network.id, current);
    }
  }
  for (const [id, network] of [...networks].sort((a, b) => b[1].score - a[1].score).slice(0, 2)) {
    const language = [...network.languages].sort((a, b) => b[1] - a[1])[0]?.[0];
    const items = fresh(local(await settle(seerrDiscoverTv({ network: String(id), ...(language ? { language } : {}) })) ?? []), "series");
    if (items.length >= 4) rows.push({ id: `network-${id}`, title: `More from ${network.name}`, items });
  }

  // 3. More of the kind of show you watch, from specific TMDB keywords such as "quiz show".
  const keywords = new Map<number, { name: string; score: number; languages: Map<string, number> }>();
  for (const { watched, data } of profiles) {
    const genreNames = new Set(data.genres.map((genre) => genre.name.toLowerCase()));
    for (const keyword of data.keywords) {
      // Only kinds of show (e.g. "quiz show"), not moods ("amused"), places or plot details.
      if (genreNames.has(keyword.name.toLowerCase()) || !showFormats.has(keyword.name.toLowerCase())) continue;
      const current = keywords.get(keyword.id) ?? { name: keyword.name, score: 0, languages: new Map<string, number>() };
      current.score += 1 + Math.min(watched, 50) / 50;
      if (data.originalLanguage) current.languages.set(data.originalLanguage, (current.languages.get(data.originalLanguage) ?? 0) + 1);
      keywords.set(keyword.id, current);
    }
  }
  for (const [id, keyword] of [...keywords].filter(([, value]) => value.score >= 2).sort((a, b) => b[1].score - a[1].score).slice(0, 3)) {
    const language = [...keyword.languages].sort((a, b) => b[1] - a[1])[0]?.[0];
    const items = fresh(local(await settle(seerrDiscoverTv({ keywords: String(id), ...(language ? { language } : {}) }, 3)) ?? []), "series");
    if (items.length >= 4) rows.push({ id: `keyword-${id}`, title: `More ${pluralKeyword(keyword.name)}`, items });
  }

  // 4. Film collections you have started.
  const collections = new Map<string, string>();
  for (const row of db.prepare(`SELECT collections FROM media_items WHERE kind = 'movie' AND collections IS NOT NULL
      ORDER BY (SELECT MAX(watched_at) FROM watch_events w WHERE w.media_item_id = media_items.id) DESC, id DESC`).all() as Array<{ collections: string }>) {
    for (const collection of JSON.parse(row.collections) as Array<{ name: string; tmdbId: string | null }>) {
      if (collection.tmdbId && !collections.has(collection.tmdbId)) collections.set(collection.tmdbId, collection.name);
    }
  }
  const missing: DiscoveryItem[] = [];
  const collectionIds = [...collections.keys()].slice(0, 12);
  for (let index = 0; index < collectionIds.length && missing.length < 20; index += 3) {
    const batch = await Promise.all(collectionIds.slice(index, index + 3).map(id => settle(seerrCollection(Number(id)))));
    for (const collection of batch) {
    // Skip shorts and TV specials that TMDB lists inside collections: they have far fewer votes than the main films.
    const parts = collection?.parts ?? [];
    const mostVotes = Math.max(0, ...parts.map((part) => part.voteCount ?? 0));
    const released = parts.filter((part) => part.releaseDate && new Date(part.releaseDate).getTime() <= Date.now() + 90 * 86400000
      && !part.video && ((part.voteCount ?? 0) >= 1000 || (part.voteCount ?? 0) >= mostVotes * 0.25));
    missing.push(...fresh(released, "movie", 4));
    if (missing.length >= 20) break;
    }
  }
  if (missing.length >= 2) rows.push({ id: "collections", title: "Complete your film collections", items: missing });

  // 5. New seasons of shows you watch.
  const premieres = db.prepare(`
    SELECT m.id, MIN(e.air_date) AS air_date FROM episodes e JOIN media_items m ON m.id = e.media_item_id
    WHERE m.kind = 'series' AND m.tracking_status = 'following' AND m.tmdb_id IS NOT NULL
      AND e.episode_number = 1 AND e.season_number > 1 AND e.air_date >= date('now') AND e.air_date <= date('now', '+120 days')
    GROUP BY m.id ORDER BY air_date LIMIT 16
  `).all() as Array<{ id: number; air_date: string }>;
  const coming = premieres.flatMap(({ id, air_date }): DiscoveryItem[] => {
    const item = getMedia(id);
    return item?.tmdbId ? [{
      id: item.tmdbId, kind: "series", title: item.title, overview: item.overview ?? "", date: air_date,
      imageUrl: item.imageUrl, backdropUrl: null, rating: item.communityRating, availability: item.inLibrary ? "in_library" : null,
    }] : [];
  });
  if (coming.length) rows.push({ id: "new-seasons", title: "New seasons coming", items: coming });

  cache = { at: Date.now(), rows };
  return filterRows(rows);
}

function filterRows(rows: DiscoveryRow[]): DiscoveryRow[] {
  const hidden = hiddenKeys();
  return rows.map((row) => ({ ...row, items: row.items.filter((item) => !hidden.has(`${item.kind}:${item.id}`)) })).filter((row) => row.items.length);
}

export function withoutHidden<T extends { kind: string; id: number }>(items: T[]): T[] {
  const hidden = hiddenKeys();
  return items.filter((item) => !hidden.has(`${item.kind}:${item.id}`));
}

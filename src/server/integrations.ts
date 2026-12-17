import fs from "node:fs";
import { parseEnv } from "node:util";
import { db } from "./db";
import { fetchJson, fetchWithTimeout, HttpError } from "./http";
import { cleanTitle } from "../shared/media";
import { reconcileNetflix } from "./netflix";
import { getSetting, hasSetting, setSetting } from "./settings";

export type Service = "seerr" | "sonarr" | "radarr" | "sportarr" | "omdb";
export const services: Service[] = ["seerr", "sonarr", "radarr", "sportarr", "omdb"];
/** Services that only need a key; their address is fixed. */
export const keyOnlyServices: Service[] = ["omdb"];
export function integration(service: Service) {
  const filename = process.env.INTEGRATIONS_FILE || ".env.integrations";
  const file = fs.existsSync(filename) ? parseEnv(fs.readFileSync(filename, "utf8")) : {};
  const prefix = service.toUpperCase();
  // Once saved in Settings, the database owns this complete connection. This
  // avoids mixing a newly entered URL with credentials from an old environment.
  if (hasSetting(`${service}_url`)) return {
    url: keyOnlyServices.includes(service) ? "" : getSetting(`${service}_url`), key: getSetting(`${service}_api_key`),
  };
  return {
    url: keyOnlyServices.includes(service) ? "" : (process.env[`${prefix}_URL`] || file[`${prefix}_URL`] || "").replace(/\/+$/, ""),
    key: process.env[`${prefix}_API_KEY`] || file[`${prefix}_API_KEY`] || "",
  };
}
export function publicIntegrations() {
  return services.map(service => {
    const value = integration(service);
    return {service, url: value.url, apiKeySet: Boolean(value.key), source: hasSetting(`${service}_url`) ? "settings" : value.key || value.url ? "environment" : "none"};
  });
}
export function saveIntegration(service: Service, input: {url: string; apiKey?: string; clearApiKey?: boolean}) {
  const current = integration(service);
  db.transaction(() => {
    setSetting(`${service}_url`, input.url.replace(/\/+$/, ""));
    setSetting(`${service}_api_key`, input.clearApiKey ? "" : input.apiKey || current.key);
  })();
}
export async function serviceJson<T>(service: Service, path: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
  const { url, key } = integration(service);
  if (!url || !key) throw new HttpError(`Configure ${service} API key first`, 400);
  return fetchJson<T>(`${url}${path}`, { ...init, headers: { "X-Api-Key": key, "Content-Type": "application/json", ...init.headers } }, timeoutMs);
}
/** For calls whose response has no body (e.g. DELETE returning 204). */
export async function serviceSend(service: Service, path: string, init: RequestInit): Promise<void> {
  const { url, key } = integration(service);
  if (!url || !key) throw new HttpError(`Configure ${service} API key first`, 400);
  const response = await fetchWithTimeout(`${url}${path}`, { ...init, headers: { "X-Api-Key": key, "Content-Type": "application/json", ...init.headers } });
  if (!response.ok) throw new HttpError(`Remote service returned ${response.status}`, response.status);
}
const testPaths: Record<Service, string> = {
  seerr: "/api/v1/auth/me", sonarr: "/api/v3/system/status", radarr: "/api/v3/system/status", sportarr: "/api/system/status", omdb: "",
};
export async function testIntegrations() {
  return Promise.all(services.map(async (service) => {
    if (!integration(service).key) return { service, ok: false, message: "API key needed" };
    try {
      if (service === "omdb") {
        const result = await fetchJson<{ Response: string; Error?: string }>(`https://www.omdbapi.com/?i=tt0111161&apikey=${encodeURIComponent(integration("omdb").key)}`);
        return result.Response === "True" ? { service, ok: true, message: "Connected" } : { service, ok: false, message: result.Error || "Key rejected" };
      }
      await serviceJson(service, testPaths[service]);
      return { service, ok: true, message: "Connected" };
    } catch { return { service, ok: false, message: "Connection failed; check URL and API key" }; }
  }));
}
export async function syncArrStatus() {
  const result: string[] = [];
  for (const service of ["sonarr", "radarr"] as const) {
    if (!integration(service).key) continue;
    try {
      const items = await serviceJson<ArrItem[]>(service, `/api/v3/${service === "sonarr" ? "series" : "movie"}`, {}, 60_000);
      const matched = cacheArrItems(service, items);
      result.push(`${service}: ${items.length} checked, ${matched} library titles matched`);
      if (service === "sonarr") {
        const pending = db.prepare(`SELECT DISTINCT m.id, s.external_id FROM media_items m
          JOIN netflix_history n ON n.media_item_id = m.id AND n.episode_id IS NULL
          JOIN service_media s ON s.service = 'sonarr' AND s.tvdb_id = m.tvdb_id`).all() as Array<{id: number; external_id: number}>;
        let enriched = 0;
        for (const item of pending) {
          try {
            const episodes = await serviceJson<ArrEpisode[]>("sonarr", `/api/v3/episode?seriesId=${item.external_id}`);
            importArrEpisodes(item.id, episodes); enriched++;
          } catch { /* Keep prior history and retry next refresh. */ }
        }
        reconcileNetflix();
        result.push(`Episode metadata refreshed for ${enriched} Netflix titles`);
      }
    } catch { result.push(`${service}: refresh failed; previous metadata retained`); }
  }
  return result;
}

export interface ArrItem {
  id: number; title: string; year?: number; status: string; tmdbId?: number; tvdbId?: number;
  monitored?: boolean; hasFile?: boolean; statistics?: {episodeFileCount?: number; totalEpisodeCount?: number};
  originalLanguage?: {name?: string}; network?: string; genres?: string[];
  collection?: {title?: string; tmdbId?: number};
  inCinemas?: string; digitalRelease?: string; physicalRelease?: string; nextAiring?: string;
}
const normalize = (title: string) => cleanTitle(title).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const language = (item: ArrItem) => item.originalLanguage?.name && item.originalLanguage.name !== "Unknown" ? item.originalLanguage.name : null;
export function cacheArrItems(service: "sonarr" | "radarr", items: ArrItem[]) {
  const kind = service === "sonarr" ? "series" : "movie";
  let matched = 0;
  const cache = db.prepare(`INSERT INTO service_media (service, external_id, kind, tmdb_id, tvdb_id, title, year, status, file_count, episode_count, monitored,
    original_language, network, collection_title, collection_tmdb_id, in_cinemas, digital_release, physical_release, next_airing)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE media_items SET
      series_status = CASE WHEN kind = 'movie' THEN series_status ELSE ? END,
      tmdb_id = COALESCE(tmdb_id, ?), tvdb_id = COALESCE(tvdb_id, ?), year = COALESCE(year, ?),
      original_language = COALESCE(?, original_language),
      network = COALESCE(network, ?),
      genres = COALESCE(genres, ?),
      collections = COALESCE(collections, ?),
      release_cinema = COALESCE(?, release_cinema), release_digital = COALESCE(?, release_digital), release_physical = COALESCE(?, release_physical)
    WHERE id = ?`);
  db.transaction(() => {
    db.prepare("DELETE FROM service_media WHERE service = ?").run(service);
    for (const item of items) {
      cache.run(service, item.id, kind, item.tmdbId ? String(item.tmdbId) : null, item.tvdbId ? String(item.tvdbId) : null,
        item.title, item.year || null, item.status, kind === "series" ? item.statistics?.episodeFileCount || 0 : item.hasFile ? 1 : 0,
        item.statistics?.totalEpisodeCount ?? null, item.monitored ? 1 : 0, language(item), item.network || null,
        item.collection?.title || null, item.collection?.tmdbId ? String(item.collection.tmdbId) : null,
        item.inCinemas || null, item.digitalRelease || null, item.physicalRelease || null, item.nextAiring || null);
    }
    const local = db.prepare("SELECT id, title, year, tmdb_id, tvdb_id FROM media_items WHERE kind = ?").all(kind) as Array<{id: number; title: string; year: number | null; tmdb_id: string | null; tvdb_id: string | null}>;
    for (const entry of local) {
      const candidates = items.filter(item =>
        (entry.tvdb_id && String(item.tvdbId) === entry.tvdb_id) || (entry.tmdb_id && String(item.tmdbId) === entry.tmdb_id) ||
        (!entry.tvdb_id && !entry.tmdb_id && normalize(item.title) === normalize(entry.title) && (!entry.year || entry.year === item.year)));
      if (candidates.length !== 1) continue;
      const item = candidates[0];
      update.run(item.status, item.tmdbId ? String(item.tmdbId) : null, item.tvdbId ? String(item.tvdbId) : null, item.year || null,
        language(item), item.network || null, item.genres?.length ? JSON.stringify(item.genres) : null,
        item.collection?.title ? JSON.stringify([{name: item.collection.title, tmdbId: item.collection.tmdbId ? String(item.collection.tmdbId) : null}]) : null,
        item.inCinemas || null, item.digitalRelease || null, item.physicalRelease || null, entry.id);
      matched++;
    }
  })();
  return matched;
}

export interface ArrEpisode { title: string; seasonNumber: number; episodeNumber: number; airDate?: string; airDateUtc?: string; overview?: string; }
export function importArrEpisodes(mediaId: number, episodes: ArrEpisode[]) {
  const upsert = db.prepare(`INSERT INTO episodes (media_item_id, title, season_number, episode_number, air_date, air_timestamp, overview)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(media_item_id, season_number, episode_number) DO UPDATE SET
    title = excluded.title, air_date = COALESCE(episodes.air_date, excluded.air_date),
    air_timestamp = COALESCE(episodes.air_timestamp, excluded.air_timestamp), overview = COALESCE(episodes.overview, excluded.overview)`);
  db.transaction(() => { for (const episode of episodes) upsert.run(mediaId, episode.title, episode.seasonNumber, episode.episodeNumber, episode.airDate || null, episode.airDateUtc || null, episode.overview || null); })();
}

export interface CachedAvailability {
  service: string; externalId: number; status: string; fileCount: number; episodeCount: number | null; monitored: number;
  inCinemas: string | null; digitalRelease: string | null; physicalRelease: string | null; nextAiring: string | null; updatedAt: string;
}
export function cachedAvailability(kind: "series" | "movie", tmdbId: number | null, tvdbId: string | null = null) {
  return db.prepare(`SELECT service, external_id AS externalId, status, file_count AS fileCount,
    episode_count AS episodeCount, monitored, in_cinemas AS inCinemas, digital_release AS digitalRelease,
    physical_release AS physicalRelease, next_airing AS nextAiring, updated_at AS updatedAt FROM service_media
    WHERE kind = ? AND ((tmdb_id IS NOT NULL AND tmdb_id = ?) OR (tvdb_id IS NOT NULL AND tvdb_id = ?)) LIMIT 1`)
    .get(kind, tmdbId ? String(tmdbId) : null, tvdbId) as CachedAvailability | undefined;
}

/** Stop Radarr looking for a film. Files already downloaded are kept. */
export async function unmonitorMovie(radarrId: number) {
  const movie = await serviceJson<Record<string, unknown>>("radarr", `/api/v3/movie/${radarrId}`);
  if (movie.monitored === false) return;
  await serviceJson("radarr", `/api/v3/movie/${radarrId}`, { method: "PUT", body: JSON.stringify({ ...movie, monitored: false }) });
}

/** Stop Sonarr looking for some seasons of a show. Files already downloaded are kept. */
export async function unmonitorSeasons(sonarrId: number, seasons: number[]) {
  const series = await serviceJson<{ seasons?: Array<{ seasonNumber: number; monitored: boolean }> } & Record<string, unknown>>("sonarr", `/api/v3/series/${sonarrId}`);
  const targets = new Set(seasons);
  const updated = (series.seasons ?? []).map((season) => targets.has(season.seasonNumber) ? { ...season, monitored: false } : season);
  if (updated.every((season, index) => season.monitored === series.seasons?.[index]?.monitored)) return;
  await serviceJson("sonarr", `/api/v3/series/${sonarrId}`, { method: "PUT", body: JSON.stringify({ ...series, seasons: updated }) });
}

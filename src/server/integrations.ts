import fs from "node:fs";
import { parseEnv } from "node:util";
import { db } from "./db";
import { fetchJson, HttpError } from "./http";
import { cleanTitle } from "../shared/media";
import { reconcileNetflix } from "./netflix";
import { getSetting, hasSetting, setSetting } from "./settings";

export type Service = "seerr" | "sonarr" | "radarr";
export const services: Service[] = ["seerr", "sonarr", "radarr"];
export function integration(service: Service) {
  const filename = process.env.INTEGRATIONS_FILE || ".env.integrations";
  const file = fs.existsSync(filename) ? parseEnv(fs.readFileSync(filename, "utf8")) : {};
  const prefix = service.toUpperCase();
  // Once saved in Settings, the database owns this complete connection. This
  // avoids mixing a newly entered URL with credentials from an old environment.
  if (hasSetting(`${service}_url`)) return {
    url: getSetting(`${service}_url`), key: getSetting(`${service}_api_key`),
  };
  return {
    url: (process.env[`${prefix}_URL`] || file[`${prefix}_URL`] || "").replace(/\/+$/, ""),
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
export async function serviceJson<T>(service: Service, path: string, init: RequestInit = {}): Promise<T> {
  const { url, key } = integration(service);
  if (!url || !key) throw new HttpError(`Configure ${service} API key first`, 400);
  return fetchJson<T>(`${url}${path}`, { ...init, headers: { "X-Api-Key": key, "Content-Type": "application/json", ...init.headers } });
}
export async function testIntegrations() {
  return Promise.all((["seerr", "sonarr", "radarr"] as const).map(async (service) => {
    if (!integration(service).key) return { service, ok: false, message: "API key needed" };
    try {
      await serviceJson(service, service === "seerr" ? "/api/v1/auth/me" : "/api/v3/system/status");
      return { service, ok: true, message: "Connected" };
    } catch { return { service, ok: false, message: "Connection failed; check URL and API key" }; }
  }));
}
export async function syncArrStatus() {
  const result: string[] = [];
  for (const service of ["sonarr", "radarr"] as const) {
    if (!integration(service).key) continue;
    try {
      const items = await serviceJson<ArrItem[]>(service, `/api/v3/${service === "sonarr" ? "series" : "movie"}`);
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
}
const normalize = (title: string) => cleanTitle(title).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export function cacheArrItems(service: "sonarr" | "radarr", items: ArrItem[]) {
  const kind = service === "sonarr" ? "series" : "movie";
  let matched = 0;
  const cache = db.prepare(`INSERT INTO service_media (service, external_id, kind, tmdb_id, tvdb_id, title, year, status, file_count, episode_count, monitored)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    db.prepare("DELETE FROM service_media WHERE service = ?").run(service);
    for (const item of items) {
      cache.run(service, item.id, kind, item.tmdbId ? String(item.tmdbId) : null, item.tvdbId ? String(item.tvdbId) : null,
        item.title, item.year || null, item.status, kind === "series" ? item.statistics?.episodeFileCount || 0 : item.hasFile ? 1 : 0,
        item.statistics?.totalEpisodeCount ?? null, item.monitored ? 1 : 0);
    }
    const local = db.prepare("SELECT id, title, year, tmdb_id, tvdb_id FROM media_items WHERE kind = ?").all(kind) as Array<{id: number; title: string; year: number | null; tmdb_id: string | null; tvdb_id: string | null}>;
    for (const entry of local) {
      const candidates = items.filter(item =>
        (entry.tvdb_id && String(item.tvdbId) === entry.tvdb_id) || (entry.tmdb_id && String(item.tmdbId) === entry.tmdb_id) ||
        (!entry.tvdb_id && !entry.tmdb_id && normalize(item.title) === normalize(entry.title) && (!entry.year || entry.year === item.year)));
      if (candidates.length !== 1) continue;
      const item = candidates[0];
      db.prepare("UPDATE media_items SET series_status = ?, tmdb_id = COALESCE(tmdb_id, ?), tvdb_id = COALESCE(tvdb_id, ?), year = COALESCE(year, ?) WHERE id = ?")
        .run(item.status, item.tmdbId ? String(item.tmdbId) : null, item.tvdbId ? String(item.tvdbId) : null, item.year || null, entry.id);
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

export function cachedAvailability(kind: "series" | "movie", tmdbId: number | null, tvdbId: string | null = null) {
  return db.prepare(`SELECT service, external_id AS externalId, status, file_count AS fileCount,
    episode_count AS episodeCount, monitored, updated_at AS updatedAt FROM service_media
    WHERE kind = ? AND ((tmdb_id IS NOT NULL AND tmdb_id = ?) OR (tvdb_id IS NOT NULL AND tvdb_id = ?)) LIMIT 1`)
    .get(kind, tmdbId ? String(tmdbId) : null, tvdbId) as {service: string; externalId: number; status: string; fileCount: number; episodeCount: number | null; monitored: number; updatedAt: string} | undefined;
}

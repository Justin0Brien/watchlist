import fs from "node:fs";
import { parseEnv } from "node:util";
import { db } from "./db";
import { fetchJson, HttpError } from "./http";

type Service = "seerr" | "sonarr" | "radarr";
export function integration(service: Service) {
  const filename = process.env.INTEGRATIONS_FILE || ".env.integrations";
  const file = fs.existsSync(filename) ? parseEnv(fs.readFileSync(filename, "utf8")) : {};
  const prefix = service.toUpperCase();
  return {
    url: (process.env[`${prefix}_URL`] || file[`${prefix}_URL`] || "").replace(/\/+$/, ""),
    key: process.env[`${prefix}_API_KEY`] || file[`${prefix}_API_KEY`] || "",
  };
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
  if (integration("sonarr").key) {
    const series = await serviceJson<Array<{ tvdbId: number; status: string }>>("sonarr", "/api/v3/series");
    const update = db.prepare("UPDATE media_items SET series_status = ? WHERE tvdb_id = ?");
    db.transaction(() => { for (const show of series) update.run(show.status, String(show.tvdbId)); })();
    result.push(`Sonarr: ${series.length} series checked`);
  }
  if (integration("radarr").key) {
    const movies = await serviceJson<Array<{ tmdbId: number; status: string }>>("radarr", "/api/v3/movie");
    const update = db.prepare("UPDATE media_items SET series_status = ? WHERE kind = 'movie' AND tmdb_id = ?");
    db.transaction(() => { for (const movie of movies) update.run(movie.status, String(movie.tmdbId)); })();
    result.push(`Radarr: ${movies.length} films checked`);
  }
  return result;
}

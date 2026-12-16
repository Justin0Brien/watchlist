import { Readable } from "node:stream";
import { Router } from "express";
import { z } from "zod";
import { login, logout, isAuthenticated, requireAuth } from "./auth";
import { fetchDiscovery, searchTmdb } from "./tmdb";
import { testJellyfin, proxyJellyfinImage } from "./jellyfin";
import {
  getDashboard,
  getLastSync,
  getMedia,
  listCalendar,
  listMedia,
  updateEpisodeWatched,
  updateMedia,
} from "./repository";
import { getPrivateSettings, getPublicSettings, setSetting } from "./settings";
import { isSyncing, startSync } from "./sync";
import { titleDetails, recordExternalWatched } from "./details";
import { serviceJson, testIntegrations, syncArrStatus, publicIntegrations, saveIntegration } from "./integrations";
import { importNetflix, listNetflixHistory, netflixSummary } from "./netflix";
import { integration } from "./integrations";
import { seerrDiscovery, seerrTitle, searchSeerr, validateRequest } from "./seerr";

export const api = Router();

api.get("/auth/status", (request, response) => {
  response.json({ authenticated: isAuthenticated(request), enabled: Boolean(process.env.APP_PASSWORD?.trim()) });
});
api.post("/auth/login", login);
api.post("/auth/logout", logout);
api.use(requireAuth);

api.get("/search", async (request, response, next) => {
  try {
    const query = typeof request.query.q === "string" ? request.query.q.trim().slice(0,200) : "";
    if (!query) return response.json([]);
    if (integration("seerr").key) return response.json(await searchSeerr(query));
    const token = getPrivateSettings().tmdbToken;
    if (!token) return response.status(400).json({error: "Connect Seerr or TMDB to search"});
    response.json(await searchTmdb(token, query));
  } catch (error) { next(error); }
});

api.get("/integrations", async (_request, response, next) => {
  try { response.json(await testIntegrations()); } catch (error) { next(error); }
});
api.get("/integrations/settings", (_request, response) => response.json(publicIntegrations()));
api.put("/integrations/settings/:service", (request, response) => {
  const service = z.enum(["seerr", "sonarr", "radarr"]).safeParse(request.params.service);
  const parsed = z.object({
    url: z.string().trim().max(500).refine(value => {
      if (!value) return true;
      try { const url = new URL(value); return ["http:","https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
    }),
    apiKey: z.string().trim().max(1000).optional(), clearApiKey: z.boolean().optional(),
  }).safeParse(request.body);
  if (!service.success || !parsed.success) return response.status(400).json({error: "Enter a valid HTTP(S) server URL without a query string or credentials"});
  saveIntegration(service.data, parsed.data);
  response.json(publicIntegrations());
});
api.post("/integrations/refresh", async (_request, response, next) => {
  try { response.json(await syncArrStatus()); } catch (error) { next(error); }
});
api.get("/history/netflix", (_request, response) => response.json({ ...netflixSummary(), entries: listNetflixHistory() }));
api.post("/history/netflix", (request, response, next) => {
  try {
    const parsed = z.object({csv: z.string().min(1), dateOrder: z.enum(["auto","mdy","dmy"]).optional()}).safeParse(request.body);
    if (!parsed.success) return response.status(400).json({error: "CSV text and a valid date format are required"});
    response.json(importNetflix(parsed.data.csv, parsed.data.dateOrder));
  } catch (error) { response.status(400).json({error: error instanceof Error ? error.message : "Netflix import failed"}); }
});
api.get("/details/:kind/:id", async (request, response, next) => {
  try {
    if (!["series", "movie"].includes(request.params.kind) || !/^\d+$/.test(request.params.id)) return response.status(400).json({error: "Invalid title"});
    response.json(await titleDetails(request.params.kind as "series" | "movie", Number(request.params.id), request.query.library === "1"));
  } catch (error) { next(error); }
});
api.post("/requests", async (request, response, next) => {
  try {
    const parsed = z.object({ mediaType: z.enum(["tv", "movie"]), mediaId: z.number().int().positive(), seasons: z.array(z.number().int().positive()).optional() }).safeParse(request.body);
    if (!parsed.success || (parsed.data.mediaType === "tv" && !parsed.data.seasons?.length)) return response.status(400).json({error: "Choose at least one season"});
    const existing = await seerrTitle(parsed.data.mediaType === "tv" ? "series" : "movie", parsed.data.mediaId);
    const seasons = validateRequest(existing, parsed.data.mediaType, parsed.data.seasons);
    if (parsed.data.mediaType === "tv") parsed.data.seasons = seasons;
    response.json(await serviceJson("seerr", "/api/v1/request", { method: "POST", body: JSON.stringify(parsed.data) }));
  } catch (error) { next(error); }
});
api.post("/details/:kind/:id/watched", async (request, response, next) => {
  try {
    if (!["series", "movie"].includes(request.params.kind) || !/^\d+$/.test(request.params.id)) return response.status(400).json({error: "Invalid title"});
    response.json(await recordExternalWatched(request.params.kind as "series" | "movie", Number(request.params.id)));
  } catch (error) { next(error); }
});

api.get("/bootstrap", (_request, response) => {
  response.json({ settings: getPublicSettings(), dashboard: getDashboard() });
});

api.get("/dashboard", (_request, response) => response.json(getDashboard()));

api.get("/library", (request, response) => {
  const kind = request.query.kind === "series" || request.query.kind === "movie" ? request.query.kind : undefined;
  const status = ["following", "paused", "archived"].includes(String(request.query.status))
    ? request.query.status as "following" | "paused" | "archived"
    : undefined;
  response.json(listMedia({ kind, status, query: typeof request.query.q === "string" ? request.query.q : undefined }));
});

api.get("/library/:id", (request, response) => {
  const item = getMedia(Number(request.params.id));
  if (!item) return response.status(404).json({ error: "Library item not found" });
  response.json(item);
});

const mediaUpdateSchema = z.object({
  trackingStatus: z.enum(["following", "paused", "archived"]).optional(),
  watched: z.boolean().optional(),
});
api.patch("/library/:id", (request, response) => {
  const parsed = mediaUpdateSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid library update" });
  const item = updateMedia(Number(request.params.id), parsed.data);
  if (!item) return response.status(404).json({ error: "Library item not found" });
  response.json(item);
});

api.patch("/episodes/:id", (request, response) => {
  const parsed = z.object({ watched: z.boolean() }).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid episode update" });
  const episode = updateEpisodeWatched(Number(request.params.id), parsed.data.watched);
  if (!episode) return response.status(404).json({ error: "Episode not found" });
  response.json(episode);
});

api.get("/calendar", (request, response) => {
  const now = new Date();
  const from = typeof request.query.from === "string" ? request.query.from : now.toISOString().slice(0, 10);
  const defaultTo = new Date(now.getTime() + 60 * 86400000).toISOString().slice(0, 10);
  const to = typeof request.query.to === "string" ? request.query.to : defaultTo;
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(from) || !date.test(to)) return response.status(400).json({ error: "Dates must use YYYY-MM-DD" });
  response.json(listCalendar(from, to));
});

api.get("/settings", (_request, response) => response.json(getPublicSettings()));

const settingsSchema = z.object({
  jellyfinUrl: z.string().trim().max(500),
  jellyfinUserId: z.string().trim().max(100),
  jellyfinApiKey: z.string().trim().max(500).optional(),
  tmdbToken: z.string().trim().max(1000).optional(),
  clearTmdbToken: z.boolean().optional(),
  timezone: z.string().trim().min(1).max(100),
  country: z.string().trim().length(2).transform((value) => value.toUpperCase()),
  syncIntervalHours: z.number().int().min(1).max(168),
});
api.put("/settings", (request, response) => {
  const parsed = settingsSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid settings", details: parsed.error.flatten() });
  const value = parsed.data;
  setSetting("jellyfin_url", value.jellyfinUrl.replace(/\/+$/, ""));
  setSetting("jellyfin_user_id", value.jellyfinUserId);
  if (value.jellyfinApiKey) setSetting("jellyfin_api_key", value.jellyfinApiKey);
  if (value.tmdbToken) setSetting("tmdb_token", value.tmdbToken);
  if (value.clearTmdbToken) setSetting("tmdb_token", "");
  setSetting("timezone", value.timezone);
  setSetting("country", value.country);
  setSetting("sync_interval_hours", String(value.syncIntervalHours));
  response.json(getPublicSettings());
});

api.post("/settings/test-jellyfin", async (request, response, next) => {
  try {
    const parsed = z.object({
      url: z.string().trim().min(1),
      apiKey: z.string().trim().optional(),
      userId: z.string().trim().optional(),
    }).safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: "Enter a Jellyfin URL and API key" });
    const current = getPrivateSettings();
    const apiKey = parsed.data.apiKey || current.jellyfinApiKey;
    if (!apiKey) return response.status(400).json({ error: "Enter a Jellyfin API key" });
    response.json({ ok: true, ...(await testJellyfin({ url: parsed.data.url, apiKey, userId: parsed.data.userId })) });
  } catch (error) {
    next(error);
  }
});

api.post("/sync", (_request, response) => {
  const sync = startSync();
  sync.promise.catch(console.error);
  response.status(sync.started ? 202 : 200).json({ started: sync.started, syncing: true });
});
api.get("/sync/status", (_request, response) => response.json({ syncing: isSyncing(), lastSync: getLastSync() }));

api.get("/discover", async (_request, response, next) => {
  try {
    const settings = getPrivateSettings();
    if (integration("seerr").key) {
      try { return response.json(await seerrDiscovery()); }
      catch (error) { if (!settings.tmdbToken) throw error; }
    }
    if (!settings.tmdbToken) {
      return response.json({
        providerReady: false,
        trendingShows: [], upcomingShows: [], trendingMovies: [], upcomingMovies: [],
      });
    }
    response.json(await fetchDiscovery(settings.tmdbToken, settings.country));
  } catch (error) {
    next(error);
  }
});

api.get("/images/jellyfin/:itemId/:type", async (request, response, next) => {
  try {
    const settings = getPrivateSettings();
    if (!settings.configured) return response.status(404).end();
    const type = request.params.type === "backdrop" ? "Backdrop" : "Primary";
    const upstream = await proxyJellyfinImage(
      { url: settings.jellyfinUrl, apiKey: settings.jellyfinApiKey },
      request.params.itemId,
      type,
    );
    if (!upstream.ok || !upstream.body) return response.status(upstream.status).end();
    response.setHeader("Content-Type", upstream.headers.get("content-type") ?? "image/jpeg");
    response.setHeader("Cache-Control", "private, max-age=86400");
    Readable.fromWeb(upstream.body as never).pipe(response);
  } catch (error) {
    next(error);
  }
});

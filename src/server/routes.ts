import { titleCredits, episodeDetails, personDetails } from "./people";
import { discoveryFilters, discoverySources } from "../shared/discovery";
import { Readable } from "node:stream";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { login, logout, isAuthenticated, requireAuth } from "./auth";
import { browseTmdb, fetchDiscovery, searchTmdb } from "./tmdb";
import { testJellyfin, proxyJellyfinImage } from "./jellyfin";
import { getDashboard, getLastSync, getMedia, listCalendar, listMedia, updateMedia } from "./repository";
import { getPrivateSettings, getPublicSettings, setSetting } from "./settings";
import { isSyncing, startSync } from "./sync";
import { collectionDetails, recordExternalWatched, setDiscoverHidden, titleDetails, trackExternal } from "./details";
import { integration, publicIntegrations, saveIntegration, services, syncArrStatus, testIntegrations } from "./integrations";
import { importNetflix, listNetflixHistory, netflixSummary } from "./netflix";
import { browseSeerr, refreshRequestCache, searchSeerr, seerrDiscovery } from "./seerr";
import { restoreHistory, setEpisodesWatched, setFilmWatched } from "./history";
import {
  autoRequestCandidates, autoRequestLog, autoRequestsEnabled, cancelRequest, requestTitle, retryRequest, runAutoRequests, setAutoRequestsEnabled,
} from "./requests";
import { syncSportarr } from "./sport";
import { clearDiscoveryCache, personalDiscovery, withoutHidden } from "./discover";
import { db } from "./db";
import { HttpError } from "./http";
import { sectionKinds, type Section } from "../shared/types";

export const api = Router();

/** Wrap async handlers so errors reach the error middleware. */
const handle = (handler: (request: Request, response: Response) => unknown) =>
  async (request: Request, response: Response, next: NextFunction) => {
    try { await handler(request, response); } catch (error) { next(error); }
  };
function parse<T>(schema: z.ZodType<T>, value: unknown, message = "Invalid request"): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(message, 400);
  return result.data;
}
const titleKind = z.enum(["series", "movie"]);
const positiveId = z.coerce.number().int().positive();

api.get("/auth/status", (request, response) => {
  response.json({ authenticated: isAuthenticated(request), enabled: Boolean(process.env.APP_PASSWORD?.trim()) });
});
api.post("/auth/login", login);
api.post("/auth/logout", logout);
api.use(requireAuth);

api.get("/search", handle(async (request, response) => {
  const query = typeof request.query.q === "string" ? request.query.q.trim().slice(0, 200) : "";
  if (!query) return response.json([]);
  if (integration("seerr").key) return response.json(withoutHidden(await searchSeerr(query)));
  const token = getPrivateSettings().tmdbToken;
  if (!token) return response.status(400).json({ error: "Connect Seerr or TMDB to search" });
  response.json(await searchTmdb(token, query));
}));

api.get("/integrations", handle(async (_request, response) => { response.json(await testIntegrations()); }));
api.get("/integrations/settings", (_request, response) => response.json(publicIntegrations()));
api.put("/integrations/settings/:service", (request, response) => {
  const service = z.enum(services as [string, ...string[]]).safeParse(request.params.service);
  const parsed = z.object({
    url: z.string().trim().max(500).refine(value => {
      if (!value) return true;
      try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
    }),
    apiKey: z.string().trim().max(1000).optional(), clearApiKey: z.boolean().optional(),
  }).safeParse(request.body);
  if (!service.success || !parsed.success) return response.status(400).json({ error: "Enter a valid HTTP(S) server URL without a query string or credentials" });
  saveIntegration(service.data as (typeof services)[number], parsed.data);
  response.json(publicIntegrations());
});
api.post("/integrations/refresh", handle(async (_request, response) => {
  const results = await syncArrStatus();
  try { const message = await syncSportarr(); if (message) results.push(message); } catch { results.push("Sportarr: refresh failed"); }
  if (integration("seerr").key) {
    try { results.push(`${await refreshRequestCache()} request statuses refreshed`); } catch { results.push("Request statuses: refresh failed"); }
  }
  response.json(results);
}));

api.get("/history/netflix", (_request, response) => response.json({ ...netflixSummary(), entries: listNetflixHistory() }));
api.post("/history/netflix", (request, response) => {
  try {
    const parsed = z.object({ csv: z.string().min(1), dateOrder: z.enum(["auto", "mdy", "dmy"]).optional() }).safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: "CSV text and a valid date format are required" });
    response.json(importNetflix(parsed.data.csv, parsed.data.dateOrder));
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : "Netflix import failed" }); }
});

api.get("/credits/:kind/:id", handle(async (request, response) => {
  response.json(await titleCredits(parse(titleKind, request.params.kind), parse(positiveId, request.params.id), request.query.all === "1"));
}));
api.get("/episodes/:id/details", handle(async (request, response) => {
  response.json(await episodeDetails(parse(positiveId, request.params.id)));
}));
api.get("/people/:id", handle(async (request, response) => {
  response.json(await personDetails(parse(positiveId, request.params.id)));
}));

// Title details: library ids with ?library=1, otherwise TMDB ids.
api.get("/details/:kind/:id", handle(async (request, response) => {
  const kind = parse(z.enum(["series", "movie", "sport"]), request.params.kind, "Invalid title");
  const id = parse(positiveId, request.params.id, "Invalid title");
  response.json(await titleDetails(kind, id, request.query.library === "1"));
}));
api.post("/details/:kind/:id/watched", handle(async (request, response) => {
  const kind = parse(titleKind, request.params.kind, "Invalid title");
  const id = parse(positiveId, request.params.id, "Invalid title");
  const { when } = parse(z.object({ when: z.enum(["today", "earlier"]).optional() }), request.body ?? {});
  response.json(await recordExternalWatched(kind, id, when));
}));
api.post("/titles/:kind/:id/track", handle(async (request, response) => {
  const kind = parse(titleKind, request.params.kind, "Invalid title");
  const id = parse(positiveId, request.params.id, "Invalid title");
  const changes = parse(z.object({ wantToWatch: z.boolean().optional(), trackingStatus: z.enum(["following", "archived"]).optional() }), request.body);
  response.json(await trackExternal(kind, id, changes));
}));
api.post("/titles/:kind/:id/hide", handle(async (request, response) => {
  const kind = parse(titleKind, request.params.kind, "Invalid title");
  const id = parse(positiveId, request.params.id, "Invalid title");
  const { hidden } = parse(z.object({ hidden: z.boolean() }), request.body);
  setDiscoverHidden(kind, id, hidden);
  response.json({ hidden });
}));

api.get("/collections/:id", handle(async (request, response) => {
  response.json(await collectionDetails(parse(positiveId, request.params.id, "Invalid collection")));
}));

// Requests (currently handled by Seerr).
const requestBody = z.object({ kind: titleKind, tmdbId: z.number().int().positive(), seasons: z.array(z.number().int().positive()).max(100).optional() });
api.post("/requests", handle(async (request, response) => {
  const body = parse(requestBody, request.body);
  if (body.kind === "series" && !body.seasons?.length) throw new HttpError("Choose at least one season", 400);
  const state = await requestTitle(body.kind, body.tmdbId, body.seasons);
  clearDiscoveryCache();
  response.json({ state });
}));
api.post("/requests/cancel", handle(async (request, response) => {
  const body = parse(requestBody, request.body);
  response.json(await cancelRequest(body.kind, body.tmdbId));
}));
api.post("/requests/retry", handle(async (request, response) => {
  const body = parse(requestBody, request.body);
  response.json({ state: await retryRequest(body.kind, body.tmdbId) });
}));

api.get("/auto-requests", (_request, response) => response.json({ enabled: autoRequestsEnabled(), log: autoRequestLog() }));
api.get("/auto-requests/preview", handle(async (_request, response) => { response.json(await autoRequestCandidates()); }));
api.post("/auto-requests", handle(async (request, response) => {
  const { enabled } = parse(z.object({ enabled: z.boolean() }), request.body);
  setAutoRequestsEnabled(enabled);
  const message = enabled ? await runAutoRequests() : "";
  response.json({ enabled, message, log: autoRequestLog() });
}));

api.get("/bootstrap", (_request, response) => {
  response.json({ settings: getPublicSettings(), dashboard: getDashboard() });
});
api.get("/dashboard", (_request, response) => response.json(getDashboard()));

api.get("/library", (request, response) => {
  const section = typeof request.query.section === "string" && request.query.section in sectionKinds ? request.query.section as Section : undefined;
  response.json(listMedia({ kind: section ? sectionKinds[section] : undefined, query: typeof request.query.q === "string" ? request.query.q : undefined }));
});
api.get("/library/:id", (request, response) => {
  const item = getMedia(Number(request.params.id));
  if (!item) return response.status(404).json({ error: "Library item not found" });
  response.json(item);
});
api.patch("/library/:id", handle((request, response) => {
  const changes = parse(z.object({
    trackingStatus: z.enum(["following", "archived"]).optional(),
    wantToWatch: z.boolean().optional(),
    autoRequest: z.boolean().optional(),
  }), request.body, "Invalid library update");
  const item = updateMedia(Number(request.params.id), changes);
  if (!item) return response.status(404).json({ error: "Library item not found" });
  response.json(item);
}));

const scope = z.discriminatedUnion("type", [
  z.object({ type: z.literal("aired") }),
  z.object({ type: z.literal("season"), season: z.number().int().min(0) }),
  z.object({ type: z.literal("round"), season: z.number().int().min(0), round: z.string().min(1).max(200) }),
]);
api.post("/library/:id/watched", handle((request, response) => {
  const id = parse(positiveId, request.params.id, "Invalid title");
  const body = parse(z.object({ watched: z.boolean(), scope: scope.optional(), when: z.enum(["today", "earlier"]).optional() }), request.body);
  const item = getMedia(id);
  if (!item) throw new HttpError("Library item not found", 404);
  const change = item.kind === "movie"
    ? setFilmWatched(id, body.watched, body.when)
    : setEpisodesWatched(id, body.scope ?? { type: "aired" }, body.watched);
  response.json({ ...change, item: getMedia(id) });
}));
api.patch("/episodes/:id", handle((request, response) => {
  const { watched } = parse(z.object({ watched: z.boolean() }), request.body, "Invalid episode update");
  const row = db.prepare("SELECT media_item_id FROM episodes WHERE id = ?").get(Number(request.params.id)) as { media_item_id: number } | undefined;
  if (!row) return response.status(404).json({ error: "Episode not found" });
  const change = setEpisodesWatched(row.media_item_id, { type: "ids", ids: [Number(request.params.id)] }, watched);
  response.json({ ...change, item: getMedia(row.media_item_id) });
}));
const episodeState = z.object({
  id: z.number().int().positive(), watched: z.boolean(), watchedAt: z.string().max(40).nullable(),
  watchedSource: z.enum(["jellyfin", "netflix", "manual", "bulk"]).nullable(), unwatchedAt: z.string().max(40).nullable(),
});
api.post("/history/restore", handle((request, response) => {
  const previous = parse(z.object({
    episodes: z.array(episodeState).max(5000),
    film: z.object({ id: z.number().int().positive(), watched: z.boolean(), watchedAt: z.string().max(40).nullable(), unwatchedAt: z.string().max(40).nullable(), wantToWatch: z.boolean().optional() }).nullable(),
  }), request.body, "Invalid undo request");
  restoreHistory(previous);
  response.json({ ok: true });
}));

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

api.post("/settings/test-jellyfin", handle(async (request, response) => {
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
}));

api.post("/sync", (_request, response) => {
  const sync = startSync();
  sync.promise.catch(console.error);
  response.status(sync.started ? 202 : 200).json({ started: sync.started, syncing: true });
});
api.get("/sync/status", (_request, response) => response.json({ syncing: isSyncing(), lastSync: getLastSync() }));

api.get("/discover", handle(async (_request, response) => {
  const settings = getPrivateSettings();
  if (integration("seerr").key) {
    try {
      const data = await seerrDiscovery();
      return response.json({
        ...data,
        trendingShows: withoutHidden(data.trendingShows), upcomingShows: withoutHidden(data.upcomingShows),
        trendingMovies: withoutHidden(data.trendingMovies), upcomingMovies: withoutHidden(data.upcomingMovies),
      });
    } catch (error) { if (!settings.tmdbToken) throw error; }
  }
  if (!settings.tmdbToken) {
    return response.json({ providerReady: false, trendingShows: [], upcomingShows: [], trendingMovies: [], upcomingMovies: [] });
  }
  response.json(await fetchDiscovery(settings.tmdbToken, settings.country));
}));
api.get("/discover/browse", handle(async (request, response) => {
  const options = parse(z.object({
    kind: titleKind, sort: z.enum(["popular", "latest", "rating"]).default("popular"),
    period: z.enum(["released", "upcoming"]).default("released"),
    source: positiveId.optional(), page: z.coerce.number().int().min(1).max(500).default(1),
  }).refine(value => !value.source || (value.kind === "series" && discoverySources.some(source => source.id === value.source))), request.query);
  const settings = getPrivateSettings();
  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  let result;
  if (integration("seerr").key) {
    try { result = await browseSeerr(options.kind, discoveryFilters(options, today, horizon, true)); }
    catch (error) { if (!settings.tmdbToken) throw error; }
  }
  if (!result && settings.tmdbToken) result = await browseTmdb(settings.tmdbToken, options.kind, discoveryFilters(options, today, horizon));
  if (!result) throw new HttpError("Connect discovery in Settings", 400);
  response.json({ ...result, items: withoutHidden(result.items) });
}));
api.get("/discover/for-you", handle(async (_request, response) => { response.json(await personalDiscovery()); }));

api.get("/images/jellyfin/:itemId/:type", handle(async (request, response) => {
  const settings = getPrivateSettings();
  if (!settings.configured) return response.status(404).end();
  const type = request.params.type === "backdrop" ? "Backdrop" : "Primary";
  const upstream = await proxyJellyfinImage(
    { url: settings.jellyfinUrl, apiKey: settings.jellyfinApiKey },
    String(request.params.itemId),
    type,
  );
  if (!upstream.ok || !upstream.body) return response.status(upstream.status).end();
  response.setHeader("Content-Type", upstream.headers.get("content-type") ?? "image/jpeg");
  response.setHeader("Cache-Control", "private, max-age=86400");
  Readable.fromWeb(upstream.body as never).pipe(response);
}));

import { db } from "./db";
import { HttpError } from "./http";
import { canWatch, hasAired, seriesState } from "../shared/media";
import type { AutoRequestCandidate, EpisodeSummary, LibraryItem, RequestState, SeasonAvailability } from "../shared/types";
import { cachedAvailability, integration, unmonitorMovie, unmonitorSeasons } from "./integrations";
import {
  activeRequest, createSeerrRequest, deleteSeerrMedia, deleteSeerrRequest, isRequestable, retrySeerrRequest,
  seerrTitle, updateRequestCache, validateRequest, type SeerrTitle, type TitleKind,
} from "./seerr";
import { getMedia, listEpisodes } from "./repository";
import { getSetting, setSetting } from "./settings";

const day = (value: string | null | undefined) => value ? new Date(value.length === 10 ? `${value}T12:00:00Z` : value) : null;
const shortDate = (value: Date) => value.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(value.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });

export function seasonList(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const ranges: string[] = [];
  for (let index = 0; index < sorted.length; index += 1) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1;
    ranges.push(end > index ? `${sorted[index]}–${sorted[end]}` : String(sorted[index]));
    index = end;
  }
  return `${sorted.length === 1 ? "Season" : "Seasons"} ${ranges.join(", ")}`;
}

/** Release dates for a film: Radarr's cache first, then TMDB (via Seerr) for your country or the US. */
export function filmReleases(seerr: SeerrTitle | null, tmdbId: number | null, country = "GB") {
  const radarr = tmdbId ? cachedAvailability("movie", tmdbId) : undefined;
  const results = seerr?.releases?.results ?? [];
  const regional = results.find((entry) => entry.iso_3166_1 === country) ?? results.find((entry) => entry.iso_3166_1 === "US");
  const pick = (types: number[]) => regional?.release_dates.filter((release) => types.includes(release.type)).map((release) => release.release_date).sort()[0] ?? null;
  return {
    cinema: radarr?.inCinemas ?? pick([3, 2]),
    digital: radarr?.digitalRelease ?? pick([4]),
    physical: radarr?.physicalRelease ?? pick([5]),
  };
}

function seasonAvailability(seerr: SeerrTitle | null, episodes: EpisodeSummary[]): SeasonAvailability[] {
  const numbers = new Set<number>([
    ...(seerr?.seasons ?? []).map((season) => season.seasonNumber),
    ...episodes.map((episode) => episode.seasonNumber),
  ].filter((number) => number > 0));
  const requested = new Set((seerr?.mediaInfo?.requests ?? []).filter(activeRequest).flatMap((request) => request.seasons?.map((season) => season.seasonNumber) ?? []));
  return [...numbers].sort((a, b) => a - b).map((number) => {
    const tmdb = seerr?.seasons?.find((season) => season.seasonNumber === number);
    const own = episodes.filter((episode) => episode.seasonNumber === number);
    const seerrStatus = seerr?.mediaInfo?.seasons?.find((season) => season.seasonNumber === number)?.status;
    const tmdbAired = tmdb?.airDate ? new Date(tmdb.airDate).getTime() <= Date.now() : false;
    const airedCount = own.length ? own.filter((episode) => canWatch(episode)).length : tmdbAired ? tmdb?.episodeCount ?? 0 : 0;
    const inLibraryCount = own.filter((episode) => episode.inLibrary).length;
    const hasFuture = own.some((episode) => !hasAired(episode)) || (!own.length && !tmdbAired);
    const isRequested = requested.has(number) || seerrStatus === 2 || seerrStatus === 3;
    let status: SeasonAvailability["status"];
    if (airedCount > 0 && inLibraryCount >= airedCount) status = hasFuture ? "airing" : "in_library";
    else if (!own.length && seerrStatus === 5) status = "in_library";
    else if (!own.length && seerrStatus === 4) status = "partial";
    else if (isRequested) status = "requested";
    else if (airedCount === 0) status = "upcoming";
    else if (inLibraryCount > 0 || seerrStatus === 4) status = "partial";
    else status = "missing";
    return {
      number,
      name: tmdb?.name ?? `Season ${number}`,
      episodeCount: Math.max(own.length, tmdb?.episodeCount ?? 0),
      airedCount,
      inLibraryCount,
      status,
      requestable: Boolean(seerr) && !isRequested && isRequestable(seerrStatus) && !["in_library", "airing"].includes(status),
    };
  });
}

/** One plain-language answer to "is this in my library, and can I get it?". */
export function requestState(kind: TitleKind, tmdbId: number | null, seerr: SeerrTitle | null, local: LibraryItem | null, episodes: EpisodeSummary[]): RequestState {
  const manageUrl = seerr && tmdbId && integration("seerr").url ? `${integration("seerr").url}/${kind === "series" ? "tv" : "movie"}/${tmdbId}` : null;
  const requests = seerr?.mediaInfo?.requests ?? [];
  const active = requests.filter(activeRequest);
  const awaitingApproval = active.some((request) => request.status === 1);
  const mediaStatus = seerr?.mediaInfo?.status;
  const base = { manageUrl, canCancel: active.length > 0, seasons: [] as SeasonAvailability[] };

  if (kind === "movie") {
    const radarr = tmdbId ? cachedAvailability("movie", tmdbId) : undefined;
    if (mediaStatus === 5 || mediaStatus === 4 || local?.inLibrary || (radarr?.fileCount ?? 0) > 0) {
      return { ...base, canCancel: false, state: "in_library", label: "In library", detail: null, tone: "good", primary: null };
    }
    if (mediaStatus === 6) return { ...base, state: "blocked", label: "Blocked", detail: "This film can't be requested", tone: "neutral", primary: null };
    if (awaitingApproval) return { ...base, state: "awaiting_approval", label: "Requested", detail: "Waiting for approval", tone: "pending", primary: null };
    if (active.length || mediaStatus === 2 || mediaStatus === 3) {
      const releases = filmReleases(seerr, tmdbId);
      const now = Date.now();
      const cinema = day(releases.cinema);
      const home = [day(releases.digital), day(releases.physical)].filter((value): value is Date => Boolean(value)).sort((a, b) => a.getTime() - b.getTime())[0];
      const canCancel = active.length > 0 || Boolean(radarr?.monitored);
      if (home && home.getTime() <= now) {
        return { ...base, canCancel, state: "downloading", label: "Requested", detail: "Released · it will download when a copy is found", tone: "pending", primary: null };
      }
      const homeText = home ? `expected to stream or buy from ${shortDate(home)}` : "no streaming or disc date announced yet";
      const detail = cinema && cinema.getTime() <= now
        ? `In cinemas since ${shortDate(cinema)} · ${homeText}`
        : cinema ? `In cinemas from ${shortDate(cinema)} · ${homeText}` : "Not released yet · it will download once it is";
      return { ...base, canCancel, state: "waiting_release", label: "Requested", detail, tone: "pending", primary: null };
    }
    const failed = requests.filter((request) => request.status === 4).sort((a, b) => b.id - a.id)[0];
    if (failed) return { ...base, state: "failed", label: "Request failed", detail: "The download service couldn't add it", tone: "warn", primary: { type: "retry", label: "Try again", seasons: [] } };
    return { ...base, state: "not_in_library", label: "Not in library", detail: null, tone: "neutral", primary: seerr ? { type: "request", label: "Request film", seasons: [] } : null };
  }

  const seasons = seasonAvailability(seerr, episodes);
  base.seasons = seasons;
  if (mediaStatus === 6) return { ...base, state: "blocked", label: "Blocked", detail: "This show can't be requested", tone: "neutral", primary: null };
  const requested = seasons.filter((season) => season.status === "requested").map((season) => season.number);
  const missing = seasons.filter((season) => season.requestable && (season.status === "missing" || season.status === "partial"));
  const requestable = seasons.filter((season) => season.requestable);
  const anyInLibrary = Boolean(local?.inLibrary) || seasons.some((season) => season.inLibraryCount > 0 || ["in_library", "airing", "partial"].includes(season.status));
  const requestedText = requested.length ? `${seasonList(requested)} requested${awaitingApproval ? " · waiting for approval" : ""}` : null;

  if (!anyInLibrary) {
    if (requested.length || mediaStatus === 2 || mediaStatus === 3) {
      return { ...base, state: awaitingApproval ? "awaiting_approval" : "requested", label: "Requested", detail: requestedText, tone: "pending", primary: null };
    }
    return {
      ...base, state: "not_in_library", label: "Not in library", detail: null, tone: "neutral",
      primary: requestable.length ? { type: "request", label: "Request show", seasons: requestable.map((season) => season.number) } : null,
    };
  }
  if (missing.length) {
    const missingEpisodes = missing.reduce((total, season) => total + Math.max(0, season.airedCount - season.inLibraryCount), 0);
    // Seasons you have already watched elsewhere (e.g. on Netflix) are not worth suggesting.
    const watchedAll = (number: number) => {
      const aired = episodes.filter((episode) => episode.seasonNumber === number && canWatch(episode));
      return aired.length > 0 && aired.every((episode) => episode.watched);
    };
    const wanted = missing.filter((season) => !watchedAll(season.number));
    const seen = missing.filter((season) => watchedAll(season.number));
    const seenText = seen.length ? (wanted.length ? `${seasonList(seen.map((season) => season.number))} already watched` : "already watched") : null;
    return {
      ...base, state: "missing", label: "In library",
      detail: [`${seasonList(missing.map((season) => season.number))} not in library${missingEpisodes ? ` (${missingEpisodes} episodes)` : ""}`, seenText, requestedText].filter(Boolean).join(" · "),
      tone: "neutral",
      primary: wanted.length ? { type: "request_missing", label: wanted.length === missing.length ? "Request missing seasons" : `Request ${seasonList(wanted.map((season) => season.number)).toLowerCase()}`, seasons: wanted.map((season) => season.number) } : null,
    };
  }
  if (requested.length) return { ...base, state: "requested", label: "In library", detail: requestedText, tone: "good", primary: null };
  const airing = seasons.find((season) => season.status === "airing");
  if (airing) {
    return { ...base, state: "airing", label: "In library", detail: `Season ${airing.number} airing · ${airing.airedCount} of ${airing.episodeCount} episodes so far`, tone: "good", primary: null };
  }
  const upcoming = seasons.find((season) => season.status === "upcoming" && season.requestable);
  return {
    ...base, state: "in_library", label: "In library", tone: "good",
    detail: upcoming ? `Season ${upcoming.number} announced` : null,
    primary: upcoming ? { type: "request", label: `Request season ${upcoming.number}`, seasons: [upcoming.number] } : null,
  };
}

async function loadTitle(kind: TitleKind, tmdbId: number) {
  const title = await seerrTitle(kind, tmdbId);
  updateRequestCache(kind, tmdbId, title);
  return title;
}

function localFor(kind: TitleKind, tmdbId: number): LibraryItem | null {
  const row = db.prepare(`SELECT id FROM media_items WHERE tmdb_id = ? AND kind ${kind === "movie" ? "= 'movie'" : "= 'series'"} ORDER BY missing_from_jellyfin, id LIMIT 1`).get(String(tmdbId)) as { id: number } | undefined;
  return row ? getMedia(row.id) : null;
}

export async function stateFor(kind: TitleKind, tmdbId: number): Promise<RequestState> {
  const title = await loadTitle(kind, tmdbId);
  const local = localFor(kind, tmdbId);
  return requestState(kind, tmdbId, title, local, local ? listEpisodes(local.id) : []);
}

export async function requestTitle(kind: TitleKind, tmdbId: number, seasons: number[] = []): Promise<RequestState> {
  const title = await seerrTitle(kind, tmdbId);
  const valid = validateRequest(title, kind === "series" ? "tv" : "movie", seasons);
  await createSeerrRequest(kind, tmdbId, kind === "series" ? valid : undefined);
  // Asking for it again means you want it, so allow automatic requests again.
  db.prepare(`UPDATE media_items SET auto_request = 1 WHERE tmdb_id = ? AND kind = ?`).run(String(tmdbId), kind);
  return stateFor(kind, tmdbId);
}

export async function retryRequest(kind: TitleKind, tmdbId: number): Promise<RequestState> {
  const title = await seerrTitle(kind, tmdbId);
  const failed = (title.mediaInfo?.requests ?? []).filter((request) => request.status === 4).sort((a, b) => b.id - a.id)[0];
  if (!failed) throw new HttpError("There is no failed request to retry", 409);
  await retrySeerrRequest(failed.id);
  return stateFor(kind, tmdbId);
}

/**
 * Cancel: remove the request, then stop Radarr/Sonarr looking for it.
 * Downloaded files are never deleted.
 */
export async function cancelRequest(kind: TitleKind, tmdbId: number): Promise<{ state: RequestState; warnings: string[] }> {
  const title = await seerrTitle(kind, tmdbId);
  const active = (title.mediaInfo?.requests ?? []).filter(activeRequest);
  const seasons = [...new Set(active.flatMap((request) => request.seasons?.map((season) => season.seasonNumber) ?? []))];
  const warnings: string[] = [];
  for (const request of active) await deleteSeerrRequest(request.id);

  const service = kind === "movie" ? "radarr" : "sonarr";
  const externalId = active.find((request) => request.media?.externalServiceId)?.media?.externalServiceId
    ?? title.mediaInfo?.externalServiceId
    ?? cachedAvailability(kind, tmdbId, title.externalIds?.tvdbId ? String(title.externalIds.tvdbId) : null)?.externalId;
  if (integration(service).key && externalId) {
    try {
      if (kind === "movie") await unmonitorMovie(externalId);
      else if (seasons.length) await unmonitorSeasons(externalId, seasons);
    } catch {
      warnings.push(`The request was cancelled, but ${kind === "movie" ? "the film" : "those seasons"} may still download: the download manager couldn't be updated.`);
    }
  } else if (active.length || title.mediaInfo?.status === 3) {
    warnings.push("The request was cancelled. Connect Sonarr/Radarr in Settings so cancelling also stops downloads.");
  }

  try {
    const after = await seerrTitle(kind, tmdbId);
    if (after.mediaInfo?.id && (after.mediaInfo.status === 2 || after.mediaInfo.status === 3) && !after.mediaInfo.requests?.some(activeRequest)) {
      await deleteSeerrMedia(after.mediaInfo.id);
    }
  } catch { /* The request itself is gone; a stale status will clear on Seerr's next scan. */ }

  // Don't let automatic requests put it straight back.
  db.prepare("UPDATE media_items SET auto_request = 0 WHERE tmdb_id = ? AND kind = ?").run(String(tmdbId), kind);
  return { state: await stateFor(kind, tmdbId), warnings };
}

/**
 * Which seasons to request for a show you are watching:
 * - the latest season of a continuing show, so new episodes keep arriving;
 * - gaps after the point you started watching (seasons you haven't seen and don't have);
 * - everything, only if you have none of it yet (you've just started watching it).
 * Old seasons of long-running shows you only watch new episodes of are left alone.
 */
export function autoRequestSeasons(seerr: SeerrTitle, local: LibraryItem, episodes: EpisodeSummary[]): { seasons: number[]; reason: string } {
  const state = requestState("series", local.tmdbId, seerr, local, episodes);
  const continuing = seriesState(seerr.status ?? local.seriesStatus) === "continuing" || seerr.inProduction === true;
  const seasons = new Set<number>();
  const reasons: string[] = [];
  const latest = state.seasons.at(-1);
  if (continuing && latest?.requestable && (latest.status === "missing" || latest.status === "upcoming")) {
    seasons.add(latest.number);
    reasons.push(latest.status === "upcoming" ? `season ${latest.number} is coming` : `season ${latest.number} is the latest`);
  }
  const watchedSeasons = episodes.filter((episode) => episode.watched && episode.seasonNumber > 0).map((episode) => episode.seasonNumber);
  const haveNothing = !watchedSeasons.length && !state.seasons.some((season) => season.inLibraryCount > 0 || ["in_library", "airing", "partial"].includes(season.status));
  const startedAt = watchedSeasons.length ? Math.min(...watchedSeasons) : null;
  const unseen = (number: number) => {
    const aired = episodes.filter((episode) => episode.seasonNumber === number && canWatch(episode));
    return !aired.length || aired.some((episode) => !episode.watched);
  };
  const fill = state.seasons.filter((season) => season.requestable && season.status === "missing" && !seasons.has(season.number)
    && (haveNothing || (startedAt !== null && season.number > startedAt && unseen(season.number))));
  for (const season of fill) seasons.add(season.number);
  if (fill.length) reasons.push(haveNothing ? "nothing in library yet" : `${seasonList(fill.map((season) => season.number)).toLowerCase()} missing since you started watching`);
  const reason = reasons.join("; ");
  return { seasons: [...seasons].sort((a, b) => a - b), reason: reason.charAt(0).toUpperCase() + reason.slice(1) };
}

async function inBatches<T, R>(items: T[], size: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let index = 0; index < items.length; index += size) results.push(...await Promise.all(items.slice(index, index + size).map(task)));
  return results;
}

export async function autoRequestCandidates(): Promise<AutoRequestCandidate[]> {
  if (!integration("seerr").key) throw new HttpError("Connect Seerr in Settings first", 400);
  const rows = db.prepare(`SELECT id FROM media_items WHERE kind = 'series' AND tracking_status = 'following'
    AND auto_request = 1 AND tmdb_id IS NOT NULL ORDER BY sort_title COLLATE NOCASE`).all() as Array<{ id: number }>;
  const results = await inBatches(rows, 6, async ({ id }) => {
    const local = getMedia(id);
    if (!local?.tmdbId) return null;
    try {
      const seerr = await loadTitle("series", local.tmdbId);
      const { seasons, reason } = autoRequestSeasons(seerr, local, listEpisodes(id));
      return seasons.length ? { mediaId: id, title: local.title, tmdbId: local.tmdbId, seasons, reason } : null;
    } catch {
      return null;
    }
  });
  return results.filter((candidate): candidate is AutoRequestCandidate => Boolean(candidate));
}

export const autoRequestsEnabled = () => getSetting("auto_requests_enabled") === "1";
export function setAutoRequestsEnabled(enabled: boolean) { setSetting("auto_requests_enabled", enabled ? "1" : "0"); }

export async function runAutoRequests(): Promise<string> {
  if (!autoRequestsEnabled() || !integration("seerr").key) return "";
  const candidates = await autoRequestCandidates();
  let made = 0;
  for (const candidate of candidates) {
    let result = "Requested";
    try {
      const title = await seerrTitle("series", candidate.tmdbId);
      await createSeerrRequest("series", candidate.tmdbId, validateRequest(title, "tv", candidate.seasons));
      await loadTitle("series", candidate.tmdbId);
      made += 1;
    } catch (error) {
      result = `Failed: ${error instanceof Error ? error.message.slice(0, 160) : "unknown error"}`;
    }
    db.prepare("INSERT INTO auto_request_log (media_item_id, title, seasons, result) VALUES (?, ?, ?, ?)")
      .run(candidate.mediaId, candidate.title, seasonList(candidate.seasons), result);
  }
  return made ? `${made} show${made === 1 ? "" : "s"} requested automatically` : "";
}

export function autoRequestLog() {
  return db.prepare("SELECT id, media_item_id AS mediaId, title, seasons, result, created_at AS createdAt FROM auto_request_log ORDER BY id DESC LIMIT 60").all();
}

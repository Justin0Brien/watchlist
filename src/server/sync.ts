import {
  getLastSync,
  createSyncRun,
  finishSyncRun,
  importJellyfinItems,
  importTvmazeEpisodes,
  seriesForScheduleSync,
  updateSeriesTvmaze,
} from "./repository";
import { fetchJellyfinLibrary } from "./jellyfin";
import { getPrivateSettings } from "./settings";
import { fetchTvmazeEpisodes, fetchTvmazeShow, resolveTvmazeShow } from "./tvmaze";
import { cleanTitle } from "../shared/media";
import { integration, syncArrStatus } from "./integrations";
import { reconcileNetflix, resolveNetflixHistory } from "./netflix";
import { syncSportarr } from "./sport";
import { refreshRequestCache } from "./seerr";
import { runAutoRequests } from "./requests";
import { refreshAwards } from "./awards";
import { clearDiscoveryCache, refreshTmdbProfiles } from "./discover";

let activeSync: Promise<void> | null = null;
let lastScheduledAttempt = Date.now();

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function performSync() {
  const settings = getPrivateSettings();
  if (!settings.configured) throw new Error("Connect Jellyfin in Settings before syncing");
  const runId = createSyncRun();
  let itemsImported = 0;
  let schedulesUpdated = 0;
  const scheduleErrors: string[] = [];

  try {
    const library = await fetchJellyfinLibrary({
      url: settings.jellyfinUrl,
      apiKey: settings.jellyfinApiKey,
      userId: settings.jellyfinUserId,
    });
    itemsImported = importJellyfinItems(library.items, library.collections);
    const notes: string[] = [];
    try { const message = await syncSportarr(); if (message) notes.push(message); }
    catch { scheduleErrors.push("Sportarr refresh failed"); }

    for (const series of seriesForScheduleSync()) {
      try {
        const show = series.tvmazeId
          ? await fetchTvmazeShow(series.tvmazeId)
          : await resolveTvmazeShow({ ...series, title: cleanTitle(series.title) });
        if (!show) {
          scheduleErrors.push(`${series.title}: no TVmaze match`);
          await delay(550);
          continue;
        }
        updateSeriesTvmaze(series.id, show);
        const episodes = await fetchTvmazeEpisodes(show.id);
        importTvmazeEpisodes(series.id, episodes);
        schedulesUpdated += 1;
      } catch (error) {
        scheduleErrors.push(`${series.title}: ${error instanceof Error ? error.message : "unknown error"}`);
      }
      await delay(550);
    }

    reconcileNetflix();
    void resolveNetflixHistory().catch(error=>console.warn("Netflix metadata matching failed:",error));
    try { await syncArrStatus(); } catch { scheduleErrors.push("Sonarr/Radarr status refresh failed"); }
    if (integration("seerr").key) {
      try { await refreshRequestCache(); } catch { scheduleErrors.push("Request status refresh failed"); }
      try { await refreshTmdbProfiles(); } catch { /* Only used for Discover suggestions. */ }
      try { const message = await runAutoRequests(); if (message) notes.push(message); }
      catch { scheduleErrors.push("Automatic requests failed"); }
    }
    try { const message = await refreshAwards(); if (message) notes.push(message); }
    catch { scheduleErrors.push("Awards refresh failed"); }
    clearDiscoveryCache();
    finishSyncRun(runId, {
      status: "success",
      itemsImported,
      schedulesUpdated,
      message: [scheduleErrors.length ? `${scheduleErrors.length} item(s) need attention` : "", ...notes].filter(Boolean).join(" · ") || undefined,
    });
  } catch (error) {
    finishSyncRun(runId, {
      status: "failed",
      itemsImported,
      schedulesUpdated,
      message: error instanceof Error ? error.message : "Unknown sync error",
    });
    throw error;
  }
}

export function startSync(): { started: boolean; promise: Promise<void> } {
  if (activeSync) return { started: false, promise: activeSync };
  activeSync = performSync().finally(() => {
    activeSync = null;
  });
  return { started: true, promise: activeSync };
}

export function isSyncing(): boolean {
  return activeSync !== null;
}

export function startSyncScheduler(): () => void {
  const initial = setTimeout(() => {
    if (getPrivateSettings().configured) {
      lastScheduledAttempt = Date.now();
      startSync().promise.catch(console.error);
    }
  }, 10_000);
  const interval = setInterval(() => {
    const hours = getPrivateSettings().syncIntervalHours;
    if (Date.now() - lastScheduledAttempt >= hours * 60 * 60 * 1000 && getPrivateSettings().configured) {
      lastScheduledAttempt = Date.now();
      startSync().promise.catch(console.error);
    }
  }, 15 * 60 * 1000);
  return () => {
    clearTimeout(initial);
    clearInterval(interval);
  };
}

let lastActivityAttempt = 0;
export function syncOnActivity() {
  const previous = getLastSync();
  const stamp = previous ? previous.finishedAt ?? previous.startedAt : null;
  const last = stamp ? Date.parse(stamp.includes("T") ? stamp : stamp.replace(" ", "T") + "Z") : 0;
  if (activeSync || !getPrivateSettings().configured || Date.now() - Math.max(lastActivityAttempt, last || 0) < 10 * 60_000) return { syncing: Boolean(activeSync) };
  lastActivityAttempt = Date.now();
  const sync = startSync();
  void sync.promise.catch(error => console.warn("Activity sync failed:", error instanceof Error ? error.message : error));
  return { syncing: true };
}

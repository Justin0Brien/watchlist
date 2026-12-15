import {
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
import { syncArrStatus } from "./integrations";
import { reconcileNetflix } from "./netflix";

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
    const items = await fetchJellyfinLibrary({
      url: settings.jellyfinUrl,
      apiKey: settings.jellyfinApiKey,
      userId: settings.jellyfinUserId,
    });
    itemsImported = importJellyfinItems(items);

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
    try { await syncArrStatus(); } catch { scheduleErrors.push("Sonarr/Radarr status refresh failed"); }
    finishSyncRun(runId, {
      status: "success",
      itemsImported,
      schedulesUpdated,
      message: scheduleErrors.length ? `${scheduleErrors.length} schedule match(es) need attention` : undefined,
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

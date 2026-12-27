import type {
  CalendarEntry,
  EpisodeSummary,
  LibraryItem,
  MediaKind,
} from "./types";
export type CardActivityKind =
  | "completed"
  | "viewed"
  | "resume"
  | "available"
  | "upcoming"
  | "saved"
  | "caught_up"
  | "finished"
  | "unknown";
export interface CardActivity {
  kind: CardActivityKind;
  episode?:
    | (Pick<EpisodeSummary, "seasonNumber" | "episodeNumber"> &
        Partial<Pick<EpisodeSummary, "sessionName" | "roundName">>)
    | null;
  at?: string | null;
  runtimeMinutes?: number | null;
  remainingMinutes?: number | null;
  /** This must come from an actual viewing event, never an episode ordinal. */
  shelf?: "recent" | "next" | "upcoming" | "saved" | "library" | "discover";
}
export function viewerDay(at: number, timeZone = "Europe/London"): string {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(at);
    return `${parts.find((p) => p.type === "year")!.value}-${parts.find((p) => p.type === "month")!.value}-${parts.find((p) => p.type === "day")!.value}`;
  } catch {
    return viewerDay(at, "Europe/London");
  }
}
export function timestamp(at: string): number {
  return Date.parse(
    /^\d{4}-\d{2}-\d{2} \d/.test(at) ? at.replace(" ", "T") + "Z" : at,
  );
}
export function validViewingAt(
  at: string | null | undefined,
  now = Date.now(),
  timeZone = "Europe/London",
) {
  if (!at) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(at))
    return Number.isFinite(Date.parse(at)) && at <= viewerDay(now, timeZone);
  return Number.isFinite(timestamp(at)) && timestamp(at) <= now;
}
export function viewingDate(
  at: string | null | undefined,
  now = Date.now(),
  timeZone = "Europe/London",
) {
  if (!validViewingAt(at, now, timeZone)) return "";
  const day = at!.length === 10 ? at! : viewerDay(timestamp(at!), timeZone);
  const today = viewerDay(now, timeZone);
  const difference = Math.round(
    (Date.parse(today) - Date.parse(day)) / 86400000,
  );
  if (difference === 0) return "Today";
  if (difference === 1) return "Yesterday";
  if (difference < 7) return `${difference} days ago`;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(day.slice(0, 4) !== today.slice(0, 4)
      ? ({ year: "numeric" } as const)
      : {}),
  }).format(Date.parse(day + "T12:00:00Z"));
}
export function releaseDate(
  at: string | null | undefined,
  now = Date.now(),
  timeZone = "Europe/London",
) {
  if (!at || !Number.isFinite(timestamp(at))) return "";
  const day = at.length === 10 ? at : viewerDay(timestamp(at), timeZone);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(day.slice(0, 4) !== viewerDay(now, timeZone).slice(0, 4)
      ? ({ year: "numeric" } as const)
      : {}),
  }).format(Date.parse(day + "T12:00:00Z"));
}
export function midnightDelay(now: number, timeZone: string) {
  const today = viewerDay(now, timeZone);
  let low = now,
    high = now + 36 * 3600000;
  while (high - low > 50) {
    const middle = Math.floor((low + high) / 2);
    if (viewerDay(middle, timeZone) === today) low = middle;
    else high = middle;
  }
  return high - now + 25;
}
export function duration(minutes: number | null | undefined) {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return "";
  const rounded = Math.ceil(minutes);
  return rounded < 60
    ? `${rounded} min`
    : `${Math.floor(rounded / 60)}h${rounded % 60 ? ` ${rounded % 60}m` : ""}`;
}
export function activityForLibrary(
  item: LibraryItem,
  shelf: CardActivity["shelf"] = "library",
  now = Date.now(),
): CardActivity {
  if (item.kind === "movie") {
    if (item.watched)
      return { kind: "completed", at: item.lastWatchedAt, shelf };
    if (shelf !== "saved" && item.inLibrary)
      return { kind: "available", runtimeMinutes: item.runtimeMinutes, shelf };
    return {
      kind: item.wantToWatch ? "saved" : "unknown",
      runtimeMinutes: item.runtimeMinutes,
      shelf,
    };
  }
  const next = item.nextToWatch;
  if (next?.inLibrary)
    return {
      kind: "available",
      episode: next,
      runtimeMinutes: next.runtimeMinutes,
      shelf,
    };
  const upcoming = item.nextEpisode;
  if (
    upcoming &&
    (upcoming.airTimestamp || upcoming.airDate) &&
    timestamp(upcoming.airTimestamp ?? `${upcoming.airDate}T23:59:59Z`) > now
  )
    return {
      kind: "upcoming",
      episode: upcoming,
      at: upcoming.airTimestamp ?? upcoming.airDate,
      shelf,
    };
  if (
    item.releasedSetKnown === true &&
    item.airedEpisodeCount > 0 &&
    item.watchedEpisodeCount >= item.airedEpisodeCount &&
    !next
  )
    return {
      kind: item.seriesState === "ended" ? "finished" : "caught_up",
      shelf,
    };
  if (!item.watchedEpisodeCount && item.trackingStatus === "following")
    return { kind: "saved", shelf };
  return { kind: "unknown", shelf };
}
export function activityText(
  activity: CardActivity,
  kind: MediaKind,
  now: number,
  timeZone: string,
) {
  const ep = activity.episode;
  const code =
    kind === "sport"
      ? (ep?.sessionName ?? ep?.roundName ?? "")
      : ep &&
          Number.isInteger(ep.seasonNumber) &&
          Number.isInteger(ep.episodeNumber) &&
          ep.seasonNumber >= 0 &&
          ep.episodeNumber > 0 &&
          ep.episodeNumber < 1000
        ? `S${ep.seasonNumber} E${ep.episodeNumber}`
        : "";
  const spoken =
    kind === "sport"
      ? code
      : code
        ? `season ${ep!.seasonNumber}, episode ${ep!.episodeNumber}`
        : "";
  let left = "Availability unknown",
    right = "";
  switch (activity.kind) {
    case "completed":
      left =
        code ||
        (kind === "movie" ? "Watched" : ep ? "Episode watched" : "Viewed");
      right = viewingDate(activity.at, now, timeZone);
      break;
    case "viewed":
      left = code || "Viewed";
      right = viewingDate(activity.at, now, timeZone);
      break;
    case "resume":
      left = code || "Resume";
      right =
        activity.shelf === "recent"
          ? viewingDate(activity.at, now, timeZone)
          : activity.remainingMinutes && activity.remainingMinutes > 0
            ? `${Math.ceil(activity.remainingMinutes)} min left`
            : "";
      break;
    case "available":
      left = code || (kind === "movie" ? "Film" : "Available");
      right = duration(activity.runtimeMinutes);
      break;
    case "upcoming":
      left = code || (kind === "movie" ? "Film" : "Release");
      right = releaseDate(activity.at, now, timeZone);
      break;
    case "saved":
      left = "Saved";
      right = duration(activity.runtimeMinutes);
      break;
    case "caught_up":
      left = "Caught up";
      break;
    case "finished":
      left = "Finished";
      break;
  }
  const prefix =
    activity.shelf === "recent"
      ? "Last watched"
      : activity.kind === "upcoming"
        ? "Upcoming release"
        : activity.kind === "available"
          ? "Up next"
          : activity.kind === "resume"
            ? "Resume"
            : "Viewing status";
  return {
    left,
    right,
    spoken: [prefix, spoken || left, right].filter(Boolean).join(", "),
    dateTime:
      (activity.shelf === "recent" && right) ||
      (activity.kind === "upcoming" && right)
        ? activity.at
        : undefined,
  };
}

export function calendarActivity(entry: CalendarEntry): CardActivity {
  if (entry.episode?.watched)
    return {
      kind: "completed",
      episode: entry.episode,
      at: entry.episode.watchedAt,
      shelf: "recent",
    };
  if (entry.episode?.inLibrary)
    return {
      kind: "available",
      episode: entry.episode,
      runtimeMinutes: entry.episode.runtimeMinutes,
      shelf: "next",
    };
  return {
    kind: "upcoming",
    episode: entry.episode,
    at: entry.timestamp ?? entry.date,
    shelf: "upcoming",
  };
}

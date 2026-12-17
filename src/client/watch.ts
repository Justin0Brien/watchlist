import { send } from "./api";
import { showToast } from "./toast";
import { episodeCode, historyChanged } from "./ui";
import type { EpisodeSummary, HistoryChange, LibraryItem } from "../shared/types";

export type EpisodeScope =
  | { type: "aired" }
  | { type: "season"; season: number }
  | { type: "round"; season: number; round: string };

/** Show what changed, with Undo that puts back exactly the previous state. */
function announce(change: HistoryChange, message: string) {
  historyChanged();
  if (!change.changed) {
    showToast({ message: "Nothing to change" });
    return;
  }
  showToast({
    message,
    actionLabel: "Undo",
    onAction: async () => {
      await send("/history/restore", "POST", change.previous);
      historyChanged();
    },
  });
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export async function markEpisode(episode: EpisodeSummary, watched: boolean, sport = false): Promise<HistoryChange> {
  const change = await send<HistoryChange>(`/episodes/${episode.id}`, "PATCH", { watched });
  const label = sport ? episode.sessionName ?? episode.title : episodeCode(episode);
  announce(change, watched ? `${label} marked watched today` : `${label} marked not watched`);
  return change;
}

export async function markEpisodes(item: LibraryItem, scope: EpisodeScope, watched: boolean): Promise<HistoryChange> {
  const change = await send<HistoryChange>(`/library/${item.id}/watched`, "POST", { watched, scope });
  const noun = item.kind === "sport" ? "session" : "episode";
  announce(change, `${plural(change.changed, noun)} marked ${watched ? "watched" : "not watched"}`);
  return change;
}

export async function markFilm(item: LibraryItem, watched: boolean, when: "today" | "earlier" = "today"): Promise<HistoryChange> {
  const change = await send<HistoryChange>(`/library/${item.id}/watched`, "POST", { watched, when });
  announce(change, !watched ? `${item.title} marked not watched` : when === "today" ? `${item.title} watched today` : `${item.title} marked as seen before`);
  return change;
}

/** A title that is not in the library yet: it is added (as Not watching) with the history. */
export async function markExternal(kind: "series" | "movie", tmdbId: number, title: string, when: "today" | "earlier"): Promise<HistoryChange> {
  const change = await send<HistoryChange>(`/details/${kind}/${tmdbId}/watched`, "POST", { when });
  announce(change, kind === "movie"
    ? when === "today" ? `${title} watched today` : `${title} marked as seen before`
    : `${plural(change.changed, "episode")} of ${title} marked watched`);
  return change;
}

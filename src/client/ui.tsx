import { createContext, useCallback, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { LoaderCircle, Play } from "lucide-react";
import { episodeCode } from "../shared/media";
import type { LibraryItem, MediaKind } from "../shared/types";

export type TitleTarget = { kind: MediaKind; id: number; library: boolean };
export const TitleContext = createContext<(target: TitleTarget) => void>(() => undefined);
/** Open the title card for a library item (library: true) or a TMDB title. */
export const useOpenTitle = () => useContext(TitleContext);

export function historyChanged() {
  window.dispatchEvent(new Event("watchlist-history-changed"));
}
export function useHistoryChanged(callback: () => void) {
  useEffect(() => {
    window.addEventListener("watchlist-history-changed", callback);
    return () => window.removeEventListener("watchlist-history-changed", callback);
  }, [callback]);
}

/** A Discover title was hidden, unhidden or requested in the title card. */
export type DiscoverChange = { kind: "series" | "movie"; id: number; hidden?: boolean; availability?: "in_library" | "requested" | null };
export function discoverChanged(change: DiscoverChange) {
  window.dispatchEvent(new CustomEvent<DiscoverChange>("watchlist-discover-changed", { detail: change }));
}
export function useDiscoverChanges(callback: (change: DiscoverChange) => void) {
  useEffect(() => {
    const listener = (event: Event) => callback((event as CustomEvent<DiscoverChange>).detail);
    window.addEventListener("watchlist-discover-changed", listener);
    return () => window.removeEventListener("watchlist-discover-changed", listener);
  }, [callback]);
}

/** State remembered in this browser between visits. */
export function useStoredState<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(`watchlist.${key}`);
      return stored === null ? initial : JSON.parse(stored) as T;
    } catch {
      return initial;
    }
  });
  const update = useCallback((next: T) => {
    setValue(next);
    try { window.localStorage.setItem(`watchlist.${key}`, JSON.stringify(next)); } catch { /* Private mode. */ }
  }, [key]);
  return [value, update];
}

export function Poster({ item, className = "" }: { item: { title: string; imageUrl: string | null }; className?: string }) {
  const hue = [...item.title].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 360;
  return item.imageUrl
    ? <img className={`poster ${className}`} src={item.imageUrl} alt="" loading="lazy" />
    : <div className={`poster placeholder ${className}`} style={{ "--poster-hue": hue } as CSSProperties}><span>{item.title.slice(0, 1)}</span></div>;
}

export function SectionHeading({ title, action }: { title: string; action?: ReactNode }) {
  return <div className="section-heading"><h2>{title}</h2>{action}</div>;
}

export type Tone = "good" | "pending" | "warn" | "neutral" | "info";
export function Chip({ tone, children, className = "" }: { tone: Tone; children: ReactNode; className?: string }) {
  return <span className={`chip ${tone} ${className}`}>{children}</span>;
}

export function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return <label className="toggle"><input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /><span className="track" aria-hidden="true" /><span>{label}</span></label>;
}

export function EmptyState({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return <div className="empty-state"><span>{icon}</span><h3>{title}</h3><p>{text}</p></div>;
}
export function InlineError({ message }: { message: string }) { return <div className="inline-error" role="alert">{message}</div>; }
export function LoadingBlock({ label = "Loading…" }: { label?: string }) { return <div className="loading-block"><LoaderCircle className="spin" /> {label}</div>; }
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

const asDate = (value: string) => new Date(value.length === 10 ? `${value}T12:00:00` : value);
export function formatDate(value: string | null | undefined, withYear = false) {
  if (!value) return "TBA";
  const date = asDate(value);
  const showYear = withYear || date.getFullYear() !== new Date().getFullYear();
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(showYear ? { year: "numeric" } : {}) });
}
export function formatTime(value: string | null | undefined) {
  return value ? new Date(value).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : null;
}
export function relativeDate(value: string | Date) {
  const date = typeof value === "string" ? asDate(value) : value;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const compare = new Date(date); compare.setHours(0, 0, 0, 0);
  const days = Math.round((compare.getTime() - today.getTime()) / 86400000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  if (days > 1 && days < 7) return `in ${days} days`;
  if (days < -1 && days > -7) return `${Math.abs(days)} days ago`;
  return formatDate(typeof value === "string" ? value : date.toISOString());
}
/** Local calendar day for an episode: the broadcast time if known, otherwise its date. */
export function localDay(entry: { timestamp?: string | null; airTimestamp?: string | null; date?: string | null; airDate?: string | null }) {
  const timestamp = entry.timestamp ?? entry.airTimestamp;
  if (timestamp) {
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }
  return entry.date ?? entry.airDate ?? "";
}

export { episodeCode };

export function Brand() {
  return <div className="brand"><span className="brand-mark"><img src="/watchlist-icon.png" alt="" /></span><span>Watchlist</span></div>;
}

export const sectionNouns = {
  series: ["show", "shows"],
  movie: ["film", "films"],
  sport: ["league", "leagues"],
} as const;

/** The one status worth showing on a library tile, if any. */
export function libraryChip(item: LibraryItem): { label: string; tone: Tone } | null {
  if (item.historyOnly) return { label: "History only", tone: "neutral" };
  if (!item.inLibrary) {
    if (item.request === "failed") return { label: "Request failed", tone: "warn" };
    if (item.request) return { label: "Requested", tone: "pending" };
    if (item.kind === "movie" && item.wantToWatch) return { label: "Want to watch", tone: "info" };
    return { label: "Not in library", tone: "neutral" };
  }
  if (item.kind === "movie") return item.wantToWatch && !item.watched ? { label: "Want to watch", tone: "info" } : null;
  const next = item.nextToWatch;
  if (next?.inLibrary && next.airDate && Date.now() - new Date(next.airDate).getTime() < 8 * 86400000) return { label: "New episode", tone: "good" };
  return null;
}

/** Short progress line for a TV/sport tile. */
export function progressText(item: LibraryItem): string {
  if (item.kind === "sport") {
    const next = item.nextEpisode;
    return next ? `Next: ${next.roundName ?? next.title} · ${formatDate(next.airDate)}` : `${item.inLibraryEpisodeCount} sessions in library`;
  }
  if (item.kind === "movie") {
    if (item.watched) return item.lastWatchedAt ? `Watched ${formatDate(item.lastWatchedAt)}` : "Watched";
    return item.inLibrary ? "Not watched yet" : item.releaseDates?.digital ? `Out ${formatDate(item.releaseDates.digital)}` : "";
  }
  if (!item.airedEpisodeCount) return item.nextEpisode ? `Starts ${formatDate(item.nextEpisode.airDate)}` : "No episodes yet";
  if (item.watchedEpisodeCount === item.airedEpisodeCount) return item.seriesState === "ended" ? "Finished" : "Up to date";
  if (!item.watchedEpisodeCount) return `${item.airedEpisodeCount} episodes · not started`;
  return `${item.watchedEpisodeCount} of ${item.airedEpisodeCount} watched`;
}

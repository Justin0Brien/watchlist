import { useCallback, useEffect, useState } from "react";
import { CalendarDays, ChevronRight, Eye, RefreshCw } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Navigate } from "../App";
import { AgendaCard, groupWeekends, LibraryTile } from "../tiles";
import { EmptyState, episodeCode, Poster, relativeDate, SectionHeading, useHistoryChanged, useOpenTitle } from "../ui";
import type { DashboardData, RecentViewing } from "../../shared/types";

export function HomePage({ initial, navigate }: { initial: DashboardData; navigate: Navigate }) {
  const [data, setData] = useState(initial);
  const [syncing, setSyncing] = useState(initial.lastSync?.status === "running");
  const [notice, setNotice] = useState<string | null>(null);
  const refresh = useCallback(() => { void api<DashboardData>("/dashboard").then(setData).catch(() => undefined); }, []);
  useHistoryChanged(refresh);
  useEffect(refresh, [refresh]);

  useEffect(() => {
    if (!syncing) return;
    const timer = window.setInterval(() => {
      void api<{ syncing: boolean }>("/sync/status").then(async (status) => {
        if (status.syncing) return;
        setData(await api<DashboardData>("/dashboard"));
        setSyncing(false);
        setNotice(null);
      }).catch((reason) => { setNotice(errorMessage(reason)); setSyncing(false); });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [syncing]);

  const sync = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      await api("/sync", { method: "POST" });
      setNotice("Sync started. Your library will update in the background.");
    } catch (syncError) {
      setNotice(errorMessage(syncError, "Sync failed to start"));
      setSyncing(false);
    }
  };

  const upcoming = groupWeekends(data.upcoming).slice(0, 8);
  const viewAll = (to: string, label: string) => <button className="text-button" onClick={() => navigate(to)}>{label} <ChevronRight size={16} /></button>;

  return <div className="page home-page">
    <div className="home-tools">
      <span>{data.stats.nextSevenDays} this week · {data.stats.following} watching</span>
      <button className="text-button" onClick={() => void sync()} disabled={syncing}><RefreshCw size={14} className={syncing ? "spin" : ""} />{syncing ? "Syncing…" : "Sync now"}</button>
    </div>
    {notice && <div className="inline-notice">{notice}</div>}

    <SectionHeading title="Coming up" action={viewAll("/calendar", "Calendar")} />
    {upcoming.length
      ? <div className="agenda-strip">{upcoming.map((group) => <AgendaCard key={group.key} group={group} />)}</div>
      : <EmptyState icon={<CalendarDays />} title="Nothing coming up" text="Shows you're watching will appear here when new episodes are announced." />}

    {data.continueWatching.length > 0 && <>
      <SectionHeading title="Continue watching" action={viewAll("/library?section=tv", "TV")} />
      <div className="tile-row">{data.continueWatching.map((item) => <LibraryTile key={item.id} item={item}
        line={item.nextToWatch ? `Next: ${episodeCode(item.nextToWatch)}` : undefined} />)}</div>
    </>}

    {data.wantToWatch.length > 0 && <>
      <SectionHeading title="Want to watch" action={viewAll("/library?section=films", "Films")} />
      <div className="tile-row">{data.wantToWatch.map((item) => <LibraryTile key={item.id} item={item} />)}</div>
    </>}

    <SectionHeading title="Recently watched" />
    {data.recentlyWatched.length
      ? <div className="recent-list">{data.recentlyWatched.map((viewing) => <RecentRow key={`${viewing.show.id}-${viewing.watchedAt}`} viewing={viewing} />)}</div>
      : <EmptyState icon={<Eye />} title="No viewing yet" text="Episodes and films you watch in Jellyfin, or tick off one at a time, appear here." />}

    {data.lastSync && <p className="sync-footer"><RefreshCw size={13} /> Last sync {relativeDate(data.lastSync.finishedAt ?? data.lastSync.startedAt)}{data.lastSync.message ? ` · ${data.lastSync.message}` : ""}</p>}
  </div>;
}

function RecentRow({ viewing }: { viewing: RecentViewing }) {
  const open = useOpenTitle();
  const { show, episode } = viewing;
  const what = episode
    ? show.kind === "sport" ? [episode.roundName, episode.sessionName].filter(Boolean).join(" · ") || episode.title : `${episodeCode(episode)} · ${episode.title}`
    : show.kind === "movie" ? "Film" : null;
  return <button className="recent-item" onClick={() => open({ kind: show.kind, id: show.id, library: true })}>
    <Poster item={show} />
    <div>
      <h3>{show.title}</h3>
      {what && <p className="recent-what">{what}</p>}
    </div>
    <span className="recent-when">{relativeDate(viewing.watchedAt)}</span>
  </button>;
}

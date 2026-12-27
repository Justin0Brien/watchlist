import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { Navigate } from "../App";
import { MediaSection } from "../MediaGrid";
import { episodeCode, relativeDate, useHistoryChanged } from "../ui";
import type { DashboardData } from "../../shared/types";
export function HomePage({
  initial,
  navigate,
}: {
  initial: DashboardData;
  navigate: Navigate;
}) {
  const [data, setData] = useState(initial);
  const refresh = useCallback(() => {
    void api<DashboardData>("/dashboard")
      .then(setData)
      .catch(() => {});
  }, []);
  useEffect(refresh, [refresh]);
  useHistoryChanged(refresh);
  return (
    <div className="page home-page">
      <p className="muted">
        {data.stats.nextSevenDays} this week · {data.stats.following} watching
      </p>
      <MediaSection
        title="Coming up"
        items={data.upcoming.map((entry) => ({
          ...entry.show,
          cardKey: entry.key,
          context: `${relativeDate(entry.date)} · ${entry.subtitle}`,
        }))}
        action={
          <button className="text-button" onClick={() => navigate("/calendar")}>
            Open Calendar
          </button>
        }
      />
      <MediaSection
        title="Continue watching"
        items={data.continueWatching.map((item) => ({
          ...item,
          context: item.nextToWatch
            ? `Next: ${episodeCode(item.nextToWatch)}`
            : undefined,
        }))}
      />
      {data.wantToWatch.length > 0 && (
        <MediaSection title="Want to watch" items={data.wantToWatch} />
      )}
      <MediaSection
        title="Recently watched"
        items={data.recentlyWatched.map((entry, index) => ({
          ...entry.show,
          cardKey: `recent-${index}`,
          context: `${entry.episode ? episodeCode(entry.episode) + " · " : ""}${relativeDate(entry.watchedAt)}`,
        }))}
      />
      {data.lastSync && (
        <p className="sync-footer">
          Last sync{" "}
          {relativeDate(data.lastSync.finishedAt ?? data.lastSync.startedAt)}
        </p>
      )}
    </div>
  );
}

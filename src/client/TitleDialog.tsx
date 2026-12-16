import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { api } from "./api";
import { hasAired } from "../shared/media";
import type { EpisodeSummary, LibraryItem, MediaKind } from "../shared/types";

type Details = {
  title: string; overview: string; imageUrl: string | null; date: string | null;
  status: string | null; genres: string[]; cast: string[];
  seasons: Array<{number: number; name: string; availability?: string; requestable?: boolean}>; tmdbId: number | null;
  local: LibraryItem | null; episodes: EpisodeSummary[]; seerrReady: boolean;
  viewingEntries?: Array<{title: string; watchedOn: string}>;
  seerrUrl: string | null; tmdbUrl: string | null; wikipediaSearchUrl: string;
  availability?: string; requestable?: boolean; streamingProviders?: string[];
  libraryAvailability?: {service: string; status: string; fileCount: number; episodeCount: number | null; monitored: number; updatedAt: string} | null;
};
export function TitleDialog({ kind, id, library = false, onClose }: {kind: MediaKind; id: number; library?: boolean; onClose: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Details | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [seasons, setSeasons] = useState<number[]>([]);
  const load = () => api<Details>(`/details/${kind}/${id}?library=${library ? 1 : 0}`).then(setData);
  useEffect(() => {
    const element = dialog.current!; element.showModal();
    void load().catch(reason => setError(reason.message));
    return () => element.close();
  }, [kind, id, library]);
  const watched = async (episode?: EpisodeSummary) => {
    if (!data) return;
    setBusy(true); setError("");
    try {
      if (!data.local) await api(`/details/${kind}/${data.tmdbId}/watched`, {method: "POST"});
      else await api(episode ? `/episodes/${episode.id}` : `/library/${data.local.id}`, {method: "PATCH", body: JSON.stringify({watched: episode ? !episode.watched : true})});
      await load(); window.dispatchEvent(new Event("watchlist-history-changed")); setMessage("Watch history saved");
    } catch (reason) { setError((reason as Error).message); } finally { setBusy(false); }
  };
  const request = async () => {
    setBusy(true); setError("");
    try {
      await api("/requests", {method: "POST", body: JSON.stringify({mediaType: kind === "series" ? "tv" : "movie", mediaId: data?.tmdbId, ...(kind === "series" ? {seasons} : {})})});
      setSeasons([]); await load();
      setMessage("Request sent to Seerr");
    } catch (reason) { setError((reason as Error).message); } finally { setBusy(false); }
  };
  return <dialog ref={dialog} aria-label="Title details" className="title-dialog" onCancel={onClose} onClick={event => {if (event.target === dialog.current) onClose();}}>
    <div className="dialog-body"><button className="icon-button dialog-close" onClick={onClose} aria-label="Close details"><X /></button>
      {!data && !error && <p>Loading details…</p>}
      {data && <>
        <div className="detail-heading">{data.imageUrl && <img src={data.imageUrl} alt="" />}<div><h2>{data.title}</h2><p>{[data.date?.slice(0, 4), data.status, ...data.genres].filter(Boolean).join(" · ")}</p></div></div>
        <p className="detail-overview">{data.overview}</p>
        {data.availability && <p className="availability-badge">Seerr · {data.availability}</p>}
        {data.libraryAvailability && <p className="detail-cast">{data.libraryAvailability.service === "sonarr" ? "Sonarr" : "Radarr"} · {data.libraryAvailability.status} · {kind === "series" ? `${data.libraryAvailability.fileCount} episodes on disk` : data.libraryAvailability.fileCount ? "Film on disk" : "Not downloaded"}{data.libraryAvailability.monitored ? " · Monitored" : " · Not monitored"}</p>}
        {Boolean(data.streamingProviders?.length) && <p className="detail-cast">Streaming: {data.streamingProviders?.join(", ")}</p>}
        {data.cast.length > 0 && <p className="detail-cast">Cast: {data.cast.join(", ")}</p>}
        <div className="detail-links">{data.tmdbUrl && <a href={data.tmdbUrl} target="_blank" rel="noreferrer">TMDB ↗</a>}<a href={data.wikipediaSearchUrl} target="_blank" rel="noreferrer">Find on Wikipedia ↗</a>{data.seerrUrl && data.tmdbId && <a href={`${data.seerrUrl}/${kind === "series" ? "tv" : "movie"}/${data.tmdbId}`} target="_blank" rel="noreferrer">Open in Seerr ↗</a>}</div>
        {!data.local && data.date && new Date(data.date).getTime() < Date.now() && <button className="button secondary" disabled={busy} onClick={() => void watched()}>{kind === "series" ? "Already seen: mark aired episodes watched" : "Already seen: mark film watched"}</button>}
        {data.local && <section><h3>Your history</h3><p>{kind === "series" ? `${data.local.watchedEpisodeCount} / ${data.local.episodeCount} episodes watched` : data.local.watched ? "Watched" : "Not marked watched"}</p><button className="button secondary" disabled={busy || (kind === "movie" && (!data.date || new Date(data.date).getTime() > Date.now()))} onClick={() => void watched()}>{kind === "series" ? "Mark all aired episodes watched" : "Mark film watched"}</button>
          {Boolean(data.viewingEntries?.length) && <details><summary>Netflix viewing entries ({data.viewingEntries?.length})</summary>{data.viewingEntries?.map((entry, index) => <p key={index}>{entry.watchedOn} · {entry.title}</p>)}</details>}
          {data.episodes.length > 0 && <details><summary>Episodes</summary>{data.episodes.map(episode => <div className="detail-episode" key={episode.id}><span>S{episode.seasonNumber} E{episode.episodeNumber} · {episode.title}</span>{hasAired(episode) ? <button disabled={busy} onClick={() => void watched(episode)}>{episode.watched ? "✓ Watched" : "Mark watched"}</button> : <small>Not aired</small>}</div>)}</details>}
        </section>}
        {data.seerrReady && data.tmdbId && <section><h3>Request via Seerr</h3>{kind === "series" && <div className="season-options">{data.seasons.map(season => <label key={season.number}><input type="checkbox" disabled={season.requestable === false} checked={seasons.includes(season.number)} onChange={event => setSeasons(current => event.target.checked ? [...current, season.number] : current.filter(n => n !== season.number))} />{season.name}{season.availability && ` · ${season.availability}`}</label>)}</div>}<button className="button primary" disabled={busy || data.requestable === false || Boolean(message === "Request sent to Seerr") || (kind === "series" && !seasons.length)} onClick={() => void request()}>Request {kind === "series" ? "selected seasons" : "film"}</button></section>}
      </>}
      {error && <p role="alert" className="form-message">{error}</p>}{message && <p role="status">{message}</p>}
    </div>
  </dialog>;
}

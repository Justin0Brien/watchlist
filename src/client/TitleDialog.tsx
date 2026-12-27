import { NetflixIdentification } from "./netflix-identification";
import { MediaGrid } from "./MediaGrid";
import { cachedTitle, fetchTitle, clearTitlePrefetch } from "./title-prefetch";
import { CreditsPanel, EpisodeInformation } from "./credits";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bookmark, BookmarkCheck, Check, ChevronDown, EyeOff, ExternalLink, Plus, RotateCcw, X } from "lucide-react";
import { api, errorMessage, send } from "./api";
import { showToast, ToastHost } from "./toast";
import {
  Chip, discoverChanged, episodeCode, formatDate, formatTime, historyChanged, InlineError, LoadingBlock, Toggle, useHistoryChanged,
} from "./ui";
import { markEpisode, markEpisodes, markExternal, markFilm } from "./watch";
import { canWatch, hasAired } from "../shared/media";
import type { CollectionDetails, DiscoveryItem, EpisodeSummary, LibraryItem, MediaKind, RequestState, SeasonAvailability, TitleDetails } from "../shared/types";

type Run = (name: string, action: () => Promise<unknown>) => Promise<void>;

export function TitleDialog({ kind, id, library, onClose, inline = false, preview }: { kind: MediaKind; id: number; library: boolean; onClose: () => void; inline?: boolean; preview?: DiscoveryItem }) {
  const identification = useContext(NetflixIdentification);
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<TitleDetails | null>(() => cachedTitle(kind, id, library));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Once a title has a library record, keep using it (e.g. after "Watch this show" from Discover).
  const [target, setTarget] = useState({ kind, id, library });

  const load = useCallback((fresh = false) => fetchTitle(target.kind, target.id, target.library, fresh)
    .then((details) => { setData(details); setError(null); })
    .catch((reason) => setError(errorMessage(reason, "Could not load this title"))), [target]);
  useEffect(() => {
    if (inline) return;
    const element = dialog.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, [inline]);
  useEffect(() => { void load(); }, [load]);
  useHistoryChanged(useCallback(() => { clearTitlePrefetch(); void load(true); }, [load]));

  const run: Run = async (name, action) => {
    setBusy(name); setError(null);
    try { await action(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  const adopt = (item: LibraryItem | null) => {
    if (item && !target.library) setTarget({ kind: item.kind, id: item.id, library: true });
  };

  const local = data?.local ?? null;
  const tmdbKind = data && data.kind !== "sport" ? data.kind : null;
  const content = <>
    <div className="dialog-bar">
      <span className="dialog-bar-title">{data?.title ?? preview?.title}</span>
      <button className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={20} /></button>
    </div>
    <div className="dialog-body">
      {!data && preview && <div className="inline-preview"><h3>{preview.title}</h3><p className="muted">{[preview.date?.slice(0, 4), preview.rating && `★ ${preview.rating}`].filter(Boolean).join(" · ")}</p><p>{preview.overview || "No synopsis available yet."}</p></div>}
      {!data && !error && <LoadingBlock label="Loading library status and further details…" />}
      {error && <button className="text-button" onClick={() => void load(true)}>Try again</button>}
      {error && <InlineError message={error} />}
      {data && <>
        <header className="detail-hero">
          {data.imageUrl ? <img src={data.imageUrl} alt="" /> : <div className="poster placeholder" />}
          <div>
            <h2>{data.title}</h2>
            <p className="detail-meta">{[data.year, data.network, ...data.genres.slice(0, 3)].filter(Boolean).join(" · ")}</p>
            {data.statusLabel && <p className="detail-meta">{data.statusLabel}</p>}
          </div>
        </header>

        {identification && tmdbKind && data.tmdbId && <section className="dialog-section">
          <p>Connect the imported Netflix record to <strong>{data.title}</strong>. This keeps its original viewing dates and matches episodes where possible.</p>
          <button className="button primary" disabled={Boolean(busy)} onClick={() => void run("identify", async () => {
            const result = await send<{item: LibraryItem}>(`/history/netflix/${identification.id}/identify`, "POST", {kind: tmdbKind, tmdbId: data.tmdbId});
            clearTitlePrefetch(); adopt(result.item); historyChanged();
            identification.done();
          })}>Use this title for Netflix history</button>
        </section>}
        <div className="status-row">
          {data.kind === "movie"
            ? <FilmActions data={data} busy={busy} run={run} adopt={adopt} />
            : <WatchingButton data={data} busy={busy} run={run} adopt={adopt} />}
          <AvailabilityChip data={data} />
        </div>

        {local?.historyOnly && <p className="detail-note">Not in your library any more. It is kept here because you have watched it.</p>}
        {data.tagline && <p className="muted"><em>{data.tagline}</em></p>}
        {data.overview && <p className="detail-overview">{data.overview}</p>}
        <Facts data={{...data,awardTags:[...new Set([...data.awardTags,...(preview?.awardTags??[])])]}} />
        {tmdbKind && data.tmdbId && <CreditsPanel key={`${tmdbKind}-${data.tmdbId}`} kind={tmdbKind} id={data.tmdbId} />}

        {data.kind === "series" && local && data.episodes.length > 0 && <SeriesProgress item={local} episodes={data.episodes} busy={busy} run={run} />}
        {data.kind === "series" && !local && tmdbKind && data.tmdbId && data.date && new Date(data.date).getTime() < Date.now() && <section className="dialog-section">
          <h3>Your progress</h3>
          <p className="muted">Seen this already? Mark every aired episode watched (with no date) to keep your history complete.</p>
          <button className="button secondary" disabled={Boolean(busy)} onClick={() => void run("seen", async () => adopt((await markExternal("series", data.tmdbId!, data.title, "earlier")).item))}>Mark all aired episodes watched</button>
        </section>}
        {data.kind === "sport" && local && <SportProgress item={local} episodes={data.episodes} busy={busy} run={run} />}

        {data.viewingEntries.length > 0 && <details className="dialog-section plain">
          <summary>Imported viewing history ({data.viewingEntries.length})</summary>
          <ul className="viewing-list">{data.viewingEntries.map((entry, index) => <li key={index}><span>{formatDate(entry.watchedOn, true)}</span>{entry.title}</li>)}</ul>
        </details>}

        {data.request && data.requestServiceReady && tmdbKind && data.tmdbId && !(tmdbKind === "movie" && data.request.state === "in_library") && <RequestPanel data={data} tmdbKind={tmdbKind} busy={busy} run={run}
          onState={(request) => setData({ ...data, request })} />}

        {data.collection?.tmdbId && <CollectionStrip collection={data.collection as { name: string; tmdbId: number }} currentTmdbId={data.tmdbId} />}

        <footer className="dialog-footer">
          <div className="detail-links">
            {data.links.imdb && <a href={data.links.imdb} target="_blank" rel="noreferrer">IMDb <ExternalLink size={12} /></a>}
            {data.links.tmdb && <a href={data.links.tmdb} target="_blank" rel="noreferrer">TMDB <ExternalLink size={12} /></a>}
            <a href={data.links.wikipedia} target="_blank" rel="noreferrer">Wikipedia <ExternalLink size={12} /></a>
          </div>
          {tmdbKind && data.tmdbId && <button className="text-button" disabled={Boolean(busy)} onClick={() => void run("hide", async () => {
            const hidden = !data.hiddenFromDiscover;
            await send(`/titles/${tmdbKind}/${data.tmdbId}/hide`, "POST", { hidden });
            discoverChanged({ kind: tmdbKind, id: data.tmdbId!, hidden });
            setData({ ...data, hiddenFromDiscover: hidden });
            showToast({ message: hidden ? `${data.title} hidden from Discover` : `${data.title} can appear in Discover again` });
          })}><EyeOff size={14} />{data.hiddenFromDiscover ? "Show in Discover again" : "Hide from Discover"}</button>}
        </footer>
      </>}
    </div>
    {!inline && <ToastHost inDialog />}
  </>;
  return inline ? <section className="inline-title" aria-label={`Details for ${data?.title ?? preview?.title ?? "title"}`}>{content}</section>
    : <dialog ref={dialog} aria-label={data?.title ?? "Title details"} className="title-dialog" onCancel={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>{content}</dialog>;
}

function AvailabilityChip({ data }: { data: TitleDetails }) {
  if (data.kind === "sport") {
    const count = data.local?.inLibraryEpisodeCount ?? 0;
    return <Chip tone={count ? "good" : "neutral"}>{count ? `${count} ${count === 1 ? "session" : "sessions"} in library` : "Nothing in library yet"}</Chip>;
  }
  if (data.request) return <Chip tone={data.request.tone}>{data.request.label}</Chip>;
  if (data.local) return <Chip tone={data.local.inLibrary ? "good" : "neutral"}>{data.local.inLibrary ? "In library" : "Not in library"}</Chip>;
  return null;
}

function WatchingButton({ data, busy, run, adopt }: { data: TitleDetails; busy: string | null; run: Run; adopt: (item: LibraryItem | null) => void }) {
  const watching = data.local?.trackingStatus === "following";
  const noun = data.kind === "sport" ? "sport" : "show";
  const toggle = () => run("watching", async () => {
    const trackingStatus = watching ? "archived" : "following";
    const item = data.local
      ? await send<LibraryItem>(`/library/${data.local.id}`, "PATCH", { trackingStatus })
      : await send<LibraryItem>(`/titles/series/${data.tmdbId}/track`, "POST", { trackingStatus });
    adopt(item);
    historyChanged();
    showToast({ message: watching ? `Not watching ${data.title}. It is hidden from Home, the calendar and Library.` : `Watching ${data.title}` });
  });
  if (!data.local && !data.tmdbId) return null;
  return <button className={`button toggle ${watching ? "on" : ""}`} aria-pressed={watching} disabled={Boolean(busy)} onClick={() => void toggle()}
    title={watching ? `You are watching this ${noun}. Select to stop.` : undefined}>
    {watching ? <><Check size={16} />Watching</> : <><Plus size={16} />Watch this {noun}</>}
  </button>;
}

function FilmActions({ data, busy, run, adopt }: { data: TitleDetails; busy: string | null; run: Run; adopt: (item: LibraryItem | null) => void }) {
  const local = data.local;
  const watched = local?.watched ?? false;
  const released = Boolean(local?.inLibrary || (data.date && new Date(data.date).getTime() <= Date.now()));
  const want = local?.wantToWatch ?? false;
  const mark = (when: "today" | "earlier") => run(when, async () => {
    if (local) await markFilm(local, true, when);
    else adopt((await markExternal("movie", data.tmdbId!, data.title, when)).item);
  });
  const toggleWant = () => run("want", async () => {
    const item = local
      ? await send<LibraryItem>(`/library/${local.id}`, "PATCH", { wantToWatch: !want })
      : await send<LibraryItem>(`/titles/movie/${data.tmdbId}/track`, "POST", { wantToWatch: !want });
    adopt(item);
    historyChanged();
    showToast({ message: want ? `Removed from Want to watch` : `Added to Want to watch`, actionLabel: "Undo", onAction: async () => {
      await send(`/library/${item.id}`, "PATCH", { wantToWatch: want });
      historyChanged();
    } });
  });
  if (watched && local) return <div className="film-actions">
    <button className="button toggle on" aria-pressed="true" disabled={Boolean(busy)} onClick={() => void run("unwatch", () => markFilm(local, false))} title="Select to mark as not watched"><Check size={16} />Watched</button>
    <span className="muted small">{local.lastWatchedAt ? `on ${formatDate(local.lastWatchedAt, true)}` : "date unknown"}</span>
  </div>;
  return <div className="film-actions">
    {released && <>
      <button className="button primary" disabled={Boolean(busy)} onClick={() => void mark("today")}><Check size={16} />Watched today</button>
      <button className="button secondary" disabled={Boolean(busy)} onClick={() => void mark("earlier")} title="Mark watched without a date">Seen before</button>
    </>}
    <button className={`button toggle ${want ? "on" : ""}`} aria-pressed={want} disabled={Boolean(busy)} onClick={() => void toggleWant()}>
      {want ? <><BookmarkCheck size={16} />Want to watch</> : <><Bookmark size={16} />Want to watch</>}
    </button>
  </div>;
}

function Facts({ data }: { data: TitleDetails }) {
  const ratings = [
    data.tmdbRating && `TMDB ${data.tmdbRating.toFixed(1)}/10`,
    data.ratings.imdb && `IMDb ${data.ratings.imdb}`,
    data.ratings.rottenTomatoes && `Rotten Tomatoes ${data.ratings.rottenTomatoes}`,
    data.ratings.metacritic && `Metacritic ${data.ratings.metacritic.replace("/100", "")}`,
  ].filter(Boolean);
  const releases = data.releaseDates && [
    data.releaseDates.cinema && `In cinemas ${formatDate(data.releaseDates.cinema, true)}`,
    data.releaseDates.digital && `To stream or buy ${formatDate(data.releaseDates.digital, true)}`,
    data.releaseDates.physical && `On disc ${formatDate(data.releaseDates.physical, true)}`,
  ].filter(Boolean);
  const rows: Array<[string, ReactNode]> = [];
  if (data.awardTags.length || data.awardsText) rows.push(["Awards", <>{data.awardTags.map((tag) => <Chip key={tag} tone="info" className="small">{tag}</Chip>)}{data.awardsText && <span className="muted"> {data.awardsText}</span>}</>]);
  if (data.runtime) rows.push(["Runtime", `${Math.ceil(data.runtime)} min${data.kind === "series" ? " per episode" : ""}`]);
  if (data.originalLanguage) rows.push(["Language", data.originalLanguage]);
  if (data.countries.length) rows.push(["Country", data.countries.join(", ")]);
  if (data.productionCompanies.length) rows.push(["Production", data.productionCompanies.join(", ")]);
  if (ratings.length) rows.push(["Ratings", ratings.join(" · ")]);
  if (releases?.length) rows.push(["Release", releases.join(" · ")]);
  // "Netflix Standard with Ads" is just Netflix.
  const providers = data.streamingProviders.filter((name) => !data.streamingProviders.some((other) => other !== name && name.startsWith(other)));
  if (providers.length) rows.push(["Streaming", providers.join(", ")]);

  if (!rows.length) return null;
  return <dl className="facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function progressSentence(item: LibraryItem) {
  const { airedEpisodeCount: aired, watchedEpisodeCount: watched, upcomingEpisodeCount: upcoming } = item;
  const next = item.nextEpisode?.airDate;
  const more = upcoming ? ` · ${upcoming} more announced${next ? `, next ${formatDate(next)}` : ""}` : "";
  if (!aired) return upcoming ? `${upcoming} episodes announced${next ? `, starting ${formatDate(next)}` : ""}` : "No episodes listed yet";
  if (watched === aired) return `All ${aired} aired episodes watched${more}`;
  if (!watched) return `${aired} aired episodes · none watched yet${more}`;
  return `${watched} of ${aired} aired episodes watched${more}`;
}

function groupSeasons(episodes: EpisodeSummary[]) {
  const seasons = new Map<number, EpisodeSummary[]>();
  for (const episode of episodes) seasons.set(episode.seasonNumber, [...(seasons.get(episode.seasonNumber) ?? []), episode]);
  // Specials last.
  return [...seasons.entries()].sort(([a], [b]) => (a === 0 ? 1e6 : a) - (b === 0 ? 1e6 : b));
}

function useOpenSet(initial: () => Array<string | number>) {
  const [open, setOpen] = useState<Set<string | number>>(() => new Set(initial()));
  const toggle = (key: string | number, value: boolean) => setOpen((current) => {
    const next = new Set(current);
    if (value) next.add(key); else next.delete(key);
    return next;
  });
  return [open, toggle] as const;
}

function SeriesProgress({ item, episodes, busy, run }: { item: LibraryItem; episodes: EpisodeSummary[]; busy: string | null; run: Run }) {
  const seasons = useMemo(() => groupSeasons(episodes), [episodes]);
  const [open, toggleOpen] = useOpenSet(() => [item.nextToWatch?.seasonNumber ?? item.nextEpisode?.seasonNumber ?? seasons.at(-1)?.[0] ?? 1]);
  const percent = item.airedEpisodeCount ? Math.round((item.watchedEpisodeCount / item.airedEpisodeCount) * 100) : 0;
  return <section className="dialog-section">
    <h3>Your progress</h3>
    <p>{progressSentence(item)}</p>
    {item.airedEpisodeCount > 0 && <div className="progress large" aria-hidden="true"><span style={{ width: `${percent}%` }} /></div>}
    <div className="action-row">
      {item.watchedEpisodeCount < item.airedEpisodeCount && <button className="button secondary" disabled={Boolean(busy)} onClick={() => void run("all", () => markEpisodes(item, { type: "aired" }, true))}><Check size={15} />Mark all aired episodes watched</button>}
      {item.watchedEpisodeCount > 0 && <button className="text-button" disabled={Boolean(busy)} onClick={() => void run("none", () => markEpisodes(item, { type: "aired" }, false))}><RotateCcw size={13} />Mark all as not watched</button>}
    </div>
    <p className="muted small">Marking several episodes at once records them as watched at some point in the past. Ticking a single episode records it as watched today.</p>
    <div className="seasons">
      {seasons.map(([number, list]) => {
        const aired = list.filter((episode) => canWatch(episode));
        const watched = aired.filter((episode) => episode.watched).length;
        const toCome = list.length - aired.length;
        const isOpen = open.has(number);
        return <div key={number} className={`season ${isOpen ? "open" : ""}`}>
          <button className="season-head" aria-expanded={isOpen} onClick={() => toggleOpen(number, !isOpen)}>
            <strong>{number === 0 ? "Specials" : `Season ${number}`}</strong>
            <span>{aired.length ? `${watched} of ${aired.length} watched` : "Not aired yet"}{toCome ? ` · ${toCome} to come` : ""}</span>
            {aired.length > 0 && watched === aired.length && <Check size={15} className="season-done" />}
            <ChevronDown size={16} className="chevron" />
          </button>
          {isOpen && <div className="season-body">
            {aired.length > 0 && <div className="action-row">
              {watched < aired.length
                ? <button className="button secondary small" disabled={Boolean(busy)} onClick={() => void run(`season-${number}`, () => markEpisodes(item, { type: "season", season: number }, true))}>Mark season watched</button>
                : <button className="button secondary small" disabled={Boolean(busy)} onClick={() => void run(`season-${number}`, () => markEpisodes(item, { type: "season", season: number }, false))}>Mark season not watched</button>}
            </div>}
            {list.map((episode) => <EpisodeRow key={episode.id} episode={episode} label={episode.episodeNumber > 999 ? "Special" : `${episode.episodeNumber}`} title={episode.title} busy={busy} run={run} />)}
          </div>}
        </div>;
      })}
    </div>
  </section>;
}

function EpisodeRow({ episode, label, title, busy, run, sport = false }: { episode: EpisodeSummary; label: string; title: string; busy: string | null; run: Run; sport?: boolean }) {
  const watchable = canWatch(episode);
  const aired = hasAired(episode);
  const when = episode.airTimestamp ?? episode.airDate;
  const notes = [
    when ? `${aired ? "" : sport ? "" : "Airs "}${formatDate(when)}${sport && formatTime(episode.airTimestamp) ? ` ${formatTime(episode.airTimestamp)}` : ""}` : "Date TBA",
    episode.watched && (episode.watchedAt ? `watched ${formatDate(episode.watchedAt)}` : "watched"),
    aired && !episode.inLibrary && !episode.watched && "not in library",
  ].filter(Boolean);
  return <div className={`episode ${episode.watched ? "watched" : ""} ${watchable ? "" : "future"}`}>
    {watchable
      ? <button className={`check ${episode.watched ? "on" : ""}`} aria-pressed={episode.watched} disabled={busy === `episode-${episode.id}`}
        aria-label={`${episode.watched ? "Mark not watched" : "Mark watched"}: ${sport ? title : `${episodeCode(episode)} ${title}`}`}
        onClick={() => void run(`episode-${episode.id}`, () => markEpisode(episode, !episode.watched, sport))}><Check size={15} /></button>
      : <span className="check placeholder" aria-hidden="true" />}
    <div>
      <strong><span className="episode-number">{label}</span>{title}</strong>
      <small>{notes.join(" · ")}</small>
      {!sport && <EpisodeInformation id={episode.id} watched={episode.watched} overview={episode.overview} />}
    </div>
  </div>;
}

function SportProgress({ item, episodes, busy, run }: { item: LibraryItem; episodes: EpisodeSummary[]; busy: string | null; run: Run }) {
  const seasons = useMemo(() => {
    const result = new Map<number, Map<string, EpisodeSummary[]>>();
    for (const episode of episodes) {
      const rounds = result.get(episode.seasonNumber) ?? new Map<string, EpisodeSummary[]>();
      const round = episode.roundName ?? episode.title;
      rounds.set(round, [...(rounds.get(round) ?? []), episode]);
      result.set(episode.seasonNumber, rounds);
    }
    return [...result.entries()].sort(([a], [b]) => b - a);
  }, [episodes]);
  const nextRound = item.nextEpisode?.roundName;
  const [open, toggleOpen] = useOpenSet(() => [
    item.nextEpisode?.seasonNumber ?? seasons[0]?.[0] ?? 0,
    ...(nextRound ? [`round-${nextRound}`] : []),
    // Downloaded sessions you haven't watched yet, and their season.
    ...episodes.filter((episode) => episode.inLibrary && !episode.watched).flatMap((episode) => [episode.seasonNumber, `round-${episode.roundName}`]),
  ]);
  if (!episodes.length) return <section className="dialog-section"><h3>Events</h3><p className="muted">No events yet. They appear after the next sync with the sport service.</p></section>;
  return <section className="dialog-section">
    <h3>Events</h3>
    <div className="seasons">
      {seasons.map(([season, rounds]) => {
        const isOpen = open.has(season);
        return <div key={season} className={`season ${isOpen ? "open" : ""}`}>
          <button className="season-head" aria-expanded={isOpen} onClick={() => toggleOpen(season, !isOpen)}>
            <strong>{season}</strong><span>{rounds.size} {rounds.size === 1 ? "event" : "events"}</span><ChevronDown size={16} className="chevron" />
          </button>
          {isOpen && <div className="season-body">{[...rounds.entries()].map(([round, sessions]) => {
            const watchable = sessions.filter((session) => canWatch(session));
            const allWatched = watchable.length > 0 && watchable.every((session) => session.watched);
            const first = sessions[0];
            const roundOpen = open.has(`round-${round}`);
            const inLibrary = sessions.filter((session) => session.inLibrary).length;
            return <div key={round} className="round">
              <button className="round-head" aria-expanded={roundOpen} onClick={() => toggleOpen(`round-${round}`, !roundOpen)}>
                <strong>{round}</strong>
                <span>{[formatDate(first.airTimestamp ?? first.airDate), first.venue, inLibrary ? `${inLibrary} in library` : null].filter(Boolean).join(" · ")}</span>
                {allWatched && <Check size={15} className="season-done" />}
                <ChevronDown size={16} className="chevron" />
              </button>
              {roundOpen && <div className="round-body">
                {watchable.length > 0 && <div className="action-row">
                  <button className="button secondary small" disabled={Boolean(busy)} onClick={() => void run(`round-${round}`, () => markEpisodes(item, { type: "round", season, round }, !allWatched))}>
                    {allWatched ? "Mark weekend not watched" : "Mark weekend watched"}</button>
                </div>}
                {sessions.map((session) => <EpisodeRow key={session.id} episode={session} label="" title={session.sessionName ?? session.title} busy={busy} run={run} sport />)}
              </div>}
            </div>;
          })}</div>}
        </div>;
      })}
    </div>
  </section>;
}

const seasonStatus: Record<SeasonAvailability["status"], string> = {
  in_library: "In library", airing: "Airing", partial: "Partly in library", requested: "Requested", missing: "Not in library", upcoming: "Coming soon",
};

function RequestPanel({ data, tmdbKind, busy, run, onState }: {
  data: TitleDetails; tmdbKind: "series" | "movie"; busy: string | null; run: Run; onState: (state: RequestState) => void;
}) {
  const request = data.request!;
  const tmdbId = data.tmdbId!;
  const [confirming, setConfirming] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [chosen, setChosen] = useState<number[]>([]);
  const requestable = request.seasons.filter((season) => season.requestable);

  const submit = (seasons?: number[]) => run("request", async () => {
    const { state } = await send<{ state: RequestState }>("/requests", "POST", { kind: tmdbKind, tmdbId, ...(tmdbKind === "series" ? { seasons } : {}) });
    onState(state);
    setChosen([]);
    discoverChanged({ kind: tmdbKind, id: tmdbId, availability: "requested" });
    historyChanged();
    showToast({ message: `${data.title}: ${state.label.toLowerCase()}` });
  });
  const retry = () => run("retry", async () => {
    const { state } = await send<{ state: RequestState }>("/requests/retry", "POST", { kind: tmdbKind, tmdbId });
    onState(state);
    historyChanged();
  });
  const cancel = () => run("cancel", async () => {
    const result = await send<{ state: RequestState; warnings: string[] }>("/requests/cancel", "POST", { kind: tmdbKind, tmdbId });
    onState(result.state);
    setWarnings(result.warnings);
    setConfirming(false);
    discoverChanged({ kind: tmdbKind, id: tmdbId, availability: result.state.state === "in_library" ? "in_library" : null });
    historyChanged();
    showToast({ message: `Request for ${data.title} cancelled` });
  });

  return <section className="dialog-section request-panel">
    <h3>Library & requests</h3>
    <div className="request-status">
      <Chip tone={request.tone}>{request.label}</Chip>
      {request.detail && <p>{request.detail}</p>}
    </div>
    {warnings.map((warning) => <p key={warning} className="detail-note">{warning}</p>)}
    {confirming
      ? <div className="confirm-box" role="alertdialog" aria-label="Cancel request">
        <p>Cancel this request? Downloads stop and it will not be fetched again. Anything already in your library is kept.</p>
        <div className="action-row">
          <button className="button danger" disabled={Boolean(busy)} onClick={() => void cancel()}>Cancel request</button>
          <button className="button secondary" disabled={Boolean(busy)} onClick={() => setConfirming(false)}>Keep it</button>
        </div>
      </div>
      : (request.primary || request.canCancel) && <div className="action-row">
        {request.primary && <button className="button primary" disabled={Boolean(busy)} onClick={() => void (request.primary!.type === "retry" ? retry() : submit(request.primary!.seasons))}>
          {busy === "request" || busy === "retry" ? "Sending…" : request.primary.label}</button>}
        {request.canCancel && <button className="button secondary" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>Cancel request</button>}
      </div>}
    {tmdbKind === "series" && request.seasons.length > 0 && <details className="choose-seasons">
      <summary>{requestable.length ? "Choose seasons" : "Seasons"}</summary>
      <div className="season-options">{request.seasons.map((season) => <label key={season.number} className={season.requestable ? "" : "disabled"}>
        <input type="checkbox" disabled={!season.requestable} checked={chosen.includes(season.number)}
          onChange={(event) => setChosen(event.target.checked ? [...chosen, season.number] : chosen.filter((number) => number !== season.number))} />
        <span>{season.name}</span><small>{seasonStatus[season.status]}{season.status === "airing" || season.status === "partial" ? ` · ${season.inLibraryCount} of ${season.airedCount}` : ""}</small>
      </label>)}</div>
      {requestable.length > 0 && <button className="button secondary small" disabled={Boolean(busy) || !chosen.length} onClick={() => void submit(chosen)}>
        Request {chosen.length ? `${chosen.length} ${chosen.length === 1 ? "season" : "seasons"}` : "seasons"}</button>}
    </details>}
    {tmdbKind === "series" && data.local && data.local.trackingStatus === "following" && <div className="auto-toggle">
      <Toggle checked={data.local.autoRequest} disabled={Boolean(busy)} label="Get new episodes automatically"
        onChange={(value) => void run("auto", async () => { await send(`/library/${data.local!.id}`, "PATCH", { autoRequest: value }); historyChanged(); })} />
      <small className="muted">New and missing seasons are requested for you while automatic requests are on in Settings.</small>
    </div>}
    {data.links.manage && (request.canCancel || request.state === "failed") && <a className="text-button" href={data.links.manage} target="_blank" rel="noreferrer">Manage request <ExternalLink size={12} /></a>}
  </section>;
}

function CollectionStrip({ collection, currentTmdbId }: { collection: { name: string; tmdbId: number }; currentTmdbId: number | null }) {
  const [details, setDetails] = useState<CollectionDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true);
    try { setDetails(await api<CollectionDetails>(`/collections/${collection.tmdbId}`)); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setLoading(false); }
  };
  return <section className="dialog-section">
    <div className="section-row"><h3>{collection.name}</h3>
      {!details && <button className="text-button" disabled={loading} onClick={() => void load()}>{loading ? "Loading…" : "Show the films"}</button>}</div>
    {error && <InlineError message={error} />}
    {details && <MediaGrid items={details.parts.filter(part=>part.id!==currentTmdbId)}/>}
  </section>;
}

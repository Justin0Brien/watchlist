import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  Archive,
  CalendarDays,
  Check,
  ChevronRight,
  CirclePause,
  Clock3,
  Compass,
  Eye,
  Film,
  Home,
  LibraryBig,
  LoaderCircle,
  LockKeyhole,
  Menu,
  Play,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Tv,
  X,
} from "lucide-react";
import { api, ApiError } from "./api";
import { hasAired } from "../shared/media";
import { TitleDialog } from "./TitleDialog";
import { IntegrationSettings, NetflixHistory } from "./History";
import type {
  DashboardData,
  DiscoveryData,
  DiscoveryItem,
  EpisodeSummary,
  JellyfinTestResult,
  LibraryItem,
  MediaKind,
  PublicSettings,
  TrackingStatus,
} from "../shared/types";

type Bootstrap = { settings: PublicSettings; dashboard: DashboardData };
type AuthState = { authenticated: boolean; enabled: boolean };

function usePath() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  const navigate = useCallback((next: string) => {
    window.history.pushState({}, "", next);
    setPath(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);
  return [path, navigate] as const;
}

function Link({ to, navigate, children, className = "" }: {
  to: string;
  navigate: (path: string) => void;
  children: ReactNode;
  className?: string;
}) {
  return <a className={className} href={to} aria-label={to === "/settings" ? "Settings" : undefined} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    navigate(to);
  }}>{children}</a>;
}

export function App() {
  const [path, navigate] = usePath();
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const authState = await api<AuthState>("/auth/status");
      setAuth(authState);
      if (authState.authenticated) setBootstrap(await api<Bootstrap>("/bootstrap"));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Watchlist could not start");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (error) return <FatalState message={error} onRetry={() => { setError(null); void load(); }} />;
  if (!auth) return <LoadingScreen />;
  if (!auth.authenticated) return <LoginScreen onLogin={() => { setAuth({ ...auth, authenticated: true }); void load(); }} />;
  if (!bootstrap) return <LoadingScreen />;
  if (!bootstrap.settings.configured && bootstrap.dashboard.stats.libraryItems === 0) {
    return <Onboarding onComplete={(settings) => {
      setBootstrap({ ...bootstrap, settings });
      navigate("/");
    }} />;
  }

  return (
    <Shell path={path} navigate={navigate}>
      {path === "/library" ? <LibraryPage />
        : path === "/calendar" ? <CalendarPage />
          : path === "/discover" ? <DiscoverPage navigate={navigate} />
            : path === "/settings" ? <SettingsPage initial={bootstrap.settings} onSave={(settings) => setBootstrap({ ...bootstrap, settings })} />
              : <DashboardPage initial={bootstrap.dashboard} navigate={navigate} />}
    </Shell>
  );
}

function Brand() {
  return <div className="brand"><span className="brand-mark"><Play fill="currentColor" size={17} /></span><span>Watchlist</span></div>;
}

const navigation = [
  ["/", "Home", Home],
  ["/calendar", "Calendar", CalendarDays],
  ["/library", "Library", LibraryBig],
  ["/discover", "Discover", Compass],
] as const;

function Shell({ path, navigate, children }: { path: string; navigate: (path: string) => void; children: ReactNode }) {
  const [mobileMenu, setMobileMenu] = useState(false);
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? "open" : ""}`}>
        <div className="sidebar-head"><Brand /><button className="icon-button close-menu" onClick={() => setMobileMenu(false)} aria-label="Close menu"><X /></button></div>
        <nav className="main-nav">
          {navigation.map(([href, label, Icon]) => <Link key={href} to={href} navigate={(next) => { navigate(next); setMobileMenu(false); }} className={path === href ? "active" : ""}><Icon size={20} /><span>{label}</span></Link>)}
        </nav>
        <div className="sidebar-spacer" />
        <Link to="/settings" navigate={navigate} className={`settings-link ${path === "/settings" ? "active" : ""}`}><Settings size={20} /><span>Settings</span></Link>
      </aside>
      {mobileMenu && <button className="scrim" onClick={() => setMobileMenu(false)} aria-label="Close menu" />}
      <div className="main-column">
        <header className="topbar">
          <button className="icon-button menu-button" onClick={() => setMobileMenu(true)} aria-label="Open menu"><Menu /></button>
          <div className="mobile-brand">{navigation.find(([href]) => href === path)?.[1] || "Settings"}</div>
          <div className="topbar-right"><Link to="/settings" navigate={navigate} className="avatar" aria-label="Settings"><Settings size={17} /></Link></div>
        </header>
        <main>{children}</main>
      </div>
      <nav className="bottom-nav">
        {navigation.map(([href, label, Icon]) => <Link key={href} to={href} navigate={navigate} className={path === href ? "active" : ""}><Icon size={20} /><span>{label}</span></Link>)}
      </nav>
    </div>
  );
}

function PageHeader({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) {
  return <header className="page-header"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1>{description && <p className="page-description">{description}</p>}</div>{action}</header>;
}

function DashboardPage({ initial, navigate }: { initial: DashboardData; navigate: (path: string) => void }) {
  const [data, setData] = useState(initial);
  const [syncing, setSyncing] = useState(initial.lastSync?.status === "running");
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () => { void api<DashboardData>("/dashboard").then(setData); };
    window.addEventListener("watchlist-history-changed", refresh);
    return () => window.removeEventListener("watchlist-history-changed", refresh);
  }, []);

  useEffect(() => {
    if (!syncing) return;
    const timer = window.setInterval(() => {
      void api<{ syncing: boolean }>("/sync/status").then(async status => {
        if (!status.syncing) {
          setData(await api<DashboardData>("/dashboard"));
          setSyncing(false);
        }
      }).catch(reason => { setNotice(reason.message); setSyncing(false); });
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
      setNotice(syncError instanceof Error ? syncError.message : "Sync failed to start");
      setSyncing(false);
    }
  };

  return <div className="page dashboard-page">
    <div className="home-tools"><span>{data.stats.nextSevenDays} this week · {data.stats.following} following</span><button className="text-button" onClick={sync} disabled={syncing}><RefreshCw size={14} className={syncing ? "spin" : ""} />{syncing ? "Syncing" : "Sync"}</button></div>
    {notice && <div className="inline-notice">{notice}</div>}

    <SectionHeading title="Coming up" subtitle={data.upcoming.length ? "Your followed shows, in air-date order" : "Nothing scheduled yet"} onView={() => navigate("/calendar")} />
    {data.upcoming.length ? <div className="agenda-strip">{data.upcoming.slice(0, 6).map((episode) => <AgendaCard key={episode.id} episode={episode} />)}</div> : <EmptyState icon={<CalendarDays />} title="Your calendar is clear" text="Run a Jellyfin sync to match your shows with their next broadcast dates." />}

    {data.continueWatching.length > 0 && <>
      <SectionHeading title="Continue watching" subtitle="Picked up from Jellyfin" onView={() => navigate("/library")} />
      <div className="media-row">{data.continueWatching.map((item) => <MediaCard key={item.id} item={item} compact />)}</div>
    </>}

    <div className="dashboard-split">
      <section>
        <SectionHeading title="Recently watched" subtitle="Your durable local history" />
        {data.recentlyWatched.length ? <div className="recent-list">{data.recentlyWatched.slice(0, 5).map((item) => <RecentItem key={item.id} item={item} />)}</div> : <EmptyState icon={<Eye />} title="No history yet" text="Watched films and episodes will appear here after your first sync." />}
      </section>
    </div>
    <SyncFooter lastSync={data.lastSync} />
  </div>;
}

function Stat({ icon, value, label, tone }: { icon: ReactNode; value: number; label: string; tone: string }) {
  return <article className="stat-card"><span className={`stat-icon ${tone}`}>{icon}</span><div><strong>{value}</strong><span>{label}</span></div></article>;
}

function SectionHeading({ title, subtitle, onView }: { title: string; subtitle?: string; onView?: () => void }) {
  return <div className="section-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{onView && <button className="text-button" onClick={onView}>View all <ChevronRight size={16} /></button>}</div>;
}

function AgendaCard({ episode }: { episode: DashboardData["upcoming"][number] }) {
  const [open, setOpen] = useState(false);
  const date = episode.airTimestamp ? new Date(episode.airTimestamp) : episode.airDate ? new Date(`${episode.airDate}T12:00:00`) : null;
  const label = date ? date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : "TBA";
  const relative = date ? relativeDate(date) : "Date to be announced";
  return <article className="agenda-card">
    <div className="agenda-date"><span>{relative}</span><strong>{label}</strong></div>
    <Poster item={{ title: episode.show.title, imageUrl: episode.show.imageUrl }} />
    <div className="agenda-copy"><p className="kicker">S{episode.seasonNumber} E{episode.episodeNumber}</p><button className="title-button" onClick={() => setOpen(true)}>{episode.show.title}</button><p>{episode.title}</p>{date && <span className="air-time"><Clock3 size={14} />{date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>}</div>
    {open && <TitleDialog kind="series" id={episode.show.id} library onClose={() => setOpen(false)} />}
  </article>;
}

function MediaCard({ item, compact = false, children }: { item: LibraryItem; compact?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <article className={`media-card ${compact ? "compact" : ""}`}>
    <button className="poster-wrap poster-button" onClick={() => setOpen(true)} aria-label={`Details for ${item.title}`}><Poster item={item} />{item.communityRating && <span className="rating">★ {item.communityRating.toFixed(1)}</span>}{item.missingFromJellyfin && <span className="missing-badge">History only</span>}</button>
    <div className="media-copy"><p className="kicker">{item.kind === "series" ? [item.network, item.year].filter(Boolean).join(" · ") : item.year}</p><h3>{item.title}</h3>
      {item.kind === "series" && item.episodeCount > 0 && <div className="progress-row"><div className="progress"><span style={{ width: `${item.progressPercent}%` }} /></div><small>{item.watchedEpisodeCount}/{item.episodeCount}</small></div>}
      {item.nextEpisode && <p className="next-line">Next · {formatDate(item.nextEpisode.airTimestamp ?? item.nextEpisode.airDate)}</p>}
      {children}
      {item.importedViewingCount > 0 && <p className="next-line">{item.importedViewingCount} Netflix entries</p>}
      {item.seriesStatus && <p className="next-line">{item.seriesStatus}</p>}
    </div>
    {open && <TitleDialog kind={item.kind} id={item.id} library onClose={() => setOpen(false)} />}
  </article>;
}

function RecentItem({ item }: { item: LibraryItem }) {
  return <article className="recent-item"><Poster item={item} /><div><p className="kicker">{item.kind === "series" ? "Series" : "Film"}</p><h3>{item.title}</h3><p>{item.lastWatchedAt ? `Watched ${relativeDate(new Date(item.lastWatchedAt))}` : "Watched"}</p></div><span className="watched-check"><Check size={16} /></span></article>;
}

function Poster({ item }: { item: { title: string; imageUrl: string | null } }) {
  const hue = [...item.title].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 360;
  return item.imageUrl ? <img className="poster" src={item.imageUrl} alt="" loading="lazy" /> : <div className="poster placeholder" style={{ "--poster-hue": hue } as React.CSSProperties}><span>{item.title.slice(0, 1)}</span></div>;
}

function LibraryPage() {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | MediaKind>("all");
  const [status, setStatus] = useState<"all" | TrackingStatus>("all");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () => { void api<LibraryItem[]>("/library").then(setItems).catch((reason) => setError(reason.message)); };
    refresh(); window.addEventListener("watchlist-history-changed", refresh);
    return () => window.removeEventListener("watchlist-history-changed", refresh);
  }, []);
  const filtered = useMemo(() => (items ?? []).filter((item) =>
    (kind === "all" || item.kind === kind) &&
    (status === "all" || (status === "archived" ? item.trackingStatus !== "following" : item.trackingStatus === status)) &&
    (!query || item.title.toLowerCase().includes(query.toLowerCase()))), [items, query, kind, status]);

  const markWatched = async (item: LibraryItem) => {
    try {
      const updated = await api<LibraryItem>(`/library/${item.id}`, { method: "PATCH", body: JSON.stringify({ watched: true }) });
      setItems(current => current?.map(entry => entry.id === updated.id ? updated : entry) ?? null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save"); }
  };
  const changeStatus = async (item: LibraryItem, trackingStatus: TrackingStatus) => {
    const updated = await api<LibraryItem>(`/library/${item.id}`, { method: "PATCH", body: JSON.stringify({ trackingStatus }) });
    setItems((current) => current?.map((entry) => entry.id === updated.id ? updated : entry) ?? null);
  };

  return <div className="page">

    <div className="toolbar">
      <label className="search-box"><Search size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search your library" /></label>
      <div className="segmented">{(["all", "series", "movie"] as const).map((value) => <button key={value} className={kind === value ? "active" : ""} onClick={() => setKind(value)}>{value === "all" ? "All" : value === "series" ? "TV" : "Films"}</button>)}</div>
      <label className="select-control"><SlidersHorizontal size={17} /><select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="all">Any status</option><option value="following">Following</option><option value="archived">Not interested</option></select></label>
    </div>
    {error ? <InlineError message={error} /> : !items ? <LoadingBlock /> : <>
      <p className="result-count">{filtered.length} {filtered.length === 1 ? "title" : "titles"}</p>
      {filtered.length ? <div className="library-grid">{filtered.map((item) => <MediaCard key={item.id} item={item}><label className={`status-select ${item.trackingStatus}`}><StatusIcon status={item.trackingStatus} /><select value={item.trackingStatus === "following" ? "following" : "archived"} onChange={(event) => void changeStatus(item, event.target.value as TrackingStatus)} aria-label={`Tracking status for ${item.title}`}><option value="following">Following</option><option value="archived">Not interested</option></select></label>{(item.kind === "series" || (item.premiereDate && new Date(item.premiereDate).getTime() <= Date.now())) && <button className="watched-button" onClick={() => void markWatched(item)}><Check size={13} />{item.kind === "series" ? "All aired watched" : item.watched ? "Watched" : "Mark watched"}</button>}</MediaCard>)}</div> : <EmptyState icon={<Search />} title="No matches" text="Try a different title or filter." />}
    </>}
  </div>;
}

function StatusIcon({ status }: { status: TrackingStatus }) {
  return status === "following" ? <Eye size={14} /> : status === "paused" ? <CirclePause size={14} /> : <Archive size={14} />;
}

function CalendarPage() {
  const [episodes, setEpisodes] = useState<Array<EpisodeSummary & { show: { id: number; title: string; imageUrl: string | null } }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<typeof episodes>("/calendar").then(setEpisodes).catch((reason) => setError(reason.message)); }, []);
  const grouped = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof episodes>>();
    for (const episode of episodes ?? []) {
      const key = episode.airDate ?? "TBA";
      groups.set(key, [...(groups.get(key) ?? []), episode]);
    }
    return [...groups.entries()];
  }, [episodes]);
  const toggle = async (episode: NonNullable<typeof episodes>[number]) => {
    const updated = await api<EpisodeSummary>(`/episodes/${episode.id}`, { method: "PATCH", body: JSON.stringify({ watched: !episode.watched }) });
    setEpisodes((current) => current?.map((item) => item.id === episode.id ? { ...item, ...updated } : item) ?? null);
  };
  return <div className="page calendar-page">
    {error ? <InlineError message={error} /> : !episodes ? <LoadingBlock /> : grouped.length ? <div className="calendar-list">{grouped.map(([date, dayEpisodes]) => <section className="calendar-day" key={date}><div className="calendar-date"><strong>{date === "TBA" ? "TBA" : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: "2-digit" })}</strong><span>{date === "TBA" ? "Date pending" : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long" })}</span></div><div className="day-episodes">{dayEpisodes.map((episode) => <article className={`episode-row ${episode.watched ? "watched" : ""}`} key={episode.id}><Poster item={episode.show} /><div className="episode-copy"><p className="kicker">{episode.show.title} · S{episode.seasonNumber} E{episode.episodeNumber}</p><h3>{episode.title}</h3><p>{episode.overview}</p></div><div className="episode-meta"><span>{episode.airTimestamp ? new Date(episode.airTimestamp).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "Time TBA"}</span>{hasAired(episode) && <button className="watch-toggle" onClick={() => void toggle(episode).catch(reason => setError(reason.message))}><Check size={16} />{episode.watched ? "Watched" : "Mark watched"}</button>}</div></article>)}</div></section>)}</div> : <EmptyState icon={<CalendarDays />} title="No upcoming episodes" text="Follow a show in your library or run a sync to refresh broadcast dates." />}
  </div>;
}

function DiscoverPage({ navigate }: { navigate: (path: string) => void }) {
  const [data, setData] = useState<DiscoveryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DiscoveryItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const search = async (event: FormEvent) => {
    event.preventDefault(); if (!query.trim()) { setResults(null); return; }
    setSearching(true); setSearchError("");
    try { setResults(await api<DiscoveryItem[]>(`/search?q=${encodeURIComponent(query.trim())}`)); }
    catch (reason) { setSearchError((reason as Error).message); }
    finally { setSearching(false); }
  };
  useEffect(() => { api<DiscoveryData>("/discover").then(setData).catch((reason) => setError(reason.message)); }, []);
  if (error) return <div className="page"><PageHeader title="Discover" /><InlineError message={error} /></div>;
  if (!data) return <div className="page"><PageHeader title="Discover" /><LoadingBlock /></div>;
  return <div className="page">
    {data.providerReady && <form className="discover-search" onSubmit={event => void search(event)}><label className="search-box"><Search size={18} /><input aria-label="Search TV and films" placeholder="Search TV and films" value={query} onChange={event => setQuery(event.target.value)} /></label><button className="button secondary" disabled={searching}>{searching ? "Searching…" : "Search"}</button></form>}
    {searchError && <p role="alert">{searchError}</p>}
    {results && <><button className="text-button" onClick={() => {setResults(null);setQuery("");}}>Clear search</button>{results.length ? <DiscoverySection title="Search results" items={results} /> : <p>No titles found.</p>}</>}
    {!data.providerReady ? <section className="provider-cta"><span><Sparkles /></span><div><p className="eyebrow">Optional connection</p><h2>Connect discovery</h2><p>Connect Seerr or add a TMDB read token in Settings to enable discovery.</p><button className="button primary" onClick={() => navigate("/settings")}>Open settings</button></div></section> : <>
      <DiscoverySection title="TV trending now" items={data.trendingShows} />
      <DiscoverySection title="New series coming soon" items={data.upcomingShows} />
      <DiscoverySection title="Films trending now" items={data.trendingMovies} />
      <DiscoverySection title="Upcoming films" items={data.upcomingMovies} />
      <p className="attribution">Discovery data and images provided by TMDB. Watchlist is not endorsed or certified by TMDB.</p>
    </>}
  </div>;
}

function DiscoverySection({ title, items }: { title: string; items: DiscoveryItem[] }) {
  const [selected, setSelected] = useState<DiscoveryItem | null>(null);
  return <section><SectionHeading title={title} /><div className="discovery-row">{items.map((item) => <button className="discovery-card" aria-label={`Details for ${item.title}`} key={`${item.kind}-${item.id}`} onClick={() => setSelected(item)}><Poster item={item} /><div><p className="kicker">{item.date ? formatDate(item.date) : "Date TBA"}{item.rating ? ` · ★ ${item.rating}` : ""}</p><h3>{item.title}</h3>{item.availability && <p className="discovery-availability">{item.availability}</p>}<p>{item.overview}</p></div></button>)}</div>{selected && <TitleDialog kind={selected.kind} id={selected.id} onClose={() => setSelected(null)} />}</section>;
}

function Onboarding({ onComplete }: { onComplete: (settings: PublicSettings) => void }) {
  const [url, setUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [userId, setUserId] = useState("");
  const [users, setUsers] = useState<Array<{ id: string; name: string }>>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true); setMessage(null);
    try {
      const result = await api<JellyfinTestResult>("/settings/test-jellyfin", { method: "POST", body: JSON.stringify({ url, apiKey }) });
      setUsers(result.users ?? []); setUserId(result.users?.[0]?.id ?? ""); setMessage(`Connected to ${result.serverName} ${result.serverVersion}`);
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Connection failed"); }
    finally { setBusy(false); }
  };
  const finish = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      const settings = await api<PublicSettings>("/settings", { method: "PUT", body: JSON.stringify({ jellyfinUrl: url, jellyfinUserId: userId, jellyfinApiKey: apiKey, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London", country: "GB", syncIntervalHours: 6 }) });
      await api("/sync", { method: "POST" }); onComplete(settings);
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Setup failed"); }
    finally { setBusy(false); }
  };
  return <div className="onboarding"><div className="onboarding-brand"><Brand /><span>Private. Durable. Yours.</span></div><div className="onboarding-grid"><section className="onboarding-intro"><p className="eyebrow">Welcome to Watchlist</p><h1>Never lose your place again.</h1><p>Connect Jellyfin once. Watchlist copies your viewing history into its own private database, then keeps upcoming episodes within reach.</p><div className="setup-benefits"><span><Check /> History that survives library changes</span><span><Check /> No third-party tracking account</span><span><Check /> Broadcast dates from public metadata</span></div></section><form className="setup-card" onSubmit={finish}><span className="step-pill">Step 1 of 1</span><h2>Connect Jellyfin</h2><p>Create an API key in Jellyfin under Dashboard → API Keys. It stays encrypted on this server.</p><Field label="Server URL"><input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="http://192.168.1.20:8096" autoComplete="url" required /></Field><Field label="API key"><input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Paste your Jellyfin API key" autoComplete="new-password" required /></Field>{users.length > 0 && <Field label="Viewing profile"><select value={userId} onChange={(event) => setUserId(event.target.value)}>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></Field>}{message && <div className={`form-message ${users.length ? "success" : ""}`}>{message}</div>}<div className="setup-actions">{users.length === 0 ? <button className="button primary" type="button" onClick={() => void test()} disabled={busy || !url || !apiKey}>{busy && <LoaderCircle className="spin" />}Test connection</button> : <button className="button primary" type="submit" disabled={busy || !userId}>{busy && <LoaderCircle className="spin" />}Finish & sync</button>}</div><p className="fine-print"><LockKeyhole /> Credentials are encrypted at rest and never sent to the browser again.</p></form></div></div>;
}

function SettingsPage({ initial, onSave }: { initial: PublicSettings; onSave: (settings: PublicSettings) => void }) {
  const [form, setForm] = useState({ ...initial, jellyfinApiKey: "", tmdbToken: "" });
  const [users, setUsers] = useState<Array<{ id: string; name: string }>>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (name: string, value: string | number) => setForm((current) => ({ ...current, [name]: value }));
  const test = async () => {
    setBusy(true); setMessage(null);
    try {
      const result = await api<JellyfinTestResult>("/settings/test-jellyfin", { method: "POST", body: JSON.stringify({ url: form.jellyfinUrl, apiKey: form.jellyfinApiKey || undefined, userId: form.jellyfinUserId || undefined }) });
      setUsers(result.users ?? []); setMessage(`Connected to ${result.serverName} ${result.serverVersion}`);
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Connection failed"); }
    finally { setBusy(false); }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      const saved = await api<PublicSettings>("/settings", { method: "PUT", body: JSON.stringify({ ...form, jellyfinApiKey: form.jellyfinApiKey || undefined, tmdbToken: form.tmdbToken || undefined }) });
      onSave(saved); setForm((current) => ({ ...current, jellyfinApiKey: "", tmdbToken: "", ...saved })); setMessage("Settings saved");
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Could not save settings"); }
    finally { setBusy(false); }
  };
  return <div className="page settings-page"><PageHeader eyebrow="Connections & privacy" title="Settings" description="Configure where Watchlist reads metadata. Your watch history never leaves this server." /><form onSubmit={save}>
    <IntegrationSettings /><NetflixHistory />
    <SettingsSection icon={<Tv />} title="Jellyfin" description="Library, episode progress, and watched state"><div className="form-grid"><Field label="Server URL"><input value={form.jellyfinUrl} onChange={(event) => update("jellyfinUrl", event.target.value)} autoComplete="url" required /></Field><Field label="Viewing profile"><select value={form.jellyfinUserId} onChange={(event) => update("jellyfinUserId", event.target.value)} required>{users.length ? users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>) : <option value={form.jellyfinUserId}>{form.jellyfinUserId ? "Current Jellyfin user" : "Test connection to choose"}</option>}</select></Field><Field label={`API key${form.jellyfinApiKeySet ? " · configured" : ""}`}><input type="password" value={form.jellyfinApiKey} onChange={(event) => update("jellyfinApiKey", event.target.value)} placeholder={form.jellyfinApiKeySet ? "Leave blank to keep current key" : "Jellyfin API key"} autoComplete="new-password" /></Field><div className="field action-field"><span>&nbsp;</span><button type="button" className="button secondary" onClick={() => void test()} disabled={busy}><RefreshCw size={16} />Test connection</button></div></div></SettingsSection>
    <SettingsSection icon={<Sparkles />} title="TMDB discovery" description="Optional trending and upcoming film/TV metadata"><Field label={`API read token${form.tmdbTokenSet ? " · configured" : ""}`} hint="Free for non-commercial use; TMDB attribution is shown in the app."><input type="password" value={form.tmdbToken} onChange={(event) => update("tmdbToken", event.target.value)} placeholder={form.tmdbTokenSet ? "Leave blank to keep current token" : "TMDB API read access token"} autoComplete="new-password" /></Field></SettingsSection>
    <SettingsSection icon={<Clock3 />} title="Schedule" description="Used for dates, times, and automatic refreshes"><div className="form-grid three"><Field label="Timezone"><input value={form.timezone} onChange={(event) => update("timezone", event.target.value)} /></Field><Field label="Country code"><input value={form.country} maxLength={2} onChange={(event) => update("country", event.target.value.toUpperCase())} /></Field><Field label="Sync every"><select value={form.syncIntervalHours} onChange={(event) => update("syncIntervalHours", Number(event.target.value))}><option value={1}>1 hour</option><option value={3}>3 hours</option><option value={6}>6 hours</option><option value={12}>12 hours</option><option value={24}>24 hours</option></select></Field></div></SettingsSection>
    {message && <div className="form-message success">{message}</div>}<div className="save-bar"><p><LockKeyhole size={15} /> Secrets are AES-256-GCM encrypted in your mounted data directory.</p><button className="button primary" disabled={busy}>{busy && <LoaderCircle className="spin" />}Save settings</button></div>
  </form></div>;
}

function SettingsSection({ icon, title, description, children }: { icon: ReactNode; title: string; description: string; children: ReactNode }) {
  return <section className="settings-section"><header><span>{icon}</span><div><h2>{title}</h2><p>{description}</p></div></header><div className="settings-content">{children}</div></section>;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState(""); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setError(null); try { await api("/auth/login", { method: "POST", body: JSON.stringify({ password }) }); onLogin(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Sign in failed"); } finally { setBusy(false); } };
  return <div className="login-screen"><form className="login-card" onSubmit={submit}><Brand /><div className="login-icon"><LockKeyhole /></div><h1>Welcome back</h1><p>Enter the private app password configured on your server.</p><Field label="Password"><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" autoFocus /></Field>{error && <div className="form-message">{error}</div>}<button className="button primary" disabled={busy}>{busy && <LoaderCircle className="spin" />}Unlock Watchlist</button></form></div>;
}

function SyncFooter({ lastSync }: { lastSync: DashboardData["lastSync"] }) {
  if (!lastSync) return null;
  return <p className="sync-footer"><RefreshCw size={13} /> Last Jellyfin sync {relativeDate(new Date(lastSync.finishedAt ?? lastSync.startedAt))}{lastSync.message ? ` · ${lastSync.message}` : ""}</p>;
}

function EmptyState({ icon, title, text }: { icon: ReactNode; title: string; text: string }) { return <div className="empty-state"><span>{icon}</span><h3>{title}</h3><p>{text}</p></div>; }
function InlineError({ message }: { message: string }) { return <div className="inline-error">{message}</div>; }
function LoadingBlock() { return <div className="loading-block"><LoaderCircle className="spin" /> Loading…</div>; }
function LoadingScreen() { return <div className="loading-screen"><Brand /><LoaderCircle className="spin" /></div>; }
function FatalState({ message, onRetry }: { message: string; onRetry: () => void }) { return <div className="loading-screen"><Brand /><div className="fatal-card"><h1>Watchlist couldn’t start</h1><p>{message}</p><button className="button primary" onClick={onRetry}>Try again</button></div></div>; }

function formatDate(value: string | null) { return value ? new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "TBA"; }
function relativeDate(date: Date) {
  const today = new Date(); today.setHours(0, 0, 0, 0); const compare = new Date(date); compare.setHours(0, 0, 0, 0); const days = Math.round((compare.getTime() - today.getTime()) / 86400000);
  if (days === 0) return "today"; if (days === 1) return "tomorrow"; if (days === -1) return "yesterday"; if (days > 1 && days < 7) return `in ${days} days`; if (days < -1 && days > -7) return `${Math.abs(days)} days ago`; return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

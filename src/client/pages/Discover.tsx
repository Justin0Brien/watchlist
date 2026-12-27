import { Fragment, useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Search, Sparkles, X } from "lucide-react";
import { discoverySources, type BrowseOptions, type DiscoverySort } from "../../shared/discovery";
import type { DiscoveryData, DiscoveryItem, DiscoveryRow } from "../../shared/types";
import { api, errorMessage } from "../api";
import type { Navigate } from "../App";
import { TitleDialog } from "../TitleDialog";
import { DiscoveryCard } from "../tiles";
import { fetchTitle } from "../title-prefetch";
import { InlineError, LoadingBlock, TitleContext, useDiscoverChanges, type DiscoverChange, type TitleTarget } from "../ui";

const keyOf = (item: { kind: string; id: number }) => `${item.kind}-${item.id}`;
const unique = (items: DiscoveryItem[]) => [...new Map(items.map(item => [keyOf(item), item])).values()];

export function DiscoverPage({ navigate }: { navigate: Navigate }) {
  const [area, setArea] = useState("all");
  const [sort, setSort] = useState<DiscoverySort>("latest");
  const [data, setData] = useState<DiscoveryData | null>(null);
  const [forYou, setForYou] = useState<DiscoveryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [personalError, setPersonalError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DiscoveryItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchVersion = useRef(0);
  const [changes, setChanges] = useState<Map<string, DiscoverChange>>(new Map());
  const loadOverview = useCallback(() => { setError(null); void api<DiscoveryData>("/discover").then(setData).catch(reason => setError(errorMessage(reason))); }, []);
  const loadPersonal = useCallback(() => { setPersonalError(null); void api<DiscoveryRow[]>("/discover/for-you").then(setForYou).catch(reason => setPersonalError(errorMessage(reason))); }, []);
  useEffect(() => { loadOverview(); loadPersonal(); }, [loadOverview, loadPersonal]);
  useDiscoverChanges(useCallback((change: DiscoverChange) => {
    setChanges(current => new Map(current).set(keyOf(change), { ...current.get(keyOf(change)), ...change }));
  }, []));
  const adjust = (items: DiscoveryItem[]) => items.flatMap(item => {
    const change = changes.get(keyOf(item));
    return change?.hidden ? [] : [{ ...item, ...(change?.availability !== undefined ? { availability: change.availability } : {}) }];
  });
  const search = async (event: FormEvent) => {
    event.preventDefault();
    const version = ++searchVersion.current;
    if (!query.trim()) { setResults(null); return; }
    setSearching(true); setSearchError(null);
    try { const found = await api<DiscoveryItem[]>(`/search?q=${encodeURIComponent(query.trim())}`); if (searchVersion.current === version) setResults(found); }
    catch (reason) { if (searchVersion.current === version) setSearchError(errorMessage(reason)); }
    finally { if (searchVersion.current === version) setSearching(false); }
  };
  const clearSearch = () => { searchVersion.current++; setQuery(""); setResults(null); setSearching(false); setSearchError(null); };
  if (data && !data.providerReady) return <div className="page"><section className="provider-cta"><Sparkles /><div><h2>Connect discovery</h2><p>Add your request service or TMDB token in Settings.</p><button className="button primary" onClick={() => navigate("/settings")}>Open settings</button></div></section></div>;
  const show = (value: string) => area === "all" || area === value;
  const browse = (kind: "series" | "movie", period: "released" | "upcoming", source?: number): BrowseOptions => ({ kind, period, sort, page: 1, ...(source ? { source } : {}) });
  return <div className="page discover-page">
    <form className="discover-search" onSubmit={event => void search(event)}>
      <label className="search-box"><Search size={18} /><input aria-label="Search TV and films" placeholder="Search TV and films" value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" className="icon-button" aria-label="Clear search" onClick={clearSearch}><X size={16} /></button>}</label>
      <button className="button secondary" disabled={searching}>{searching ? "Searching…" : "Search"}</button>
    </form>
    <nav className="discover-nav" aria-label="Discover areas">{[["all", "All"], ["for-you", "For you"], ["tv", "TV shows"], ["films", "Films"], ["sources", "By source"]].map(([id, label]) => <button key={id} className={`button ${area === id ? "primary" : "secondary"}`} aria-pressed={area === id} onClick={() => { setArea(id); clearSearch(); }}>{label}</button>)}</nav>
    {searchError && <InlineError message={searchError} />}
    {results ? <ExpandableSection title="Search results" items={adjust(results)} adjust={adjust} /> : <>
      <div className="discover-controls"><label>Sort catalogue sections<select aria-label="Sort catalogue sections" value={sort} onChange={event => setSort(event.target.value as DiscoverySort)}><option value="latest">Latest / coming soonest</option><option value="popular">Most popular</option><option value="rating">Highest rated</option></select></label></div>
      {(show("for-you")) && <details className="discover-group" open><summary>For you</summary>
        {personalError ? <><InlineError message={personalError} /><button className="text-button" onClick={loadPersonal}>Try recommendations again</button></> : forYou === null ? <LoadingBlock label="Finding personal recommendations; other sections can be browsed below…" /> : forYou.length ? forYou.map(row => <ExpandableSection key={row.id} title={row.title} items={row.items} adjust={adjust} />) : <p className="muted">No personal recommendations yet. Explore the catalogue below.</p>}
      </details>}
      {show("tv") && <details className="discover-group" open><summary>TV shows</summary>
        <ExpandableSection key={`new-tv-${sort}`} title="New TV shows" options={browse("series", "released")} adjust={adjust} />
        <ExpandableSection key={`soon-tv-${sort}`} title="TV coming soon" options={browse("series", "upcoming")} adjust={adjust} />
        {data && <ExpandableSection title="Trending TV" items={data.trendingShows} adjust={adjust} />}
      </details>}
      {show("films") && <details className="discover-group" open><summary>Films</summary>
        <ExpandableSection key={`new-films-${sort}`} title="New films" options={browse("movie", "released")} adjust={adjust} />
        <ExpandableSection key={`soon-films-${sort}`} title="Films coming soon" options={browse("movie", "upcoming")} adjust={adjust} />
        {data && <ExpandableSection title="Trending films" items={data.trendingMovies} adjust={adjust} />}
      </details>}
      {show("sources") && <details className="discover-group" open><summary>By source</summary><p className="muted small">Original networks and services, rather than current streaming availability in your country.</p>
        {discoverySources.map(source => <ExpandableSection key={`${source.id}-${sort}`} title={source.name} options={browse("series", "released", source.id)} adjust={adjust} />)}
      </details>}
      {error && <><InlineError message={`Trending lists: ${error}`} /><button className="text-button" onClick={loadOverview}>Retry trending lists</button></>}
    </>}
    <p className="attribution">Discovery data and images provided by TMDB. Watchlist is not endorsed or certified by TMDB.</p>
  </div>;
}

function ExpandableSection({ title, items, options, adjust }: { title: string; items?: DiscoveryItem[]; options?: BrowseOptions; adjust: (items: DiscoveryItem[]) => DiscoveryItem[] }) {
  const id = useId();
  const section = useRef<HTMLElement>(null);
  const [active, setActive] = useState(!options);
  const [open, setOpen] = useState(true);
  const [limit, setLimit] = useState(4);
  const [loaded, setLoaded] = useState<DiscoveryItem[]>([]);
  const [remotePage, setRemotePage] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [columns, setColumns] = useState(() => window.matchMedia("(max-width: 600px)").matches ? 2 : 4);
  const [retry, setRetry] = useState(0);
  const parameters = options ? JSON.stringify(options) : null;
  useEffect(() => {
    const media = window.matchMedia("(max-width: 600px)");
    const update = () => setColumns(media.matches ? 2 : 4);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (active) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setActive(true); observer.disconnect(); } }, { rootMargin: "400px" });
    if (section.current) observer.observe(section.current);
    return () => observer.disconnect();
  }, [active]);
  useEffect(() => {
    if (!active || !parameters) return;
    let current = true;
    setLoading(true); setError(null);
    api<{ items: DiscoveryItem[]; totalPages: number }>(`/discover/browse?${new URLSearchParams(Object.entries(JSON.parse(parameters)).map(([key, value]) => [key, String(value)]))}`)
      .then(result => { if (current) { setLoaded(unique(result.items)); setRemotePage(1); setTotalPages(result.totalPages); } })
      .catch(reason => { if (current) setError(errorMessage(reason)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [active, parameters, retry]);
  const all = adjust(items ?? loaded);
  const visible = all.slice(0, limit);
  const selectedItem = visible.find(item => keyOf(item) === selected);
  const chunks = Array.from({ length: Math.ceil(visible.length / columns) }, (_, index) => visible.slice(index * columns, (index + 1) * columns));
  const more = async () => {
    if (limit < all.length) { setLimit(value => value + 4); return; }
    if (!options || remotePage >= totalPages || loading) return;
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams(Object.entries({ ...options, page: remotePage + 1 }).map(([key, value]) => [key, String(value)]));
      const result = await api<{ items: DiscoveryItem[]; totalPages: number }>(`/discover/browse?${params}`);
      setLoaded(current => unique([...current, ...result.items])); setRemotePage(value => value + 1); setTotalPages(result.totalPages); setLimit(value => value + 4);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setLoading(false); }
  };
  return <section className="discover-section" ref={section} aria-label={title}>
    <div className="discover-section-heading"><h2><button aria-expanded={open} aria-controls={id} onClick={() => { setOpen(value => !value); setActive(true); }}>{open ? "▾" : "▸"} {title}</button></h2>
      {open && limit > 4 && <button className="text-button" onClick={() => { setLimit(4); setSelected(null); }}>Show fewer</button>}
    </div>
    {open && <div id={id}>
      <div className="discover-grid">{chunks.map((chunk, index) => <Fragment key={index}>
        {chunk.map(item => <DiscoveryCard key={keyOf(item)} item={item} expanded={selected === keyOf(item)} controls={`${id}-details`} onPrefetch={() => { void fetchTitle(item.kind, item.id, false).catch(() => {}); }} onSelect={() => setSelected(current => current === keyOf(item) ? null : keyOf(item))} />)}
        {selectedItem && chunk.some(item => keyOf(item) === selected) && <div className="discover-inline" id={`${id}-details`}><InlineTitle key={selected} item={selectedItem} onClose={() => { section.current?.querySelector<HTMLButtonElement>('.tile[aria-expanded="true"]')?.focus(); setSelected(null); }} /></div>}
      </Fragment>)}</div>
      {error && <><InlineError message={error} /><button className="text-button" onClick={() => remotePage ? void more() : setRetry(value => value + 1)}>Try again</button></>}
      {loading && <LoadingBlock label={visible.length ? "Loading more titles…" : "Loading titles…"} />}
      {!loading && !error && active && !visible.length && <p className="muted">No titles found in this section.</p>}
      {!active && <p className="muted small">Titles load as you approach this section.</p>}
      {(limit < all.length || (options && remotePage < totalPages)) && <button className="button secondary discover-more" disabled={loading || !active || remotePage === 0 && !!options} onClick={() => void more()}>More {title}</button>}
    </div>}
  </section>;
}

function InlineTitle({ item, onClose }: { item: DiscoveryItem; onClose: () => void }) {
  const [target, setTarget] = useState<TitleTarget>({ kind: item.kind, id: item.id, library: false });
  const original = target.kind === item.kind && target.id === item.id && !target.library;
  return <TitleContext.Provider value={setTarget}>
    {!original && <button className="text-button" onClick={() => setTarget({ kind: item.kind, id: item.id, library: false })}>← Back to {item.title}</button>}
    <TitleDialog key={`${target.kind}:${target.id}:${target.library}`} {...target} inline preview={original ? item : undefined} onClose={onClose} />
  </TitleContext.Provider>;
}

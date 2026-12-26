import { discoverySources, type DiscoverySort } from "../../shared/discovery";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Search, Sparkles, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Navigate } from "../App";
import { DiscoveryCard } from "../tiles";
import { InlineError, LoadingBlock, SectionHeading, useDiscoverChanges, type DiscoverChange } from "../ui";
import type { DiscoveryData, DiscoveryItem, DiscoveryRow } from "../../shared/types";

const keyOf = (item: { kind: string; id: number }) => `${item.kind}-${item.id}`;

export function DiscoverPage({ navigate }: { navigate: Navigate }) {
  const [area, setArea] = useState("for-you");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<DiscoverySort>("popular");
  const [period, setPeriod] = useState("released");
  const [source, setSource] = useState("2552");
  const [page, setPage] = useState(0);
  const [browse, setBrowse] = useState<{ items: DiscoveryItem[]; totalPages: number } | null>(null);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [data, setData] = useState<DiscoveryData | null>(null);
  const [forYou, setForYou] = useState<DiscoveryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DiscoveryItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [changes, setChanges] = useState<Map<string, DiscoverChange>>(new Map());

  useEffect(() => {
    api<DiscoveryData>("/discover").then(setData).catch((reason) => setError(errorMessage(reason)));
    api<DiscoveryRow[]>("/discover/for-you").then(setForYou).catch(() => setForYou([]));
  }, []);
  useDiscoverChanges(useCallback((change: DiscoverChange) => {
    setChanges((current) => new Map(current).set(keyOf(change), { ...current.get(keyOf(change)), ...change }));
  }, []));

  useEffect(() => {
    if (area === "for-you") return;
    let active = true;
    setBrowse(null); setBrowseError(null);
    const params = new URLSearchParams({ kind: area === "films" ? "movie" : "series", sort, period, page: String(Math.floor(page / 5) + 1) });
    if (area === "sources") params.set("source", source);
    api<{ items: DiscoveryItem[]; totalPages: number }>(`/discover/browse?${params}`)
      .then(value => { if (active) setBrowse(value); })
      .catch(reason => { if (active) setBrowseError(errorMessage(reason)); });
    return () => { active = false; };
  }, [area, sort, period, source, Math.floor(page / 5)]);

  /** Apply what happened in the title card since the page loaded. */
  const adjust = (items: DiscoveryItem[]) => items.flatMap((item) => {
    const change = changes.get(keyOf(item));
    if (!change) return [item];
    if (change.hidden) return [];
    return [change.availability !== undefined ? { ...item, availability: change.availability } : item];
  });

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) { setResults(null); return; }
    setSearching(true); setSearchError(null);
    try { setResults(await api<DiscoveryItem[]>(`/search?q=${encodeURIComponent(query.trim())}`)); }
    catch (reason) { setSearchError(errorMessage(reason)); }
    finally { setSearching(false); }
  };

  if (error) return <div className="page"><InlineError message={error} /></div>;
  if (!data) return <div className="page"><LoadingBlock /></div>;
  if (!data.providerReady) return <div className="page">
    <section className="provider-cta"><span><Sparkles /></span><div>
      <h2>Connect discovery</h2>
      <p>Connect your request service or add a TMDB read token in Settings to search for and discover new shows and films.</p>
      <button className="button primary" onClick={() => navigate("/settings")}>Open settings</button>
    </div></section>
  </div>;

  const rows = forYou ?? [];
  const selected = rows.find(row => row.id === category) ?? rows[0];
  const items = adjust(area === "for-you" ? selected?.items ?? [] : browse?.items ?? []);
  const ordered = area === "for-you" ? [...items].sort((a, b) => sort === "rating" ? (b.rating ?? -1) - (a.rating ?? -1)
    : sort === "latest" ? (b.date ?? "").localeCompare(a.date ?? "") : 0) : items;
  const offset = area === "for-you" ? page * 4 : (page % 5) * 4;
  const title = area === "for-you" ? selected?.title ?? "For you" : area === "sources"
    ? `${discoverySources.find(value => String(value.id) === source)?.name} shows` : area === "films" ? "Films" : "TV shows";
  const more = offset + 4 < ordered.length || (area !== "for-you" && !!browse && Math.floor(page / 5) + 1 < browse.totalPages);
  return <div className="page discover-page">
    <form className="discover-search" onSubmit={(event) => void search(event)}>
      <label className="search-box"><Search size={18} /><input aria-label="Search TV and films" placeholder="Search TV and films" value={query} onChange={(event) => setQuery(event.target.value)} />
        {query && <button type="button" className="icon-button" aria-label="Clear search" onClick={() => { setQuery(""); setResults(null); }}><X size={16} /></button>}</label>
      <button className="button secondary" disabled={searching}>{searching ? "Searching…" : "Search"}</button>
    </form>
    {searchError && <InlineError message={searchError} />}
    <nav className="discover-nav" aria-label="Discover areas">
      {[["for-you", "For you"], ["tv", "TV shows"], ["films", "Films"], ["sources", "By source"]].map(([id, label]) =>
        <button key={id} className={`button ${area === id ? "primary" : "secondary"}`} aria-pressed={area === id}
          onClick={() => { setArea(id); setPage(0); setResults(null); }}>{label}</button>)}
    </nav>
    {results ? <><Row title={`Search results`} items={adjust(results)} empty="No titles found." /><button className="button secondary" onClick={() => setResults(null)}>Back to browsing</button></> : <>
      <div className="discover-controls">
        {area === "for-you" ? <label>Category<select aria-label="Category" value={selected?.id ?? ""} onChange={event => { setCategory(event.target.value); setPage(0); }}>
          {rows.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
        </select></label> : <>
          {area === "sources" && <label>Source<select aria-label="Source" value={source} onChange={event => { setSource(event.target.value); setPage(0); }}>
            {discoverySources.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}
          </select></label>}
          <label>Release<select aria-label="Release" value={period} onChange={event => { setPeriod(event.target.value); setPage(0); }}>
            <option value="released">Released</option><option value="upcoming">Coming in the next 90 days</option>
          </select></label>
        </>}
        <label>Sort by<select aria-label="Sort by" value={sort} onChange={event => { setSort(event.target.value as DiscoverySort); setPage(0); }}>
          <option value="popular">{area === "for-you" ? "Recommended" : "Most popular"}</option><option value="latest">{period === "upcoming" && area !== "for-you" ? "Coming soonest" : "Latest"}</option><option value="rating">Highest rated</option>
        </select></label>
      </div>
      {area === "sources" && <p className="muted small">Original network or service, rather than current streaming availability in your country.</p>}
      {area !== "for-you" && sort === "rating" && <p className="muted small">Titles with at least 100 votes.</p>}
      {browseError && area !== "for-you" ? <InlineError message={browseError} />
        : (area === "for-you" ? forYou === null : browse === null) ? <LoadingBlock label="Finding titles…" /> : <>
          <Row title={title} items={ordered.slice(offset, offset + 4)} empty={area === "for-you" ? "No recommendations yet. Browse TV, films or a source to find something new." : "No titles on this page. Try another filter or the next page."} />
          <div className="discover-pagination"><button className="button secondary" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button>
            <span className="muted small" aria-live="polite">Page {page + 1}</span>
            <button className="button secondary" disabled={!more} onClick={() => setPage(value => value + 1)}>More</button></div>
        </>}
    </>}
    <p className="attribution">Discovery data and images provided by TMDB. Watchlist is not endorsed or certified by TMDB.</p>
  </div>;
}

function Row({ title, items, empty }: { title: string; items: DiscoveryItem[]; empty?: string }) {
  if (!items.length && !empty) return null;
  return <section>
    <SectionHeading title={title} />
    {items.length ? <div className="discover-grid">{items.map((item) => <DiscoveryCard key={keyOf(item)} item={item} />)}</div> : <p className="result-line">{empty}</p>}
  </section>;
}

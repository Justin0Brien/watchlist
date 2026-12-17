import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Search, Sparkles, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Navigate } from "../App";
import { DiscoveryCard } from "../tiles";
import { InlineError, LoadingBlock, SectionHeading, useDiscoverChanges, type DiscoverChange } from "../ui";
import type { DiscoveryData, DiscoveryItem, DiscoveryRow } from "../../shared/types";

const keyOf = (item: { kind: string; id: number }) => `${item.kind}-${item.id}`;

export function DiscoverPage({ navigate }: { navigate: Navigate }) {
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

  const rows: DiscoveryRow[] = [
    ...(forYou ?? []),
    { id: "trending-tv", title: "Trending TV", items: data.trendingShows },
    { id: "upcoming-tv", title: "New series coming soon", items: data.upcomingShows },
    { id: "trending-films", title: "Trending films", items: data.trendingMovies },
    { id: "upcoming-films", title: "Upcoming films", items: data.upcomingMovies },
  ];
  return <div className="page discover-page">
    <form className="discover-search" onSubmit={(event) => void search(event)}>
      <label className="search-box"><Search size={18} /><input aria-label="Search TV and films" placeholder="Search TV and films" value={query} onChange={(event) => setQuery(event.target.value)} />
        {query && <button type="button" className="icon-button" aria-label="Clear search" onClick={() => { setQuery(""); setResults(null); }}><X size={16} /></button>}</label>
      <button className="button secondary" disabled={searching}>{searching ? "Searching…" : "Search"}</button>
    </form>
    {searchError && <InlineError message={searchError} />}
    {results && <Row title={`Results for “${query.trim()}”`} items={adjust(results)} empty="No titles found." />}
    {forYou === null && <><SectionHeading title="For you" /><LoadingBlock label="Finding shows and films for you…" /></>}
    {rows.map((row) => <Row key={row.id} title={row.title} items={adjust(row.items)} />)}
    <p className="attribution">Discovery data and images provided by TMDB. Watchlist is not endorsed or certified by TMDB.</p>
  </div>;
}

function Row({ title, items, empty }: { title: string; items: DiscoveryItem[]; empty?: string }) {
  if (!items.length && !empty) return null;
  return <section>
    <SectionHeading title={title} />
    {items.length ? <div className="tile-row">{items.map((item) => <DiscoveryCard key={keyOf(item)} item={item} />)}</div> : <p className="result-line">{empty}</p>}
  </section>;
}

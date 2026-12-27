import { netflixSearchTitle } from "../../shared/netflix-title";
import { MediaSection } from "../MediaGrid";
import { ThemedSelect } from "../ThemedSelect";
import { matchFilterTags, toggleFilterTag, normaliseFilterTags } from "../../shared/filters";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Layers, LibraryBig, Search, SlidersHorizontal, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Navigate } from "../App";
import { EmptyState, InlineError, LoadingBlock, sectionNouns, Toggle, useHistoryChanged, useStoredState } from "../ui";
import { decadeTag, seriesStateLabel } from "../../shared/media";
import { sectionKinds, type CollectionDetails, type LibraryItem, type Section } from "../../shared/types";

const sections: Array<[Section, string]> = [["tv", "TV"], ["films", "Films"], ["sport", "Sport"]];
const isSection = (value: string | null): value is Section => value === "tv" || value === "films" || value === "sport";

type SortKey = "az" | "watched" | "next" | "added" | "year" | "rating";
const sortOptions: Record<Section, Array<[SortKey, string]>> = {
  tv: [["watched", "Recently watched"], ["next", "Next episode"], ["az", "A–Z"], ["added", "Recently added"], ["year", "Newest"], ["rating", "Highest rated"]],
  films: [["added", "Recently added"], ["az", "A–Z"], ["year", "Newest"], ["rating", "Highest rated"], ["watched", "Recently watched"]],
  sport: [["next", "Next event"], ["az", "A–Z"]],
};
const time = (value: string | null | undefined) => value ? new Date(value).getTime() : 0;
const compareBy: Record<SortKey, (a: LibraryItem, b: LibraryItem) => number> = {
  az: (a, b) => a.sortTitle.localeCompare(b.sortTitle),
  watched: (a, b) => time(b.lastWatchedAt) - time(a.lastWatchedAt),
  next: (a, b) => (time(a.nextEpisode?.airTimestamp ?? a.nextEpisode?.airDate) || Infinity) - (time(b.nextEpisode?.airTimestamp ?? b.nextEpisode?.airDate) || Infinity),
  added: (a, b) => time(b.dateAdded ?? b.firstSeenAt) - time(a.dateAdded ?? a.firstSeenAt),
  year: (a, b) => (b.year ?? 0) - (a.year ?? 0),
  rating: (a, b) => (b.communityRating ?? 0) - (a.communityRating ?? 0),
};

type Progress = "not_started" | "in_progress" | "up_to_date" | "finished";
function progressOf(item: LibraryItem): Progress | null {
  if (!item.airedEpisodeCount) return null;
  if (!item.watchedEpisodeCount) return "not_started";
  if (item.watchedEpisodeCount < item.airedEpisodeCount) return "in_progress";
  return item.seriesState === "ended" ? "finished" : "up_to_date";
}
const ageRating = (value: string | null) => value?.replace(/^[A-Z]{2}-/, "") ?? null;

type FilterDef = {
  key: string;
  label: string;
  sections: Section[];
  /** Fixed choices; otherwise built from the values present. */
  choices?: Array<[string, string]>;
  values?: (item: LibraryItem) => Array<string | null | undefined>;
  match?: (item: LibraryItem, value: string) => boolean;
};
const filterDefs: FilterDef[] = [
  { key: "progress", label: "My progress", sections: ["tv"], choices: [["not_started", "Not started"], ["in_progress", "In progress"], ["up_to_date", "Up to date"], ["finished", "Finished"]], match: (item, value) => progressOf(item) === value },
  { key: "watched", label: "Watched", sections: ["films"], choices: [["yes", "Watched"], ["no", "Not watched"], ["want", "Want to watch"]], match: (item, value) => value === "want" ? item.wantToWatch && !item.watched : item.watched === (value === "yes") },
  { key: "status", label: "Show status", sections: ["tv"], choices: [["continuing", "Continuing"], ["ended", "Ended"], ["upcoming", "Upcoming"]], match: (item, value) => item.seriesState === value },
  { key: "network", label: "Network", sections: ["tv"], values: (item) => [item.network] },
  { key: "studio", label: "Studio", sections: ["films"], values: (item) => item.studios },
  { key: "collection", label: "Collection", sections: ["films"], values: (item) => item.collections.map((collection) => collection.name) },
  { key: "decade", label: "Decade", sections: ["tv", "films"], values: (item) => [decadeTag(item.year)] },
  { key: "language", label: "Original language", sections: ["tv", "films"], values: (item) => [item.originalLanguage] },
  { key: "country", label: "Country", sections: ["tv", "films"], values: (item) => item.countries },
  { key: "age", label: "Age rating", sections: ["tv", "films"], values: (item) => [ageRating(item.officialRating)] },
  { key: "availability", label: "Availability", sections: ["tv", "films", "sport"], choices: [["in_library", "With media files"], ["not_in_library", "Without media files"], ["history_only", "Watched, without media files"]], match: (item, value) => value === "in_library" ? item.inLibrary : value === "history_only" ? item.historyOnly : !item.inLibrary },
  { key: "requested", label: "Requests", sections: ["tv", "films"], choices: [["any", "Requested"], ["failed", "Request failed"]], match: (item, value) => value === "failed" ? item.request === "failed" : Boolean(item.request) },
];
const matches = (definition: FilterDef, item: LibraryItem, value: string) =>
  definition.match ? definition.match(item, value) : (definition.values?.(item) ?? []).includes(value);

/** Tag chips: awards, show status, genres and decades. */
function tagsOf(item: LibraryItem): string[] {
  const status = item.kind === "series" ? seriesStateLabel(item.seriesState) : null;
  return [
    ...item.awardTags.map((tag) => `award:${tag}`),
    ...(status ? [`status:${status}`] : []),
    ...item.genres.map((genre) => `genre:${genre}`),
    ...(decadeTag(item.year) ? [`decade:${decadeTag(item.year)}`] : []),
  ];
}
const tagOrder = ["award", "status", "genre", "decade"];
const tagLabel = (tag: string) => tag.slice(tag.indexOf(":") + 1);

export function LibraryPage({ search, navigate }: { search: string; navigate: Navigate }) {
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const [storedSection, setStoredSection] = useStoredState<Section>("library.section", "tv");
  const urlSection = params.get("section");
  const section: Section = isSection(urlSection) ? urlSection : storedSection;
  const [sorts, setSorts] = useStoredState<Partial<Record<Section, SortKey>>>("library.sort", {});
  const sort = sorts[section] && sortOptions[section].some(([key]) => key === sorts[section]) ? sorts[section]! : sortOptions[section][0][0];
  const [includeNotWatching, setIncludeNotWatching] = useStoredState("library.includeNotWatching", true);
  const [filmView, setFilmView] = useStoredState<"all" | "collections">("library.filmView", "all");
  const [panel, setPanel] = useState(false);
  const [items, setItems] = useState<{ section: Section; items: LibraryItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolving,setResolving]=useState(false);
  const [unmatched, setUnmatched] = useState<Array<{id:number;title:string;watchedOn:string;mediaId:number|null}>>([]);

  const update = useCallback((change: (next: URLSearchParams) => void, push = false) => {
    const next = new URLSearchParams(window.location.search);
    change(next);
    navigate(`/library?${next}`, { replace: !push });
  }, [navigate]);

  // Keep the section in the URL so Back and bookmarks work.
  useEffect(() => {
    if (urlSection !== section) update((next) => next.set("section", section));
    else setStoredSection(section);
  }, [section, urlSection, update, setStoredSection]);

  const load = useCallback(() => {
    void api<{resolving?:boolean;entries:Array<{id:number;title:string;watchedOn:string;mediaId:number|null}>}>("/history/netflix").then(history=>{setUnmatched(history.entries.filter(entry=>entry.mediaId===null));setResolving(Boolean(history.resolving));}).catch(()=>{});
    void api<LibraryItem[]>(`/library?section=${section}`)
      .then((list) => { setItems({ section, items: list }); setError(null); })
      .catch((reason) => setError(errorMessage(reason)));
  }, [section]);
  useEffect(load, [load]);
  useHistoryChanged(load);
  useEffect(()=>{if(!resolving)return;const timer=setInterval(load,10000);return()=>clearInterval(timer);},[resolving,load]);

  const all = items?.section === section ? items.items : null;
  const tracksWatching = section !== "films";
  const base = useMemo(() => (all ?? []).filter((item) => !tracksWatching || includeNotWatching || item.trackingStatus === "following"), [all, tracksWatching, includeNotWatching]);
  const hiddenCount = (all?.length ?? 0) - base.length;

  const query = params.get("q") ?? "";
  const selectedTags = normaliseFilterTags(params.getAll("tag"));
  const definitions = filterDefs.filter((definition) => definition.sections.includes(section));
  const activeFilters = definitions.flatMap((definition) => {
    const value = params.get(definition.key);
    return value ? [{ definition, value }] : [];
  });

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return base
      .filter((item) => !needle || item.title.toLowerCase().includes(needle))
      .filter((item) => matchFilterTags(tagsOf(item), selectedTags, params.get("tagMatch") === "any" ? "any" : "all"))
      .filter((item) => activeFilters.every(({ definition, value }) => matches(definition, item, value)))
      .sort((a, b) => compareBy[sort](a, b) || compareBy.az(a, b));
  }, [base, query, selectedTags.join("|"), params.get("tagMatch"), activeFilters.map(({ definition, value }) => `${definition.key}=${value}`).join("|"), sort]);

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of base) for (const tag of tagsOf(item)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts.entries()]
      .filter(([tag, count]) => count > 1 || selectedTags.includes(tag))
      .sort(([a, countA], [b, countB]) => {
        const group = tagOrder.indexOf(a.split(":")[0]) - tagOrder.indexOf(b.split(":")[0]);
        if (group) return group;
        if (a.startsWith("decade:")) return b.localeCompare(a);
        return countB - countA || a.localeCompare(b);
      });
  }, [base, selectedTags.join("|")]);

  const toggleTag = (tag: string) => update((next) => {
    const current = next.getAll("tag");
    next.delete("tag");
    for (const value of toggleFilterTag(current, tag)) next.append("tag", value);
  });
  const clearAll = () => update((next) => {
    next.delete("tag"); next.delete("q"); next.delete("tagMatch");
    for (const definition of filterDefs) next.delete(definition.key);
  });
  const changeSection = (value: Section) => {
    setStoredSection(value);
    setPanel(false);
    navigate(`/library?section=${value}`);
  };
  const [noun, nouns] = sectionNouns[sectionKinds[section]];
  const filtering = Boolean(query || selectedTags.length || activeFilters.length);

  return <div className="page library-page">
    <div className="library-head">
      <div className="segmented sections" role="tablist" aria-label="Library section">
        {sections.map(([value, label]) => <button key={value} role="tab" aria-selected={section === value} className={section === value ? "active" : ""} onClick={() => changeSection(value)}>{label}</button>)}
      </div>
      {section === "films" && <div className="segmented" aria-label="Film view">
        <button className={filmView === "all" ? "active" : ""} onClick={() => setFilmView("all")}>All films</button>
        <button className={filmView === "collections" ? "active" : ""} onClick={() => setFilmView("collections")}><Layers size={14} />Collections</button>
      </div>}
    </div>

    <div className="toolbar">
      <label className="search-box"><Search size={18} /><input value={query} onChange={(event) => update((next) => { if (event.target.value) next.set("q", event.target.value); else next.delete("q"); })} placeholder={`Search ${nouns}`} aria-label={`Search ${nouns}`} />{query && <button className="icon-button" onClick={() => update((next) => next.delete("q"))} aria-label="Clear search"><X size={16} /></button>}</label>
      <ThemedSelect label="Sort by" value={sort} options={sortOptions[section].map(([value,label])=>({value,label}))} onChange={value=>setSorts({...sorts,[section]:value as SortKey})}/>

      {section !== "sport" && <button className={`button secondary filter-button ${panel ? "open" : ""}`} onClick={() => setPanel(!panel)} aria-expanded={panel}><SlidersHorizontal size={16} />Filters{activeFilters.length > 0 && <span className="count">{activeFilters.length}</span>}</button>}
    </div>

    {panel && <div className="filter-panel">
      {definitions.map((definition) => <FilterSelect key={definition.key} definition={definition} items={base} value={params.get(definition.key) ?? ""}
        onChange={(value) => update((next) => { if (value) next.set(definition.key, value); else next.delete(definition.key); })} />)}
    </div>}

    <div className="filter-summary" aria-label="Current filters"><span>Sort: {sortOptions[section].find(([key])=>key===sort)?.[1]}</span><span>{includeNotWatching?"Including not watching":"Watching only"}</span>{activeFilters.map(({definition,value})=><span key={definition.key}>{definition.label}: {definition.choices?.find(([key])=>key===value)?.[1]??value}</span>)}{selectedTags.length>0&&<span>Tags: {params.get("tagMatch")==="any"?"match any":"match all"} · {selectedTags.map(tagLabel).join(", ")}</span>}</div>
    {tracksWatching && <Toggle checked={includeNotWatching} onChange={setIncludeNotWatching} label="Include shows I'm not watching"/>}
    {section !== "sport" && tagCounts.length > 0 && <details className="tag-options"><summary>Tags & matching ({selectedTags.length} selected)</summary><ThemedSelect label="Match selected genre and award tags" value={params.get("tagMatch")??"all"} options={[{value:"all",label:"All selected tags (AND)"},{value:"any",label:"Any selected tag (OR)"}]} onChange={value=>update(next=>next.set("tagMatch",value))}/><div className="chip-row" role="group" aria-label="Tags">
      {tagCounts.map(([tag]) => <button key={tag} className={`tag-chip ${tag.split(":")[0]} ${selectedTags.includes(tag) ? "selected" : ""}`} aria-pressed={selectedTags.includes(tag)} onClick={() => toggleTag(tag)}>{tagLabel(tag)}</button>)}
    </div></details>}

    {resolving&&<p className="muted small" role="status">Identifying Netflix viewing history in the background. New matches will appear here automatically.</p>}
    {section!=="sport"&&unmatched.length>0&&<details className="media-section"><summary>Netflix history awaiting identification ({new Set(unmatched.map(entry=>entry.title)).size} titles)</summary><p className="muted">These viewing records are retained. Background matching adds confirmed shows and films to your library; ambiguous titles stay here rather than being guessed.</p><ul className="person-history">{[...new Map(unmatched.map(entry=>[entry.title,entry])).values()].slice(0,50).map(entry=><li key={entry.title}><strong>{entry.title}</strong><small>Watched {entry.watchedOn}</small><button className="text-button" onClick={()=>navigate(`/discover?q=${encodeURIComponent(netflixSearchTitle(entry.title))}&netflix=${entry.id}`)}>Find this title in Discover</button></li>)}</ul>{unmatched.length>50&&<p className="muted">Showing the first 50 unmatched viewing records. The full export remains in Settings.</p>}</details>}
    {error ? <InlineError message={error} /> : !all ? <LoadingBlock /> : <>
      <div className="result-line">
        <span>{visible.length} {visible.length === 1 ? noun : nouns}{filtering && ` of ${base.length}`}</span>
        {filtering && <button className="text-button" onClick={clearAll}>Clear filters</button>}
        {tracksWatching && hiddenCount > 0 && !includeNotWatching && <button className="text-button" onClick={() => setIncludeNotWatching(true)}>Show {hiddenCount} not watching</button>}
        {tracksWatching && includeNotWatching && <button className="text-button" onClick={() => setIncludeNotWatching(false)}>Hide not watching</button>}
      </div>
      {!visible.length
        ? <EmptyState icon={filtering ? <Search /> : <LibraryBig />} title={filtering ? "No matches" : `No ${nouns} yet`} text={filtering ? "Try fewer tags or filters." : section === "sport" ? "Sport appears here once a sport library or the sport service is connected." : "Run a sync to bring in your library."} />
        : section === "films" && filmView === "collections" ? <Collections films={visible} />
          : <MediaSection key={`${section}-${sort}-${search}-${includeNotWatching}`} title="Titles" items={visible} initial={12}/>}
    </>}
  </div>;
}

function FilterSelect({ definition, items, value, onChange }: { definition: FilterDef; items: LibraryItem[]; value: string; onChange: (value: string) => void }) {
  const choices = useMemo(() => {
    if (definition.choices) return definition.choices.map(([key, label]) => [key, label, items.filter((item) => matches(definition, item, key)).length] as const);
    const counts = new Map<string, number>();
    for (const item of items) for (const entry of new Set(definition.values?.(item) ?? [])) if (entry) counts.set(entry, (counts.get(entry) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => definition.key === "decade" ? b[0].localeCompare(a[0]) : b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([key, count]) => [key, key, count] as const);
  }, [definition, items]);
  return <ThemedSelect label={definition.label} value={value} options={[{value:"",label:"Any"},...choices.map(([key,label,count])=>({value:key,label:`${label} (${count})`,disabled:!count&&key!==value}))]} onChange={onChange}/>;
}

/** Films grouped by collection; each can be expanded to show the films you don't have. */
function Collections({ films }: { films: LibraryItem[] }) {
  const groups = useMemo(() => {
    const map = new Map<string, { name: string; tmdbId: number | null; films: LibraryItem[] }>();
    for (const film of films) for (const collection of film.collections) {
      const group = map.get(collection.name) ?? { ...collection, films: [] };
      group.films.push(film);
      map.set(collection.name, group);
    }
    return [...map.values()].sort((a, b) => b.films.length - a.films.length || a.name.localeCompare(b.name));
  }, [films]);
  const loose = films.filter((film) => !film.collections.length).length;
  if (!groups.length) return <EmptyState icon={<Layers />} title="No collections" text="None of these films belong to a collection." />;
  return <div className="collections">
    {groups.map((group) => <CollectionRow key={group.name} group={group} />)}
    {loose > 0 && <p className="result-line">{loose} {loose === 1 ? "film is" : "films are"} not part of a collection.</p>}
  </div>;
}

function CollectionRow({ group }: { group: { name: string; tmdbId: number | null; films: LibraryItem[] } }) {
  const [whole, setWhole] = useState<CollectionDetails | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const watched = group.films.filter((film) => film.watched).length;
  const loadWhole = async () => {
    setBusy(true); setError(null);
    try { setWhole(await api<CollectionDetails>(`/collections/${group.tmdbId}`)); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };
  const missing = whole ? whole.parts.filter((part) => !group.films.some((film) => film.tmdbId === part.id)) : [];
  return <section className="collection">
    <header>
      <div><h2>{group.name.replace(/ Collection$/, "")}</h2><p>{group.films.length} in library · {watched} watched{whole ? ` · ${whole.parts.length} films in all` : ""}</p></div>
      {group.tmdbId && !whole && <button className="text-button" disabled={busy} onClick={() => void loadWhole()}>{busy ? "Loading…" : "Show the whole collection"}</button>}
    </header>
    {error && <InlineError message={error} />}
    <MediaSection title={group.name} items={[...[...group.films].sort((a,b)=>(a.premiereDate??"").localeCompare(b.premiereDate??"")),...missing]}/>

  </section>;
}

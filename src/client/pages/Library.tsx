import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, Layers, LibraryBig, Search, SlidersHorizontal, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Navigate } from "../App";
import { DiscoveryCard, LibraryTile } from "../tiles";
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
  { key: "availability", label: "Availability", sections: ["tv", "films", "sport"], choices: [["in_library", "In library"], ["not_in_library", "Not in library"], ["history_only", "History only"]], match: (item, value) => value === "in_library" ? item.inLibrary : value === "history_only" ? item.historyOnly : !item.inLibrary && !item.historyOnly },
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
  const [includeNotWatching, setIncludeNotWatching] = useStoredState("library.includeNotWatching", false);
  const [filmView, setFilmView] = useStoredState<"all" | "collections">("library.filmView", "all");
  const [panel, setPanel] = useState(false);
  const [items, setItems] = useState<{ section: Section; items: LibraryItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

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
    void api<LibraryItem[]>(`/library?section=${section}`)
      .then((list) => { setItems({ section, items: list }); setError(null); })
      .catch((reason) => setError(errorMessage(reason)));
  }, [section]);
  useEffect(load, [load]);
  useHistoryChanged(load);

  const all = items?.section === section ? items.items : null;
  const tracksWatching = section !== "films";
  const base = useMemo(() => (all ?? []).filter((item) => !tracksWatching || includeNotWatching || item.trackingStatus === "following"), [all, tracksWatching, includeNotWatching]);
  const hiddenCount = (all?.length ?? 0) - base.length;

  const query = params.get("q") ?? "";
  const selectedTags = params.getAll("tag");
  const definitions = filterDefs.filter((definition) => definition.sections.includes(section));
  const activeFilters = definitions.flatMap((definition) => {
    const value = params.get(definition.key);
    return value ? [{ definition, value }] : [];
  });

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return base
      .filter((item) => !needle || item.title.toLowerCase().includes(needle))
      .filter((item) => selectedTags.every((tag) => tagsOf(item).includes(tag)))
      .filter((item) => activeFilters.every(({ definition, value }) => matches(definition, item, value)))
      .sort((a, b) => compareBy[sort](a, b) || compareBy.az(a, b));
  }, [base, query, selectedTags.join("|"), activeFilters.map(({ definition, value }) => `${definition.key}=${value}`).join("|"), sort]);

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
    for (const value of current.includes(tag) ? current.filter((entry) => entry !== tag) : [...current, tag]) next.append("tag", value);
  });
  const clearAll = () => update((next) => {
    next.delete("tag"); next.delete("q");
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
      <label className="select-control"><span className="visually-hidden">Sort by</span><select value={sort} onChange={(event) => setSorts({ ...sorts, [section]: event.target.value as SortKey })}>{sortOptions[section].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><ChevronDown size={15} /></label>
      {section !== "sport" && <button className={`button secondary filter-button ${panel ? "open" : ""}`} onClick={() => setPanel(!panel)} aria-expanded={panel}><SlidersHorizontal size={16} />Filters{activeFilters.length > 0 && <span className="count">{activeFilters.length}</span>}</button>}
    </div>

    {panel && <div className="filter-panel">
      {definitions.map((definition) => <FilterSelect key={definition.key} definition={definition} items={base} value={params.get(definition.key) ?? ""}
        onChange={(value) => update((next) => { if (value) next.set(definition.key, value); else next.delete(definition.key); })} />)}
      {tracksWatching && <Toggle checked={includeNotWatching} onChange={setIncludeNotWatching} label="Include shows I'm not watching" />}
    </div>}

    {section !== "sport" && tagCounts.length > 0 && <div className="chip-row" role="group" aria-label="Tags">
      {tagCounts.map(([tag]) => <button key={tag} className={`tag-chip ${tag.split(":")[0]} ${selectedTags.includes(tag) ? "selected" : ""}`} aria-pressed={selectedTags.includes(tag)} onClick={() => toggleTag(tag)}>{tagLabel(tag)}</button>)}
    </div>}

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
          : <div className="tile-grid">{visible.map((item) => <LibraryTile key={item.id} item={item} />)}</div>}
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
  return <label className={`field compact ${value ? "active" : ""}`}><span>{definition.label}</span>
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">Any</option>
      {choices.map(([key, label, count]) => <option key={key} value={key} disabled={!count && key !== value}>{label} ({count})</option>)}
    </select>
  </label>;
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
    <div className="tile-row">
      {[...group.films].sort((a, b) => (a.premiereDate ?? "").localeCompare(b.premiereDate ?? "")).map((film) => <LibraryTile key={film.id} item={film} />)}
      {missing.map((part) => <DiscoveryCard key={part.id} item={part} />)}
    </div>
  </section>;
}

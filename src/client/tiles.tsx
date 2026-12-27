import { useCardMetadata } from "./card-metadata";
import type { CardMedia } from "./MediaGrid";
import { Clock3 } from "lucide-react";
import { Chip, formatTime, libraryChip, localDay, Poster, progressText, relativeDate, useOpenTitle, type Tone } from "./ui";
import type { Availability, CalendarEntry, CollectionPart, DiscoveryItem, LibraryItem } from "../shared/types";

export function MediaCard({item,onSelect,onPrefetch,expanded,controls}:{item:CardMedia;onSelect:()=>void;onPrefetch?:()=>void;expanded?:boolean;controls?:string}) {
  const {ref,data:extra}=useCardMetadata(item.kind,item.id,"date" in item);
  const local = "jellyfinId" in item ? item : null;
  const year = "date" in item ? item.date?.slice(0,4) : "year" in item ? item.year : null;
  const rating = "rating" in item ? item.rating : "communityRating" in item ? item.communityRating : null;
  const genres = "genres" in item ? item.genres?.length?item.genres:extra?.genres??[] : extra?.genres??[];
  const awards = "awardTags" in item ? item.awardTags?.length?item.awardTags:extra?.awardTags??[] : extra?.awardTags??[];
  const source = ("network" in item ? item.network : null) ?? ("studios" in item ? item.studios?.[0] : null) ?? extra?.network ?? extra?.productionCompanies?.[0];
  const status = "seriesState" in item ? item.seriesState : "statusLabel" in item ? item.statusLabel??extra?.statusLabel : extra?.statusLabel;
  const seasons = "seasonCount" in item ? item.seasonCount??extra?.seasonCount : extra?.seasonCount;
  const episodes = "episodeCount" in item ? item.episodeCount??extra?.episodeCount : extra?.episodeCount;
  const availability = local ? local.inLibrary ? "Media available" : "History / watchlist" : "availability" in item ? item.availability === "in_library" ? "Media available" : item.availability === "requested" ? "Requested" : null : null;
  return <button ref={ref} className={`tile media-card ${expanded?"expanded":""}`} aria-label={`Details for ${item.title}`} aria-expanded={expanded} aria-controls={controls} onClick={onSelect} onMouseEnter={onPrefetch} onFocus={onPrefetch}>
    <div className="tile-poster"><Poster item={item}/>{availability&&<Chip tone={local?.inLibrary?"good":"neutral"} className="on-poster">{availability}</Chip>}</div>
    <div className="tile-body"><h3>{item.title}</h3><p className="tile-detail">{[year,rating?`★ ${rating.toFixed(1)}`:null].filter(Boolean).join(" · ")||"Date / rating unavailable"}</p>
    <p className="card-source">{[source,status, seasons?`${seasons} seasons`:null,episodes?`${episodes} episodes`:null].filter(Boolean).join(" · ")|| (item.kind==="movie"?"Film":item.kind==="sport"?"Sport":"TV series")}</p>
    <div className="card-tags">{awards.slice(0,2).map(tag=><span key={tag} className="tag-chip award">🏆 {tag}</span>)}{genres.slice(0,3).map(tag=><span key={tag} className="tag-chip genre">{tag}</span>)}</div>
    <p className="card-context">{item.context || (local ? local.kind!=="movie"&&local.importedViewingCount>0&&!local.watchedEpisodeCount?`${local.importedViewingCount} imported Netflix viewings`:progressText(local):"Select for details")}</p>
    <small className="card-metric muted">{"popularity" in item && item.popularity!=null ? `TMDB popularity ${item.popularity.toFixed(1)}` : " "}</small>
    </div></button>;
}

/** A bordered tile: poster, title, one detail line, one progress line. No controls; tap to open. */
export function LibraryTile({ item, line }: { item: LibraryItem; line?: string }) {
  const open = useOpenTitle();
  const chip = libraryChip(item);
  const detail = item.kind === "movie" ? [item.year, item.studios[0]] : item.kind === "sport" ? [item.network] : [item.year, item.network];
  const showBar = item.kind === "series" && item.airedEpisodeCount > 0 && item.watchedEpisodeCount > 0;
  return <button className="tile" onClick={() => open({ kind: item.kind, id: item.id, library: true })} aria-label={`Details for ${item.title}`}>
    <div className="tile-poster">
      <Poster item={item} />
      {chip && <Chip tone={chip.tone} className="on-poster">{chip.label}</Chip>}
    </div>
    <div className="tile-body">
      <h3>{item.title}</h3>
      <p className="tile-detail">{detail.filter(Boolean).join(" · ") || " "}</p>
      {showBar && <div className="progress" aria-hidden="true"><span style={{ width: `${item.progressPercent}%` }} /></div>}
      <p className="tile-progress">{line ?? progressText(item)}</p>
    </div>
  </button>;
}

const availabilityChip: Record<NonNullable<Availability>, { label: string; tone: Tone } | null> = {
  in_library: { label: "In library", tone: "good" },
  requested: { label: "Requested", tone: "pending" },
  blocked: null,
};

export function DiscoveryCard({ item, onSelect, expanded, controls, onPrefetch }: { item: DiscoveryItem | CollectionPart; onSelect?: () => void; expanded?: boolean; controls?: string; onPrefetch?: () => void }) {
  const open = useOpenTitle();
  const part = "localId" in item ? item : null;
  const chip = part?.watched ? { label: "Watched", tone: "good" as Tone }
    : part?.wantToWatch && item.availability !== "in_library" ? { label: "Want to watch", tone: "info" as Tone }
      : item.availability ? availabilityChip[item.availability] : null;
  const year = item.date ? item.date.slice(0, 4) : "TBA";
  return <button className={`tile discovery ${expanded ? "expanded" : ""}`} aria-expanded={expanded} aria-controls={controls} onMouseEnter={onPrefetch} onFocus={onPrefetch} onClick={() => onSelect ? onSelect() : open(part?.localId ? { kind: "movie", id: part.localId, library: true } : { kind: item.kind, id: item.id, library: false })} aria-label={`Details for ${item.title}`}>
    <div className="tile-poster">
      <Poster item={item} />
      {chip && <Chip tone={chip.tone} className="on-poster">{chip.label}</Chip>}
    </div>
    <div className="tile-body">
      <h3>{item.title}</h3>
      <p className="tile-detail">{year}{item.rating ? ` · ★ ${item.rating.toFixed(1)}` : ""}</p>
    </div>
  </button>;
}

/** Calendar entries, with a race weekend's sessions folded into one. */
export type AgendaGroup = { key: string; first: CalendarEntry; entries: CalendarEntry[] };
export function groupWeekends(entries: CalendarEntry[]): AgendaGroup[] {
  const groups = new Map<string, AgendaGroup>();
  for (const entry of entries) {
    const key = entry.type === "sport" && entry.episode?.roundName ? `sport-${entry.show.id}-${entry.episode.roundName}` : entry.key;
    const group = groups.get(key);
    if (group) group.entries.push(entry);
    else groups.set(key, { key, first: entry, entries: [entry] });
  }
  return [...groups.values()];
}

export function AgendaCard({ group }: { group: AgendaGroup }) {
  const open = useOpenTitle();
  const { first, entries } = group;
  const day = localDay(first);
  const date = new Date(`${day}T12:00:00`);
  const time = formatTime(first.timestamp);
  const weekend = first.type === "sport" && entries.length > 1;
  const kicker = first.type === "film" ? "Film" : first.type === "sport" ? first.show.title : first.title;
  const title = first.type === "sport" ? first.episode?.roundName ?? first.title : first.type === "film" ? first.title : first.episode?.title ?? first.subtitle;
  const detail = first.type === "sport"
    ? entries.map((entry) => entry.episode?.sessionName ?? entry.subtitle).join(" · ")
    : first.type === "film" ? first.subtitle : first.subtitle.split(" · ")[0];
  return <button className="agenda-card" onClick={() => open({ kind: first.show.kind, id: first.show.id, library: true })}>
    <div className="agenda-date">
      <span>{relativeDate(day)}</span>
      <strong>{date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</strong>
      {time && !weekend && <small><Clock3 size={12} />{time}</small>}
    </div>
    <Poster item={first.show} />
    <div className="agenda-copy">
      <p className={`kicker ${first.type}`}>{kicker}</p>
      <h3>{title}</h3>
      <p>{detail}</p>
    </div>
  </button>;
}

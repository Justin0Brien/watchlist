import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { api, errorMessage } from "../api";
import { markEpisode } from "../watch";
import { showToast } from "../toast";
import { EmptyState, formatTime, InlineError, LoadingBlock, localDay, Poster, relativeDate, useHistoryChanged, useOpenTitle, useStoredState } from "../ui";
import { canWatch, sessionGroup } from "../../shared/media";
import type { CalendarEntry } from "../../shared/types";

type View = "agenda" | "week" | "month";
type EntryType = CalendarEntry["type"];
const typeLabels: Array<[EntryType, string]> = [["episode", "TV"], ["sport", "Sport"], ["film", "Films"]];
const sessionGroups = ["Practice", "Qualifying", "Sprint", "Race", "Other"] as const;

const ymd = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const addDays = (date: Date, days: number) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };
const today = () => { const date = new Date(); date.setHours(12, 0, 0, 0); return date; };
const mondayOf = (date: Date) => addDays(date, -((date.getDay() + 6) % 7));
const fromDay = (day: string) => new Date(`${day}T12:00:00`);

function range(view: View, anchor: Date): { start: Date; end: Date } {
  if (view === "agenda") return { start: today(), end: addDays(today(), 60) };
  if (view === "week") { const start = mondayOf(anchor); return { start, end: addDays(start, 6) }; }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1, 12);
  const start = mondayOf(first);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 12);
  return { start, end: addDays(mondayOf(last), 6) };
}

export function CalendarPage() {
  const [view, setView] = useStoredState<View>("calendar.view", "agenda");
  const [types, setTypes] = useStoredState<EntryType[]>("calendar.types", ["episode", "sport", "film"]);
  const [sessions, setSessions] = useStoredState<string[]>("calendar.sessions", [...sessionGroups]);
  const [anchor, setAnchor] = useState(today);
  const [selected, setSelected] = useState<string>(() => ymd(today()));
  const [entries, setEntries] = useState<{ key: string; list: CalendarEntry[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { start, end } = range(view, anchor);
  const rangeKey = `${ymd(start)}_${ymd(end)}`;

  const load = useCallback(() => {
    // One day either side: a broadcast's local day can differ from its listed date.
    void api<CalendarEntry[]>(`/calendar?from=${ymd(addDays(start, -1))}&to=${ymd(addDays(end, 1))}`)
      .then((list) => { setEntries({ key: rangeKey, list }); setError(null); })
      .catch((reason) => setError(errorMessage(reason)));
  }, [rangeKey]);
  useEffect(load, [load]);
  useHistoryChanged(load);

  const shown = useMemo(() => (entries?.list ?? []).filter((entry) => {
    const day = localDay(entry);
    if (day < ymd(start) || day > ymd(end) || !types.includes(entry.type)) return false;
    return entry.type !== "sport" || sessions.includes(sessionGroup(entry.episode?.sessionName));
  }), [entries, types.join(), sessions.join(), rangeKey]);
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    for (const entry of shown) {
      const day = localDay(entry);
      map.set(day, [...(map.get(day) ?? []), entry]);
    }
    return map;
  }, [shown]);

  const toggle = <T,>(list: T[], value: T) => list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
  const step = (direction: number) => setAnchor(view === "week" ? addDays(anchor, 7 * direction) : new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1, 12));
  const heading = view === "week"
    ? `${start.toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${end.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
    : anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const loading = !entries || entries.key !== rangeKey;

  return <div className="page calendar-page">
    <div className="calendar-controls">
      <div className="segmented" role="tablist" aria-label="Calendar view">
        {(["agenda", "week", "month"] as const).map((value) => <button key={value} role="tab" aria-selected={view === value} className={view === value ? "active" : ""} onClick={() => setView(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}
      </div>
      <div className="chip-row inline" role="group" aria-label="Show">
        {typeLabels.map(([type, label]) => <button key={type} className={`tag-chip type-${type} ${types.includes(type) ? "selected" : ""}`} aria-pressed={types.includes(type)} onClick={() => setTypes(toggle(types, type))}>{label}</button>)}
      </div>
    </div>
    {types.includes("sport") && <div className="chip-row sessions" role="group" aria-label="Sport sessions">
      <span>Sessions</span>
      {sessionGroups.map((group) => <button key={group} className={`tag-chip small ${sessions.includes(group) ? "selected" : ""}`} aria-pressed={sessions.includes(group)} onClick={() => setSessions(toggle(sessions, group))}>{group}</button>)}
    </div>}

    {view !== "agenda" && <div className="period-nav">
      <button className="icon-button bordered" onClick={() => step(-1)} aria-label="Previous"><ChevronLeft size={18} /></button>
      <h2>{heading}</h2>
      <button className="icon-button bordered" onClick={() => step(1)} aria-label="Next"><ChevronRight size={18} /></button>
      <button className="button secondary small" onClick={() => { setAnchor(today()); setSelected(ymd(today())); }}>Today</button>
    </div>}

    {error ? <InlineError message={error} /> : loading ? <LoadingBlock /> : view === "agenda"
      ? byDay.size
        ? <div className="agenda">{[...byDay.entries()].map(([day, list]) => <DaySection key={day} day={day} entries={list} />)}</div>
        : <EmptyState icon={<CalendarDays />} title="Nothing coming up" text="New episodes of shows you're watching, sport sessions, and release dates of films you want to watch appear here." />
      : view === "week"
        ? <div className="week-grid">{Array.from({ length: 7 }, (_, index) => ymd(addDays(start, index))).map((day) => <DayColumn key={day} day={day} entries={byDay.get(day) ?? []} />)}</div>
        : <>
          <MonthGrid start={start} end={end} month={anchor.getMonth()} byDay={byDay} selected={selected} onSelect={setSelected} />
          {byDay.get(selected)?.length ? <DaySection day={selected} entries={byDay.get(selected)!} /> : <p className="result-line">Nothing on {fromDay(selected).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}.</p>}
        </>}
  </div>;
}

function DaySection({ day, entries }: { day: string; entries: CalendarEntry[] }) {
  const date = fromDay(day);
  const relative = relativeDate(day);
  return <section className="calendar-day">
    <div className="calendar-date">
      <strong>{date.toLocaleDateString(undefined, { day: "numeric" })}</strong>
      <span>{date.toLocaleDateString(undefined, { weekday: "long" })}, {date.toLocaleDateString(undefined, { month: "long" })}{/^(today|tomorrow|yesterday)$/.test(relative) ? ` · ${relative}` : ""}</span>
    </div>
    <div className="day-entries">{entries.map((entry) => <EntryRow key={entry.key} entry={entry} />)}</div>
  </section>;
}

function EntryRow({ entry }: { entry: CalendarEntry }) {
  const open = useOpenTitle();
  const [busy, setBusy] = useState(false);
  const episode = entry.episode;
  const watchable = episode && canWatch(episode);
  const time = formatTime(entry.timestamp);
  const toggleWatched = async () => {
    if (!episode) return;
    setBusy(true);
    try { await markEpisode(episode, !episode.watched, entry.type === "sport"); }
    catch (reason) { showToast({ message: errorMessage(reason), tone: "error" }); }
    finally { setBusy(false); }
  };
  return <article className={`entry-row type-${entry.type} ${episode?.watched ? "watched" : ""}`}>
    <button className="entry-open" onClick={() => open({ kind: entry.show.kind, id: entry.show.id, library: true })}>
      <Poster item={entry.show} />
      <div className="entry-copy">
        <p className="kicker">{entry.type === "film" ? "Film" : entry.title}</p>
        <h3>{entry.type === "film" ? entry.title : entry.type === "sport" ? entry.subtitle : episode?.title || entry.subtitle}</h3>
        <p>{[entry.type === "film" ? entry.subtitle : entry.type === "sport" ? episode?.venue : entry.subtitle.split(" · ")[0], time].filter(Boolean).join(" · ")}</p>
      </div>
    </button>
    {watchable && <div className="entry-meta">
      <button className={`check-button ${episode.watched ? "on" : ""}`} disabled={busy} onClick={() => void toggleWatched()} aria-pressed={episode.watched}
        aria-label={episode.watched ? "Watched; mark not watched" : "Mark watched"}><Check size={15} /><span className="label">{episode.watched ? "Watched" : "Mark watched"}</span></button>
    </div>}
  </article>;
}

function DayColumn({ day, entries }: { day: string; entries: CalendarEntry[] }) {
  const open = useOpenTitle();
  const date = fromDay(day);
  const isToday = day === ymd(today());
  return <section className={`day-column ${isToday ? "today" : ""} ${entries.length ? "" : "empty"}`}>
    <header><span>{date.toLocaleDateString(undefined, { weekday: "short" })}</span><strong>{date.getDate()}</strong></header>
    {entries.map((entry) => <button key={entry.key} className={`mini-entry type-${entry.type} ${entry.episode?.watched ? "watched" : ""}`} onClick={() => open({ kind: entry.show.kind, id: entry.show.id, library: true })}>
      <small>{formatTime(entry.timestamp) ?? (entry.type === "film" ? "Release" : "TBA")}</small>
      <strong>{entry.type === "sport" ? entry.episode?.roundName ?? entry.title : entry.title}</strong>
      <span>{entry.type === "sport" ? entry.episode?.sessionName : entry.subtitle.split(" · ")[0]}</span>
    </button>)}
  </section>;
}

function MonthGrid({ start, end, month, byDay, selected, onSelect }: {
  start: Date; end: Date; month: number; byDay: Map<string, CalendarEntry[]>; selected: string; onSelect: (day: string) => void;
}) {
  const days: Date[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) days.push(day);
  const todayKey = ymd(today());
  return <div className="month-grid" role="grid">
    {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => <div key={name} className="month-weekday" role="columnheader">{name}</div>)}
    {days.map((date) => {
      const key = ymd(date);
      const list = byDay.get(key) ?? [];
      return <button key={key} role="gridcell" className={`month-cell ${date.getMonth() !== month ? "outside" : ""} ${key === todayKey ? "today" : ""} ${key === selected ? "selected" : ""}`}
        onClick={() => onSelect(key)} aria-label={`${date.toLocaleDateString(undefined, { day: "numeric", month: "long" })}: ${list.length} ${list.length === 1 ? "item" : "items"}`}>
        <span className="day-number">{date.getDate()}</span>
        <span className="month-items">
          {list.slice(0, 3).map((entry) => <span key={entry.key} className={`month-item type-${entry.type}`}>{entry.type === "sport" ? entry.episode?.sessionName ?? entry.title : entry.title}</span>)}
          {list.length > 3 && <span className="month-more">+{list.length - 3}</span>}
        </span>
        <span className="month-dots" aria-hidden="true">{list.slice(0, 4).map((entry) => <i key={entry.key} className={`type-${entry.type}`} />)}</span>
      </button>;
    })}
  </div>;
}

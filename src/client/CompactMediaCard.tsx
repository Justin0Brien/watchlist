import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import {
  Bookmark,
  CalendarDays,
  Check,
  CircleHelp,
  Film,
  History,
  Play,
  RotateCcw,
  Tv,
} from "lucide-react";
import type { CardMedia } from "./MediaGrid";
import { cardTarget } from "./MediaGrid";
import { useCardMetadata } from "./card-metadata";
import {
  activityForLibrary,
  activityText,
  duration,
  type CardActivity,
} from "../shared/card-activity";

const aliases: Record<string, string> = {
  "Apple TV+": "Apple TV",
  "Amazon Prime Video": "Prime Video",
  Amazon: "Prime Video",
  "Disney Plus": "Disney+",
  "British Broadcasting Corporation": "BBC",
};
const icons = {
  completed: Check,
  viewed: History,
  resume: RotateCcw,
  available: Play,
  upcoming: CalendarDays,
  saved: Bookmark,
  caught_up: Check,
  finished: Check,
  unknown: CircleHelp,
};
function useFactsFit(year: string, service: string, score: string) {
  const ref = useRef<HTMLDivElement>(null),
    measure = useRef<HTMLSpanElement>(null);
  const [choice, setChoice] = useState({ service, score: true });
  useEffect(() => {
    const fit = () => {
      if (!ref.current || !measure.current) return;
      const style = getComputedStyle(ref.current),
        rootFont = parseFloat(
          getComputedStyle(document.documentElement).fontSize,
        );
      if (
        rootFont > 16 ||
        parseFloat(style.letterSpacing) > 0.5 ||
        parseFloat(style.lineHeight) > parseFloat(style.fontSize) * 1.6
      ) {
        setChoice({ service, score: true });
        return;
      }
      const width = (text: string) => {
        measure.current!.textContent = text;
        return measure.current!.getBoundingClientRect().width;
      };
      const available = ref.current.clientWidth;
      let selected = service,
        showScore = Boolean(score);
      const fits = () =>
        width([year, selected].filter(Boolean).join(" · ")) +
          (showScore ? width(`★ ${score}`) + 6 : 0) <=
        available + 0.5;
      if (!fits()) selected = aliases[service] ?? service;
      if (!fits()) showScore = false;
      if (!fits()) selected = "";
      setChoice((current) =>
        current.service === selected && current.score === showScore
          ? current
          : { service: selected, score: showScore },
      );
    };
    const observer = new ResizeObserver(fit);
    if (ref.current) observer.observe(ref.current);
    fit();
    document.fonts?.addEventListener("loadingdone", fit);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener("loadingdone", fit);
      window.removeEventListener("resize", fit);
    };
  }, [year, service, score]);
  return { ref, measure, ...choice };
}
export function CompactMediaCard({
  item,
  onSelect,
  onPrefetch,
  expanded,
  controls,
  now,
  timeZone,
  ratingSource,
}: {
  item: CardMedia;
  onSelect: () => void;
  onPrefetch?: () => void;
  expanded?: boolean;
  controls?: string;
  now: number;
  timeZone: string;
  ratingSource: "TMDB" | "IMDb";
}) {
  const { ref, data: extra } = useCardMetadata(
    item.kind,
    item.id,
    "date" in item,
  );
  const local = "jellyfinId" in item ? item : null;
  const year = String(
    ("date" in item
      ? item.date?.slice(0, 4)
      : "year" in item
        ? item.year
        : null) ?? "",
  );
  const imdb = "ratings" in item ? item.ratings?.imdb : extra?.ratings?.imdb;
  const parsedIMDb =
    imdb && /^(\d+(?:\.\d+)?)\s*\/\s*10$/.test(imdb)
      ? Number(imdb.split("/")[0])
      : null;
  const rawRating =
    ratingSource === "TMDB" && "rating" in item
      ? item.rating
      : ratingSource === "IMDb"
        ? parsedIMDb
        : null;
  const score =
    rawRating && rawRating > 0 && rawRating <= 10 ? rawRating.toFixed(1) : "";
  const runtime =
    ("runtimeMinutes" in item ? item.runtimeMinutes : null) ?? extra?.runtime;
  const activity: CardActivity =
    item.activity ??
    (local
      ? activityForLibrary(local, "library", now)
      : "availability" in item && item.availability === "in_library"
        ? { kind: "available", runtimeMinutes: runtime, shelf: "discover" }
        : { kind: "unknown", shelf: "discover" });
  const genre = "genres" in item ? item.genres?.[0] : null;
  const network = ("network" in item ? item.network : null) ?? extra?.network;
  const originalService =
    activity.shelf === "discover" ? (genre ?? network ?? "") : (network ?? "");
  const service =
    item.kind === "movie" && activity.shelf === "recent"
      ? duration(runtime)
      : originalService;
  const facts = useFactsFit(year, service, score);
  const activityModel = activityText(activity, item.kind, now, timeZone);
  const Icon = icons[activity.kind];
  const target = cardTarget(item);
  const factsId = useId(),
    activityId = useId();
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    onSelect();
  };
  return (
    <li className={`media-card ${expanded ? "expanded" : ""}`} ref={ref}>
      {item.imageUrl ? (
        <img
          className="card-poster"
          src={item.imageUrl}
          alt=""
          loading="lazy"
        />
      ) : (
        <div
          className="card-poster missing-poster"
          role="img"
          aria-label="Poster unavailable"
        >
          {item.kind === "movie" ? (
            <Film aria-hidden="true" />
          ) : (
            <Tv aria-hidden="true" />
          )}
        </div>
      )}
      <h3 className="card-heading">
        <a
          href={`/title/${target.kind}/${target.id}?library=${target.library ? 1 : 0}`}
          aria-expanded={expanded}
          aria-controls={controls}
          aria-describedby={`${factsId} ${activityId}`}
          onClick={click}
          onMouseEnter={onPrefetch}
          onFocus={onPrefetch}
        >
          {item.title}
        </a>
      </h3>
      <div
        className={`card-facts ${!year && !service && !score ? "is-empty" : ""}`}
        ref={facts.ref}
        id={factsId}
      >
        <span
          className="card-facts-left"
          aria-label={
            service && originalService === service
              ? `${year}${year ? ", " : ""}Catalogue network or genre: ${service}`
              : undefined
          }
        >
          {[year, facts.service].filter(Boolean).join(" · ")}
        </span>
        {score && facts.score && (
          <span
            className="card-score"
            aria-label={`${ratingSource} rating ${score} out of 10`}
          >
            <span aria-hidden="true">
              <i>★</i> {score}
            </span>
          </span>
        )}
        <span className="card-measure-clip" aria-hidden="true">
          <span className="card-fact-measure" ref={facts.measure} />
        </span>
      </div>
      <div className="card-activity" id={activityId} role="group">
        <span className="visually-hidden">{activityModel.spoken}</span>
        <Icon size={16} strokeWidth={2} aria-hidden="true" />
        <span className="card-activity-label" aria-hidden="true">
          {activityModel.left}
        </span>
        {activityModel.right &&
          (activityModel.dateTime ? (
            <time
              className="card-when"
              dateTime={activityModel.dateTime}
              aria-hidden="true"
            >
              {activityModel.right}
            </time>
          ) : (
            <span className="card-when" aria-hidden="true">
              {activityModel.right}
            </span>
          ))}
      </div>
    </li>
  );
}

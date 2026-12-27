import type { CardActivity } from "../shared/card-activity";
import { useCardClock } from "./card-clock";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { TitleDialog } from "./TitleDialog";
import { TitleContext, type TitleTarget } from "./ui";
import { fetchTitle } from "./title-prefetch";
import type { DiscoveryItem, LibraryItem, ShowRef } from "../shared/types";
import { CompactMediaCard as MediaCard } from "./CompactMediaCard";
export type CardMedia = (DiscoveryItem | LibraryItem | ShowRef) & {
  cardKey?: string;
  context?: string;
  activity?: CardActivity;
};
export const cardKey = (item: CardMedia) =>
  item.cardKey ??
  `${item.kind}-${"jellyfinId" in item || !("date" in item) ? "local" : "tmdb"}-${item.id}`;
export const cardTarget = (item: CardMedia): TitleTarget => ({
  kind: item.kind,
  id: item.id,
  library: !("date" in item),
});
export function MediaGrid({
  items,
  trailing,
  label = "Titles",
}: {
  items: CardMedia[];
  trailing?: ReactNode;
  label?: string;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const { now, timeZone } = useCardClock();
  const [selected, setSelected] = useState<string | null>(null);
  const [columns, setColumns] = useState(1);
  const selectedItem = items.find((item) => cardKey(item) === selected);
  const source = items.every((item) => "date" in item) ? "TMDB" : "IMDb";
  useEffect(() => {
    const measure = () => {
      if (grid.current) {
        const tracks = getComputedStyle(grid.current)
          .gridTemplateColumns.split(" ")
          .filter(Boolean);
        setColumns(Math.max(1, tracks.length));
      }
    };
    const observer = new ResizeObserver(measure);
    if (root.current) observer.observe(root.current);
    if (grid.current) observer.observe(grid.current);
    measure();
    document.fonts?.addEventListener("loadingdone", measure);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener("loadingdone", measure);
      window.removeEventListener("resize", measure);
    };
  }, []);
  useEffect(() => {
    const back = () => {
      setSelected(
        history.state?.watchlistGrid === id
          ? history.state.watchlistCard
          : null,
      );
      const position = history.state?.watchlistScroll;
      if (typeof position === "number")
        requestAnimationFrame(() => window.scrollTo(0, position));
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [id]);
  const choose = (item: CardMedia) => {
    history.replaceState(
      { ...history.state, watchlistScroll: window.scrollY },
      "",
      window.location.href,
    );
    const next = selected === cardKey(item) ? null : cardKey(item);
    history.pushState(
      {
        ...history.state,
        watchlistGrid: id,
        watchlistCard: next,
        watchlistScroll: window.scrollY,
      },
      "",
      window.location.href,
    );
    setSelected(next);
  };
  const close = () => {
    root.current
      ?.querySelector<HTMLAnchorElement>('a[aria-expanded="true"]')
      ?.focus();
    setSelected(null);
    history.replaceState(
      { ...history.state, watchlistCard: null },
      "",
      window.location.href,
    );
  };
  const children: ReactNode[] = [];
  items.forEach((item, index) => {
    children.push(
      <MediaCard
        key={cardKey(item)}
        item={item}
        now={now}
        timeZone={timeZone}
        ratingSource={source}
        expanded={selected === cardKey(item)}
        controls={`${id}-details`}
        onSelect={() => choose(item)}
        onPrefetch={() => {
          const target = cardTarget(item);
          void fetchTitle(target.kind, target.id, target.library).catch(
            () => {},
          );
        }}
      />,
    );
    if (
      selectedItem &&
      (index % columns === columns - 1 || index === items.length - 1) &&
      Math.floor(index / columns) ===
        Math.floor(items.indexOf(selectedItem) / columns)
    )
      children.push(
        <li
          key="details"
          id={`${id}-details`}
          className="media-details discover-inline"
        >
          <InlineMedia key={selected} item={selectedItem} onClose={close} />
        </li>,
      );
  });
  return (
    <div className="media-shelf" ref={root}>
      <ul className="media-grid" ref={grid} aria-label={label}>
        {children}
        {trailing}
      </ul>
    </div>
  );
}

export function InlineMedia({
  item,
  onClose,
}: {
  item: CardMedia;
  onClose: () => void;
}) {
  const original = cardTarget(item);
  const [target, setTarget] = useState(original);
  const same =
    target.id === original.id &&
    target.kind === original.kind &&
    target.library === original.library;
  const preview: DiscoveryItem = {
    awardTags: "awardTags" in item ? item.awardTags : [],
    id: item.id,
    kind: item.kind === "sport" ? "series" : item.kind,
    title: item.title,
    overview: ("overview" in item ? item.overview : null) ?? "",
    date:
      "date" in item
        ? item.date
        : "year" in item && item.year
          ? `${item.year}-01-01`
          : null,
    imageUrl: item.imageUrl,
    backdropUrl: null,
    rating:
      "rating" in item
        ? item.rating
        : "communityRating" in item
          ? (item.communityRating ?? null)
          : null,
  };
  return (
    <TitleContext.Provider value={setTarget}>
      {!same && (
        <button className="text-button" onClick={() => setTarget(original)}>
          ← Back to {item.title}
        </button>
      )}
      <TitleDialog
        key={`${target.kind}:${target.id}:${target.library}`}
        {...target}
        inline
        preview={same ? preview : undefined}
        onClose={onClose}
      />
    </TitleContext.Provider>
  );
}
export function MediaSection({
  title,
  items,
  action,
  initial = 4,
}: {
  title: string;
  items: CardMedia[];
  action?: ReactNode;
  initial?: number;
}) {
  const [limit, setLimit] = useState(initial);
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <details className="media-section" open aria-label={title}>
        <summary>
          <h2 id={headingId}>
            {title} <span className="muted small">({items.length})</span>
          </h2>
        </summary>
        {action && <div className="action-row">{action}</div>}
        <MediaGrid items={items.slice(0, limit)} label={title} />
        {!items.length && (
          <p className="muted">No titles in this section yet.</p>
        )}
        <div className="action-row">
          {limit < items.length && (
            <button
              className="button secondary"
              onClick={() => setLimit((value) => value + 4)}
            >
              More {title}
            </button>
          )}
          {limit > initial && (
            <button className="text-button" onClick={() => setLimit(initial)}>
              Show fewer
            </button>
          )}
        </div>
      </details>
    </section>
  );
}

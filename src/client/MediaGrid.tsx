import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { TitleDialog } from "./TitleDialog";
import { TitleContext, type TitleTarget } from "./ui";
import { fetchTitle } from "./title-prefetch";
import type { DiscoveryItem, LibraryItem, ShowRef } from "../shared/types";
import { MediaCard } from "./tiles";
export type CardMedia = (DiscoveryItem | LibraryItem | ShowRef) & {
  cardKey?: string;
  context?: string;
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
}: {
  items: CardMedia[];
  trailing?: ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [columns, setColumns] = useState(() =>
    matchMedia("(max-width: 600px)").matches ? 2 : 4,
  );
  useEffect(() => {
    const media = matchMedia("(max-width: 600px)");
    const update = () => setColumns(media.matches ? 2 : 4);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const selectedItem = items.find((item) => cardKey(item) === selected);
  return (
    <div className="media-grid" ref={root}>
      {Array.from({ length: Math.ceil(items.length / columns) }, (_, index) =>
        items.slice(index * columns, (index + 1) * columns),
      ).map((row, index) => (
        <Fragment key={index}>
          {row.map((item) => (
            <MediaCard
              key={cardKey(item)}
              item={item}
              expanded={selected === cardKey(item)}
              controls={`${id}-details`}
              onSelect={() =>
                setSelected((value) =>
                  value === cardKey(item) ? null : cardKey(item),
                )
              }
              onPrefetch={() => {
                const target = cardTarget(item);
                void fetchTitle(target.kind, target.id, target.library).catch(
                  () => {},
                );
              }}
            />
          ))}
          {selectedItem && row.some((item) => cardKey(item) === selected) && (
            <div id={`${id}-details`} className="discover-inline">
              <InlineMedia
                key={selected}
                item={selectedItem}
                onClose={() => {
                  root.current
                    ?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
                    ?.focus();
                  setSelected(null);
                }}
              />
            </div>
          )}
        </Fragment>
      ))}
      {trailing}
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
  return (
    <details className="media-section" open>
      <summary>
        {title} <span className="muted small">({items.length})</span>
      </summary>
      {action && <div className="action-row">{action}</div>}
      <MediaGrid items={items.slice(0, limit)} />
      {!items.length && <p className="muted">No titles in this section yet.</p>}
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
  );
}

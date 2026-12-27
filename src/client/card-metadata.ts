import { useEffect, useRef, useState } from "react";
import { fetchTitle } from "./title-prefetch";
import type { TitleDetails } from "../shared/types";
const queue: Array<() => Promise<unknown>> = [];
let active = 0;
function drain() {
  while (active < 2 && queue.length) {
    active++;
    void queue.shift()!()
      .catch(() => {})
      .finally(() => {
        active--;
        drain();
      });
  }
}
export function useCardMetadata(
  kind: "series" | "movie" | "sport",
  id: number,
  enabled: boolean,
) {
  const ref = useRef<HTMLButtonElement>(null);
  const [data, setData] = useState<TitleDetails | null>(null);
  useEffect(() => {
    let current = true;
    setData(null);
    if (!enabled) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        queue.push(async () => {
          if (!current) return;
          const value = await fetchTitle(kind, id, false);
          if (current) setData(value);
        });
        drain();
      },
      { rootMargin: "160px" },
    );
    if (ref.current) observer.observe(ref.current);
    return () => {
      current = false;
      observer.disconnect();
    };
  }, [kind, id, enabled]);
  return { ref, data };
}

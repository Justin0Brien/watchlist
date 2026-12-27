import { api } from "./api";
import type { MediaKind, TitleDetails } from "../shared/types";
const pending = new Map<string, Promise<TitleDetails>>();
const values = new Map<string, { at: number; data: TitleDetails }>();
export function cachedTitle(kind: MediaKind, id: number, library: boolean) {
  const entry = values.get(`${kind}:${id}:${library}`);
  return entry && Date.now() - entry.at < 120_000 ? entry.data : null;
}
export function fetchTitle(kind: MediaKind, id: number, library: boolean, fresh = false): Promise<TitleDetails> {
  const key = `${kind}:${id}:${library}`;
  const cached = !fresh && cachedTitle(kind, id, library);
  if (cached) return Promise.resolve(cached);
  if (!pending.has(key)) {
    const request = api<TitleDetails>(`/details/${kind}/${id}?library=${library ? 1 : 0}`).then(data => {
      if (values.size >= 100) values.delete(values.keys().next().value!);
      values.set(key, { at: Date.now(), data });
      return data;
    }).finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return pending.get(key)!;
}
export function clearTitlePrefetch() { values.clear(); }

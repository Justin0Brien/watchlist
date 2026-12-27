import { createHash } from "node:crypto";
import { db } from "./db";
import { getPrivateSettings } from "./settings";
import { integration } from "./integrations";

const pending = new Map<string, Promise<unknown>>();
const retryAfter = new Map<string, number>();
export function providerScope() {
  const settings = getPrivateSettings();
  const seerr = integration("seerr");
  return createHash("sha256").update(JSON.stringify([settings.country, settings.tmdbToken, seerr.url, seerr.key])).digest("hex").slice(0, 20);
}

/** Persist last good results; stale reads return immediately and refresh once. */
export async function cachedDiscovery<T>(key: string, loader: () => Promise<T>, ttl = 30 * 60_000): Promise<T> {
  const fullKey = `discover:${providerScope()}:${key}`;
  const row = db.prepare("SELECT data, updated_at FROM metadata_cache WHERE key=?").get(fullKey) as { data: string; updated_at: number } | undefined;
  const refresh = () => {
    if (!pending.has(fullKey)) {
      const request = Promise.resolve().then(loader).then(value => {
        db.prepare("INSERT INTO metadata_cache VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at").run(fullKey, JSON.stringify(value), Date.now());
        retryAfter.delete(fullKey);
        return value;
      }).catch(error => { retryAfter.set(fullKey, Date.now() + 60_000); throw error; }).finally(() => pending.delete(fullKey));
      pending.set(fullKey, request);
    }
    return pending.get(fullKey)! as Promise<T>;
  };
  if (row) {
    if (Date.now() - row.updated_at > ttl && Date.now() >= (retryAfter.get(fullKey) ?? 0)) {
      void refresh().catch(error => console.warn(`Discovery refresh failed (${key}):`, error instanceof Error ? error.message : error));
    }
    return JSON.parse(row.data) as T;
  }
  return refresh();
}

const queue = new Map<string, () => Promise<unknown>>();
const active = new Set<string>();
function drain() {
  while (active.size < 2 && queue.size) {
    const [key, loader] = queue.entries().next().value!;
    queue.delete(key); active.add(key);
    void loader().catch(() => { /* Foreground requests surface errors; background retries later. */ }).finally(() => { active.delete(key); drain(); });
  }
}
export function prefetchDiscovery(key: string, loader: () => Promise<unknown>) {
  if (active.has(key) || queue.has(key) || queue.size >= 64) return;
  queue.set(key, loader); drain();
}

/** Fresh Seerr reads after request actions replace cached request state too. */
export function rememberDiscovery(key: string, value: unknown) {
  db.prepare("INSERT INTO metadata_cache VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at")
    .run(`discover:${providerScope()}:${key}`, JSON.stringify(value), Date.now());
}

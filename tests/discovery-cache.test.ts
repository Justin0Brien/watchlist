import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
vi.mock("../src/server/settings", () => ({ getPrivateSettings: () => ({ country: "GB", tmdbToken: "token" }) }));
vi.mock("../src/server/integrations", () => ({ integration: () => ({ url: "http://seerr", key: "key" }) }));
let directory: string;
let cache: typeof import("../src/server/discovery-cache");
let db: typeof import("../src/server/db").db;
let closeDatabase: () => void;
beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "watchlist-discovery-cache-"));
  process.env.DATA_DIR = directory;
  cache = await import("../src/server/discovery-cache");
  ({ db, closeDatabase } = await import("../src/server/db"));
});
beforeEach(() => db.exec("DELETE FROM metadata_cache"));
afterAll(() => { closeDatabase(); fs.rmSync(directory, { recursive: true, force: true }); });

describe("persistent discovery cache", () => {
  it("deduplicates simultaneous cold requests and persists their result", async () => {
    let resolve!: (value: string[]) => void;
    const load = vi.fn(() => new Promise<string[]>(done => { resolve = done; }));
    const first = cache.cachedDiscovery("cold", load);
    const second = cache.cachedDiscovery("cold", load);
    await Promise.resolve();
    resolve(["first"]);
    expect(await first).toEqual(["first"]);
    expect(await second).toEqual(["first"]);
    expect(load).toHaveBeenCalledTimes(1);
    expect((db.prepare("SELECT COUNT(*) AS count FROM metadata_cache").get() as { count: number }).count).toBe(1);
  });
  it("reads persisted data without waiting for a provider", async () => {
    cache.rememberDiscovery("disk", ["saved"]);
    const load = vi.fn();
    expect(await cache.cachedDiscovery("disk", load)).toEqual(["saved"]);
    expect(load).not.toHaveBeenCalled();
  });
  it("returns stale data immediately while exactly one refresh runs", async () => {
    cache.rememberDiscovery("stale", ["old"]);
    db.prepare("UPDATE metadata_cache SET updated_at=0").run();
    let resolve!: (value: string[]) => void;
    const load = vi.fn(() => new Promise<string[]>(done => { resolve = done; }));
    expect(await cache.cachedDiscovery("stale", load)).toEqual(["old"]);
    expect(await cache.cachedDiscovery("stale", load)).toEqual(["old"]);
    resolve(["new"]);
    await vi.waitFor(() => expect(JSON.parse((db.prepare("SELECT data FROM metadata_cache").get() as { data: string }).data)).toEqual(["new"]));
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("keeps the last good result and backs off after a background failure", async () => {
    cache.rememberDiscovery("offline", ["saved"]);
    db.prepare("UPDATE metadata_cache SET updated_at=0").run();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const load = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await cache.cachedDiscovery("offline", load)).toEqual(["saved"]);
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(await cache.cachedDiscovery("offline", load)).toEqual(["saved"]);
    expect(load).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
  it("surfaces cold errors and allows a later retry", async () => {
    await expect(cache.cachedDiscovery("failed", async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    expect(await cache.cachedDiscovery("failed", async () => ["recovered"])).toEqual(["recovered"]);
  });
  it("limits background work to two requests and deduplicates queued titles", async () => {
    let running = 0;
    let maximum = 0;
    const releases: Array<() => void> = [];
    const loader = vi.fn(() => new Promise<void>(resolve => {
      running++;
      maximum = Math.max(maximum, running);
      releases.push(() => { running--; resolve(); });
    }));
    for (const key of ["a", "b", "c", "c"]) cache.prefetchDiscovery(key, loader);
    expect(loader).toHaveBeenCalledTimes(2);
    releases.shift()!();
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(3));
    while (releases.length) releases.shift()!();
    await vi.waitFor(() => expect(running).toBe(0));
    expect(maximum).toBe(2);
  });

});

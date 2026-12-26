import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/server/settings", () => ({ getPrivateSettings: () => ({ tmdbToken: "test-token" }) }));
vi.mock("../src/server/http", async importOriginal => ({ ...await importOriginal<typeof import("../src/server/http")>(), fetchJson: vi.fn() }));
let directory: string;
let people: typeof import("../src/server/people");
let db: typeof import("../src/server/db").db;
let closeDatabase: () => void;
let fetchJson: ReturnType<typeof vi.fn>;
const actor = { id: 10, name: "Test Actor", character: "Detective", profile_path: "/actor.jpg" };
const director = { id: 20, name: "Test Director", department: "Directing", job: "Director" };

beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "watchlist-people-"));
  process.env.DATA_DIR = directory;
  people = await import("../src/server/people");
  ({ db, closeDatabase } = await import("../src/server/db"));
  fetchJson = (await import("../src/server/http")).fetchJson as unknown as ReturnType<typeof vi.fn>;
});
afterAll(() => { closeDatabase(); fs.rmSync(directory, { recursive: true, force: true }); });
beforeEach(() => {
  db.exec("DELETE FROM credits; DELETE FROM people; DELETE FROM metadata_cache; DELETE FROM episodes; DELETE FROM media_items;");
  db.prepare("INSERT INTO media_items (id,jellyfin_id,kind,title,sort_title,tmdb_id) VALUES (1,'show','series','A Show','A Show','100')").run();
  db.prepare("INSERT INTO episodes (id,media_item_id,title,season_number,episode_number,watched,watched_at) VALUES (1,1,'Seen',1,1,1,'2026-01-01'), (2,1,'Unseen',1,2,0,NULL)").run();
  fetchJson.mockReset();
  fetchJson.mockImplementation(async (url: string) => {
    if (url.includes("person/")) return { name: "Test Actor", combined_credits: { cast: [{ id: 100, media_type: "tv", name: "A Show", character: "Detective" }, { id: 200, media_type: "movie", title: "A Film", character: "Friend" }] } };
    if (url.includes("/credits")) return { cast: [actor], guest_stars: [{ ...actor, character: "Guest" }], crew: [director] };
    return { name: "Seen", overview: "Synopsis", runtime: 45, air_date: "2026-01-01" };
  });
});

describe("people and episode credits", () => {
  it("merges aggregate roles and jobs without exposing episode totals", () => {
    const result = people.normaliseCredits({ cast: [{ ...actor, roles: [{ character: "A", episode_count: 3 }, { character: "B", episode_count: 9 }] }], crew: [{ ...director, jobs: [{ job: "Director" }, { job: "Producer" }] }] });
    expect(result.cast[0].roles).toEqual(["A", "B"]);
    expect(result.crew[0].roles).toEqual(["Director", "Producer"]);
    expect(JSON.stringify(result)).not.toContain("episode_count");
  });
  it("default series credits only fetch watched episodes", async () => {
    const result = await people.titleCredits("series", 100);
    expect(result.cast[0].roles).toEqual(["Detective", "Guest"]);
    expect(fetchJson.mock.calls.map(call => call[0])).toHaveLength(1);
    expect(fetchJson.mock.calls[0][0]).toContain("/season/1/episode/1/credits");
    expect(fetchJson.mock.calls[0][0]).not.toContain("aggregate_credits");
  });
  it("requires an explicit whole-series request for aggregate credits", async () => {
    await people.titleCredits("series", 100, true);
    expect(fetchJson.mock.calls[0][0]).toContain("/aggregate_credits");
  });
  it("never treats whole-series membership as a watched episode appearance", async () => {
    await people.titleCredits("series", 100, true);
    const person = await people.personDetails(10);
    expect(person.history[0]).toMatchObject({ verified: false, episodes: 0, roles: [] });
  });
  it("uses episode evidence and removes the match when that episode is unticked", async () => {
    await people.episodeDetails(1);
    expect((await people.personDetails(10)).history[0]).toMatchObject({ verified: true, episodes: 1 });
    db.prepare("UPDATE episodes SET watched=0 WHERE id=1").run();
    expect((await people.personDetails(10)).history).toEqual([]);
  });
  it("matches watched films but excludes unwatched films", async () => {
    db.prepare("INSERT INTO media_items (id,jellyfin_id,kind,title,sort_title,tmdb_id,watched) VALUES (2,'film','movie','A Film','A Film','200',0)").run();
    expect((await people.personDetails(10)).history.some(entry => entry.kind === "movie")).toBe(false);
    db.prepare("UPDATE media_items SET watched=1 WHERE id=2").run();
    expect((await people.personDetails(10)).history.find(entry => entry.kind === "movie")).toMatchObject({ verified: true, lastWatched: null, roles: ["Friend"] });
  });
  it("caches metadata without repeating remote requests", async () => {
    await people.episodeDetails(1);
    await people.episodeDetails(1);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });
});

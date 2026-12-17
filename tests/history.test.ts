import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JellyfinItem } from "../src/server/jellyfin";

let tempDirectory: string;
let repository: typeof import("../src/server/repository");
let history: typeof import("../src/server/history");
let db: typeof import("../src/server/db").db;
let closeDatabase: typeof import("../src/server/db").closeDatabase;

const show: JellyfinItem = { Id: "show", Name: "The Rookie", SortName: "Rookie", Type: "Series", ProductionYear: 2018, ProviderIds: { Tvdb: "350665" }, UserData: { Played: false } };
const ep = (number: number, played?: string): JellyfinItem => ({
  Id: `rookie-${number}`, Name: `Episode ${number}`, Type: "Episode", SeriesId: "show", ParentIndexNumber: 1, IndexNumber: number,
  PremiereDate: "2020-01-01T20:00:00Z", UserData: { Played: Boolean(played), LastPlayedDate: played },
});
const film: JellyfinItem = { Id: "film", Name: "Dune: Part Two", SortName: "Dune Part Two", Type: "Movie", ProductionYear: 2024, PremiereDate: "2024-03-01T00:00:00Z", ProviderIds: { Tmdb: "693134" }, UserData: { Played: false } };

beforeAll(async () => {
  tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "watchlist-history-"));
  process.env.DATA_DIR = tempDirectory;
  repository = await import("../src/server/repository");
  history = await import("../src/server/history");
  ({ db, closeDatabase } = await import("../src/server/db"));
  repository.importJellyfinItems([show, ep(1), ep(2), ep(3), ep(4), film]);
});

afterAll(() => {
  closeDatabase();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
});

const media = (title: string) => repository.listMedia().find((item) => item.title === title)!;
const events = () => db.prepare("SELECT COUNT(*) AS count FROM watch_events").get() as { count: number };

describe("viewing history", () => {
  it("records one ticked episode as watched today, and several at once with no date", () => {
    const rookie = media("The Rookie");
    const [first, second, third] = repository.listEpisodes(rookie.id);
    history.setEpisodesWatched(rookie.id, { type: "ids", ids: [first.id] }, true);
    const single = repository.listEpisodes(rookie.id)[0];
    expect(single.watchedAt?.slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
    expect(repository.listRecentViewing().map((viewing) => viewing.episode?.id)).toContain(first.id);

    const before = events().count;
    const change = history.setEpisodesWatched(rookie.id, { type: "ids", ids: [second.id, third.id] }, true);
    expect(change.changed).toBe(2);
    const bulk = repository.listEpisodes(rookie.id).filter((episode) => [second.id, third.id].includes(episode.id));
    expect(bulk.every((episode) => episode.watched && episode.watchedAt === null)).toBe(true);
    expect(events().count).toBe(before);
  });

  it("undoes exactly what a bulk mark changed", () => {
    const rookie = media("The Rookie");
    const beforeEpisodes = repository.listEpisodes(rookie.id).map(({ id, watched, watchedAt }) => ({ id, watched, watchedAt }));
    const change = history.setEpisodesWatched(rookie.id, { type: "aired" }, true);
    expect(change.changed).toBe(1);
    history.restoreHistory(change.previous);
    expect(repository.listEpisodes(rookie.id).map(({ id, watched, watchedAt }) => ({ id, watched, watchedAt }))).toEqual(beforeEpisodes);
  });

  it("keeps an un-ticked episode unwatched when Jellyfin still reports an older playback", () => {
    const rookie = media("The Rookie");
    repository.importJellyfinItems([show, ep(1), ep(2), ep(3), ep(4, "2024-05-01T20:00:00Z"), film]);
    const fourth = repository.listEpisodes(rookie.id).find((episode) => episode.episodeNumber === 4)!;
    expect(fourth.watched).toBe(true);
    expect(fourth.watchedAt).toBe("2024-05-01T20:00:00Z");

    history.setEpisodesWatched(rookie.id, { type: "ids", ids: [fourth.id] }, false);
    repository.importJellyfinItems([show, ep(1), ep(2), ep(3), ep(4, "2024-05-01T20:00:00Z"), film]);
    expect(repository.listEpisodes(rookie.id).find((episode) => episode.id === fourth.id)?.watched).toBe(false);

    // A newer playback in Jellyfin wins.
    const later = new Date(Date.now() + 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    repository.importJellyfinItems([show, ep(1), ep(2), ep(3), ep(4, later), film]);
    expect(repository.listEpisodes(rookie.id).find((episode) => episode.id === fourth.id)?.watched).toBe(true);
  });

  it("treats Jellyfin 'mark series played' as bulk, not as watching", () => {
    const stamp = "2025-06-01T10:15:00Z";
    const other: JellyfinItem = { ...show, Id: "other", Name: "Elsbeth", SortName: "Elsbeth", ProviderIds: { Tvdb: "423700" } };
    const episodes = [1, 2, 3].map((number) => ({ ...ep(number, stamp.replace("15:00", `15:${String(number * 7).padStart(2, "0")}`)), Id: `elsbeth-${number}`, SeriesId: "other" }));
    repository.importJellyfinItems([show, ep(1), ep(2), ep(3), ep(4), film, other, ...episodes]);
    const elsbeth = media("Elsbeth");
    expect(repository.listEpisodes(elsbeth.id).every((episode) => episode.watched && episode.watchedAt === null)).toBe(true);
    expect(repository.listRecentViewing().some((viewing) => viewing.show.id === elsbeth.id)).toBe(false);
  });

  it("records films as watched today or seen before, and Undo restores Want to watch", () => {
    const dune = media("Dune: Part Two");
    repository.updateMedia(dune.id, { wantToWatch: true });
    const today = history.setFilmWatched(dune.id, true, "today");
    expect(repository.getMedia(dune.id)).toMatchObject({ watched: true, wantToWatch: false });
    expect(repository.getMedia(dune.id)?.lastWatchedAt?.slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
    history.restoreHistory(today.previous);
    expect(repository.getMedia(dune.id)).toMatchObject({ watched: false, wantToWatch: true });

    history.setFilmWatched(dune.id, true, "earlier");
    expect(repository.getMedia(dune.id)).toMatchObject({ watched: true, lastWatchedAt: null });
    expect(repository.listRecentViewing().some((viewing) => viewing.show.id === dune.id)).toBe(false);
  });

  it("does not let films be marked Watching or shows Want to watch", () => {
    const dune = media("Dune: Part Two");
    const rookie = media("The Rookie");
    expect(() => repository.updateMedia(dune.id, { trackingStatus: "archived" })).toThrow();
    expect(() => repository.updateMedia(rookie.id, { wantToWatch: true })).toThrow();
  });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { episodeCode, normaliseGenres, seriesState, sessionGroup, splitSportTitle } from "../src/shared/media";

let tempDirectory: string;
let awards: typeof import("../src/server/awards");
let requests: typeof import("../src/server/requests");
let closeDatabase: () => void;

beforeAll(async () => {
  tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "watchlist-shared-"));
  process.env.DATA_DIR = tempDirectory;
  awards = await import("../src/server/awards");
  requests = await import("../src/server/requests");
  ({ closeDatabase } = await import("../src/server/db"));
});
afterAll(() => {
  closeDatabase();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
});

describe("display helpers", () => {
  it("splits sport event titles into round and session", () => {
    expect(splitSportTitle("Abu Dhabi Grand Prix - Practice 1")).toEqual({ round: "Abu Dhabi Grand Prix", session: "Practice 1" });
    expect(splitSportTitle("São Paulo Grand Prix - Sprint Qualifying (2026-11-07)")).toEqual({ round: "São Paulo Grand Prix", session: "Sprint Qualifying" });
    expect(sessionGroup("Sprint Qualifying")).toBe("Sprint");
    expect(sessionGroup("Qualifying")).toBe("Qualifying");
    expect(sessionGroup("Race")).toBe("Race");
  });

  it("merges genre spellings into one tag each", () => {
    expect(normaliseGenres(["Sci-Fi", "Science Fiction", "Sci-Fi & Fantasy", "Game Show", "Games & Quizzes", "Reality-TV", "Reality TV"]))
      .toEqual(["Sci-fi", "Fantasy", "Quiz & game shows", "Reality"]);
  });

  it("shows specials numbered by TVmaze id as specials", () => {
    expect(episodeCode({ seasonNumber: 8, episodeNumber: 6 })).toBe("S8 E6");
    expect(episodeCode({ seasonNumber: 72, episodeNumber: 3838382 })).toBe("S72 special");
  });

  it("reads show status from any service", () => {
    expect(seriesState("Ended")).toBe("ended");
    expect(seriesState("Returning Series")).toBe("continuing");
    expect(seriesState("In Development")).toBe("upcoming");
  });
});

describe("awards", () => {
  it("turns Wikidata award names and OMDb text into tags", () => {
    expect(awards.tagsFromAwardLabels(["Academy Award for Best Picture", "BAFTA Award for Best Film"]).sort())
      .toEqual(["BAFTA winner", "Best Picture", "Oscar winner"]);
    expect(awards.tagsFromOmdbAwards("Won 2 Oscars. 85 wins & 120 nominations total")).toContain("Oscar winner");
    expect(awards.tagsFromOmdbAwards("Nominated for 3 Oscars. 10 wins total")).not.toContain("Oscar winner");
    expect(awards.tagsFromOmdbAwards("Won 4 Primetime Emmys. 30 wins total")).toContain("Emmy winner");
  });
});

describe("request wording", () => {
  const past = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

  it("explains a requested film that is still in cinemas", () => {
    const state = requests.requestState("movie", 1, {
      id: 1, releases: { results: [{ iso_3166_1: "GB", release_dates: [{ type: 3, release_date: `${past(2)}T00:00:00.000Z` }] }] },
      mediaInfo: { status: 3, requests: [{ id: 84, status: 2 }] },
    }, null, []);
    expect(state).toMatchObject({ state: "waiting_release", label: "Requested", tone: "pending", canCancel: true, primary: null });
    expect(state.detail).toMatch(/^In cinemas since .* · no streaming or disc date announced yet$/);
  });

  it("says a show is in the library while its season is airing", () => {
    const episode = (number: number, date: string) => ({
      id: number, title: `E${number}`, seasonNumber: 4, episodeNumber: number, airDate: date, airTimestamp: null, runtimeMinutes: null,
      watched: false, watchedAt: null, inLibrary: date < past(0), overview: null, imageUrl: null, roundName: null, sessionName: null, venue: null,
    });
    const state = requests.requestState("series", 2, {
      id: 2, seasons: [{ seasonNumber: 4, name: "Season 4", episodeCount: 3 }], mediaInfo: { status: 4, seasons: [{ seasonNumber: 4, status: 4 }] },
    }, null, [episode(1, past(14)), episode(2, past(7)), episode(3, future(7))]);
    expect(state).toMatchObject({ state: "airing", label: "In library", tone: "good", detail: "Season 4 airing · 2 of 3 episodes so far" });
  });
});

import { describe, it, expect } from "vitest";
import {
  activityForLibrary,
  activityText,
  duration,
  midnightDelay,
  viewingDate,
  validViewingAt,
} from "../src/shared/card-activity";
import type { LibraryItem, EpisodeSummary } from "../src/shared/types";
const now = Date.parse("2026-12-27T12:00:00Z");
const ep = (season: number, number: number, inLibrary = true) =>
  ({
    seasonNumber: season,
    episodeNumber: number,
    inLibrary,
    runtimeMinutes: 36,
    airDate: "2026-01-01",
    airTimestamp: null,
  }) as EpisodeSummary;
const show = (extra: Partial<LibraryItem> = {}) =>
  ({
    kind: "series",
    trackingStatus: "following",
    watchedEpisodeCount: 2,
    airedEpisodeCount: 8,
    releasedSetKnown: true,
    seriesState: "continuing",
    nextToWatch: null,
    nextEpisode: null,
    ...extra,
  }) as LibraryItem;
describe("compact card activity", () => {
  it("uses the next eligible episode, including gaps and split seasons", () => {
    const item = show({ nextToWatch: ep(3, 7) });
    const activity = activityForLibrary(item, "next", now);
    expect(
      activityText(activity, "series", now, "Europe/London"),
    ).toMatchObject({ left: "S3 E7", right: "36 min" });
  });
  it("does not call an unavailable episode playable or a continuing show caught up", () => {
    expect(
      activityForLibrary(show({ nextToWatch: ep(1, 3, false) }), "next", now)
        .kind,
    ).toBe("unknown");
    expect(
      activityForLibrary(
        show({ airedEpisodeCount: 0, watchedEpisodeCount: 0 }),
        "next",
        now,
      ).kind,
    ).toBe("saved");
  });
  it("only distinguishes finished from caught up with confirmed series finality", () => {
    expect(
      activityForLibrary(show({ watchedEpisodeCount: 8 }), undefined, now).kind,
    ).toBe("caught_up");
    expect(
      activityForLibrary(
        show({ watchedEpisodeCount: 8, seriesState: "ended" }),
        undefined,
        now,
      ).kind,
    ).toBe("finished");
  });
  it("does not infer caught-up status from a partial imported episode list", () => {
    expect(
      activityForLibrary(
        show({ watchedEpisodeCount: 8, releasedSetKnown: false }),
        "library",
        now,
      ).kind,
    ).toBe("unknown");
  });
  it("does not turn episode totals into playback time remaining", () => {
    const activity = activityForLibrary(
      show({ progressPercent: 75, nextToWatch: ep(2, 5) }),
      "next",
      now,
    );
    expect(activityText(activity, "series", now, "Europe/London").right).toBe(
      "36 min",
    );
  });
  it("keeps an actual viewing date on recent partial events and remaining time on continue", () => {
    const activity = {
      kind: "resume",
      episode: ep(2, 5),
      at: "2026-12-26T20:00:00Z",
      remainingMinutes: 17.1,
    } as const;
    expect(
      activityText(
        { ...activity, shelf: "recent" },
        "series",
        now,
        "Europe/London",
      ).right,
    ).toBe("Yesterday");
    expect(
      activityText(
        { ...activity, shelf: "next" },
        "series",
        now,
        "Europe/London",
      ).right,
    ).toBe("18 min left");
  });
  it("represents unknown completion and missing episode numbers honestly", () => {
    expect(
      activityText(
        { kind: "viewed", shelf: "recent", at: "2026-12-25" },
        "series",
        now,
        "Europe/London",
      ).left,
    ).toBe("Viewed");
    expect(
      activityText(
        {
          kind: "completed",
          episode: { seasonNumber: 1, episodeNumber: 99999 },
        },
        "series",
        now,
        "Europe/London",
      ).left,
    ).toBe("Episode watched");
  });
  it("retains actual sport session labels rather than inventing TV episode codes", () => {
    expect(
      activityText(
        {
          kind: "available",
          episode: {
            seasonNumber: 2026,
            episodeNumber: 3,
            sessionName: "Race",
          },
        },
        "sport",
        now,
        "Europe/London",
      ).left,
    ).toBe("Race");
  });
  it("formats durations without inventing missing or zero runtimes", () => {
    expect(duration(102)).toBe("1h 42m");
    expect(duration(60)).toBe("1h");
    expect(duration(null)).toBe("");
    expect(duration(0)).toBe("");
  });
});
describe("viewer calendar dates", () => {
  it("uses local calendar days across summer time and UTC boundaries", () => {
    expect(
      viewingDate(
        "2026-06-30T23:30:00Z",
        Date.parse("2026-07-01T00:30:00Z"),
        "Europe/London",
      ),
    ).toBe("Today");
    expect(viewingDate("2026-12-26T23:00:00Z", now, "Europe/London")).toBe(
      "Yesterday",
    );
  });
  it("uses day counts and includes the year only when required", () => {
    expect(viewingDate("2026-12-21", now)).toBe("6 days ago");
    expect(viewingDate("2026-12-20", now)).toBe("20 Dec");
    expect(viewingDate("2025-12-20", now)).toBe("20 Dec 2025");
  });
  it("omits unknown dates and future timestamps", () => {
    expect(viewingDate(null, now)).toBe("");
    expect(viewingDate("2026-12-28T01:00:00Z", now)).toBe("");
    expect(validViewingAt("not a date", now)).toBe(false);
  });
  it("treats date-only records as dates in the viewer calendar, including UTC+14", () => {
    const instant = Date.parse("2026-12-26T12:00:00Z");
    expect(viewingDate("2026-12-27", instant, "Pacific/Kiritimati")).toBe(
      "Today",
    );
  });
  it("schedules the next local midnight correctly on 23 and 25 hour days", () => {
    expect(
      midnightDelay(Date.parse("2026-03-29T00:00:00Z"), "Europe/London") /
        3600000,
    ).toBeCloseTo(23, 3);
    expect(
      midnightDelay(Date.parse("2026-10-24T23:00:00Z"), "Europe/London") /
        3600000,
    ).toBeCloseTo(25, 3);
  });
});

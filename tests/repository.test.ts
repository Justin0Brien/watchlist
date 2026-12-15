import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JellyfinItem } from "../src/server/jellyfin";

let tempDirectory: string;
let repository: typeof import("../src/server/repository");
let closeDatabase: typeof import("../src/server/db").closeDatabase;

const series: JellyfinItem = {
  Id: "series-1",
  Name: "Durable History",
  SortName: "Durable History",
  Type: "Series",
  ProductionYear: 2024,
  ProviderIds: { Tvdb: "1234" },
  UserData: { Played: false },
};

function episode(played: boolean): JellyfinItem {
  return {
    Id: "episode-1",
    Name: "The Beginning",
    Type: "Episode",
    SeriesId: "series-1",
    ParentIndexNumber: 1,
    IndexNumber: 1,
    PremiereDate: "2024-01-01T20:00:00Z",
    UserData: {
      Played: played,
      LastPlayedDate: played ? "2024-02-01T21:00:00Z" : undefined,
    },
  };
}

beforeAll(async () => {
  tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "watchlist-test-"));
  process.env.DATA_DIR = tempDirectory;
  repository = await import("../src/server/repository");
  ({ closeDatabase } = await import("../src/server/db"));
});

afterAll(() => {
  closeDatabase();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
});

describe("local watch history", () => {
  it("does not erase a watched episode when Jellyfin later reports it unwatched", () => {
    repository.importJellyfinItems([series, episode(true)]);
    const item = repository.listMedia()[0];
    expect(item.watchedEpisodeCount).toBe(1);

    repository.importJellyfinItems([series, episode(false)]);
    expect(repository.getMedia(item.id)?.watchedEpisodeCount).toBe(1);
  });

  it("keeps tracking choices separate from Jellyfin imports", () => {
    const item = repository.listMedia()[0];
    repository.updateMedia(item.id, { trackingStatus: "archived" });
    repository.importJellyfinItems([series, episode(false)]);
    expect(repository.getMedia(item.id)?.trackingStatus).toBe("archived");
  });

  it("retains titles that disappear from Jellyfin", () => {
    const item = repository.listMedia()[0];
    repository.importJellyfinItems([]);
    const retained = repository.getMedia(item.id);
    expect(retained?.title).toBe("Durable History");
    expect(retained?.missingFromJellyfin).toBe(true);
  });
});

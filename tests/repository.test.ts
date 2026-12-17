import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JellyfinItem } from "../src/server/jellyfin";
import { cleanTitle } from "../src/shared/media";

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
  it("stores integration keys encrypted and never returns them in public settings", async () => {
    const {saveIntegration, integration, publicIntegrations} = await import("../src/server/integrations");
    const {db} = await import("../src/server/db");
    saveIntegration("radarr", {url:"http://localhost:7878/", apiKey:"test-secret-value"});
    expect(integration("radarr")).toEqual({url:"http://localhost:7878",key:"test-secret-value"});
    expect(JSON.stringify(publicIntegrations())).not.toContain("test-secret-value");
    expect((db.prepare("SELECT value FROM settings WHERE key = 'radarr_api_key'").get() as {value:string}).value).not.toContain("test-secret-value");
    saveIntegration("radarr", {url:"http://localhost:7878"});
    expect(integration("radarr").key).toBe("test-secret-value");
    saveIntegration("radarr", {url:"http://localhost:7878",clearApiKey:true});
    expect(integration("radarr").key).toBe("");
  });
  it("adds Sonarr metadata without treating downloaded episodes as watched", async () => {
    const {cacheArrItems, importArrEpisodes} = await import("../src/server/integrations");
    const metadataSeries = {...series, Id: "metadata-series", Name: "ZZZ Metadata", SortName: "ZZZ Metadata", ProviderIds: {Tvdb: "34567"}};
    repository.importJellyfinItems([metadataSeries]);
    const item = repository.listMedia().find(entry => entry.jellyfinId === metadataSeries.Id)!;
    cacheArrItems("sonarr", [{id: 7, title: metadataSeries.Name, tvdbId: 34567, tmdbId: 567, status: "ended", statistics: {episodeFileCount: 50}}]);
    importArrEpisodes(item.id, [{title: "New metadata", seasonNumber: 1, episodeNumber: 8, airDate: "2020-01-01"}]);
    expect(repository.getMedia(item.id)?.seriesStatus).toBe("ended");
    expect(repository.listEpisodes(item.id).find(entry => entry.episodeNumber === 8)?.watched).toBe(false);
  });

  it("rejects duplicate requests but permits missing seasons of a partly available series", async () => {
    const {validateRequest} = await import("../src/server/seerr");
    const title = {id: 1, seasons: [{seasonNumber: 1, name: "One"}, {seasonNumber: 2, name: "Two"}], mediaInfo: {status: 4, seasons: [{seasonNumber: 1, status: 5}]}};
    expect(validateRequest(title, "tv", [2, 2])).toEqual([2]);
    expect(validateRequest({...title, mediaInfo: {...title.mediaInfo, status: 5}}, "tv", [2])).toEqual([2]);
    expect(() => validateRequest(title, "tv", [1])).toThrow("already requested");
    expect(() => validateRequest(title, "tv", [99])).toThrow();
    expect(() => validateRequest({id: 1, mediaInfo: {status: 5}}, "movie")).toThrow("already available");
  });
  it("removes folder metadata while retaining the actual display title", () => {
    expect(cleanTitle("Clarkson’s Farm (2021) [tvdbid-378165]")).toBe("Clarkson’s Farm");
    expect(cleanTitle("Star Trek: Discovery")).toBe("Star Trek: Discovery");
  });
  it("marks only aired episodes watched without changing interest", async () => {
    const { setEpisodesWatched } = await import("../src/server/history");
    const future = { ...episode(false), Id: "future-episode", IndexNumber: 2, PremiereDate: "2099-01-01T20:00:00Z", LocationType: "Virtual" };
    repository.importJellyfinItems([series, episode(false), future]);
    const item = repository.listMedia()[0];
    repository.updateMedia(item.id, { trackingStatus: "archived" });
    setEpisodesWatched(item.id, { type: "aired" }, true);
    const episodes = repository.listEpisodes(item.id);
    expect(episodes.find(e => e.episodeNumber === 1)?.watched).toBe(true);
    const upcoming = episodes.find(e => e.episodeNumber === 2)!;
    expect(upcoming.watched).toBe(false);
    expect(() => setEpisodesWatched(item.id, { type: "ids", ids: [upcoming.id] }, true)).toThrow("not aired");
    expect(repository.getMedia(item.id)?.trackingStatus).toBe("archived");
    // Aired-only counts: the announced episode is not part of "1 of 1".
    expect(repository.getMedia(item.id)).toMatchObject({ airedEpisodeCount: 1, watchedEpisodeCount: 1, upcomingEpisodeCount: 1 });
  });

  it("deduplicates Netflix overlap and matches an individual episode, not the whole show", async () => {
    const {importNetflix} = await import("../src/server/netflix");
    const csv = 'Title,Date\n"Durable History: Season 1: The Beginning","12/14/26"\n';
    expect(importNetflix(csv).added).toBe(1);
    expect(importNetflix(csv).duplicates).toBe(1);
    const item = repository.listMedia()[0];
    expect(repository.listEpisodes(item.id).find(e => e.episodeNumber === 2)?.watched).toBe(false);
  });
  it("does not erase a watched episode when Jellyfin later reports it unwatched", () => {
    repository.importJellyfinItems([series, episode(true)]);
    const item = repository.listMedia()[0];
    expect(item.watchedEpisodeCount).toBe(1);

    repository.importJellyfinItems([series, episode(false)]);
    expect(repository.getMedia(item.id)?.watchedEpisodeCount).toBe(1);
  });

  it("retains a Netflix-only series when Jellyfin later adds it", async () => {
    const {importNetflix} = await import("../src/server/netflix");
    importNetflix('Title,Date\n"Zebra Netflix: Season 1: Pilot","12/1/26"\n');
    const original = repository.listMedia().find(item => item.title === "Zebra Netflix")!;
    expect(original.importedViewingCount).toBe(1);
    repository.importJellyfinItems([{...series, Id: "zebra", Name: "Zebra Netflix (2020) [tvdbid-77]"}]);
    const updated = repository.getMedia(original.id)!;
    expect(updated.jellyfinId).toBe("zebra");
    expect(updated.trackingStatus).toBe("archived");
    expect(updated.importedViewingCount).toBe(1);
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

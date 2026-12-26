import { describe, expect, it } from "vitest";
import { discoveryFilters } from "../src/shared/discovery";

describe("discovery filters", () => {
  it("uses equivalent network and rating filters for both providers", () => {
    const options = { kind: "series", sort: "rating", period: "released", source: 2552, page: 2 } as const;
    expect(discoveryFilters(options, "2026-12-26", "2027-03-26")).toEqual({
      page: "2", sort_by: "vote_average.desc", "first_air_date.lte": "2026-12-26", with_networks: "2552", "vote_count.gte": "100",
    });
    expect(discoveryFilters(options, "2026-12-26", "2027-03-26", true)).toEqual({
      page: "2", sortBy: "vote_average.desc", firstAirDateLte: "2026-12-26", network: "2552", voteCountGte: "100",
    });
  });
  it("orders upcoming films soonest first without excluding unrated releases", () => {
    expect(discoveryFilters({ kind: "movie", sort: "latest", period: "upcoming", page: 1 }, "2026-12-26", "2027-03-26")).toEqual({
      page: "1", sort_by: "primary_release_date.asc", "primary_release_date.gte": "2026-12-26", "primary_release_date.lte": "2027-03-26",
    });
  });
  it("keeps future titles out of latest releases and requires some audience votes", () => {
    expect(discoveryFilters({ kind: "movie", sort: "latest", period: "released", page: 1 }, "2026-12-26", "2027-03-26", true)).toEqual({
      page: "1", sortBy: "primary_release_date.desc", primaryReleaseDateLte: "2026-12-26", voteCountGte: "10",
    });
  });
});

export const discoverySources = [
  { id: 213, name: "Netflix" }, { id: 2552, name: "Apple TV" },
  { id: 453, name: "Hulu" }, { id: 2739, name: "Disney+" },
  { id: 4330, name: "Paramount+" }, { id: 1024, name: "Prime Video" },
  { id: 4, name: "BBC One" }, { id: 332, name: "BBC Two" },
];
export type DiscoverySort = "popular" | "latest" | "rating";
export interface BrowseOptions {
  kind: "series" | "movie";
  sort: DiscoverySort;
  period: "released" | "upcoming";
  source?: number;
  page: number;
}
/** Equivalent filters for direct TMDB and Seerr's discover API. */
export function discoveryFilters(options: BrowseOptions, today: string, horizon: string, seerr = false): Record<string, string> {
  const tv = options.kind === "series";
  const sort = options.sort === "rating" ? "vote_average.desc" : options.sort === "latest"
    ? `${tv ? "first_air_date" : "primary_release_date"}.${options.period === "upcoming" ? "asc" : "desc"}` : "popularity.desc";
  const date = tv ? (seerr ? "firstAirDate" : "first_air_date.") : (seerr ? "primaryReleaseDate" : "primary_release_date.");
  return {
    page: String(options.page), [seerr ? "sortBy" : "sort_by"]: sort,
    [date + (seerr ? "Lte" : "lte")]: options.period === "upcoming" ? horizon : today,
    ...(options.period === "upcoming" ? { [date + (seerr ? "Gte" : "gte")]: today } : {}),
    ...(options.source ? { [seerr ? "network" : "with_networks"]: String(options.source) } : {}),
    ...((options.sort === "rating" || (options.sort === "latest" && options.period === "released"))
      ? { [seerr ? "voteCountGte" : "vote_count.gte"]: options.sort === "rating" ? "100" : "10" } : {}),
  };
}

import { awardDiscovery } from "./award-discovery";
import { discoveryFilters, discoverySources, type BrowseOptions } from "../shared/discovery";
import { browseTmdb, fetchDiscovery } from "./tmdb";
import { browseSeerr, seerrDiscovery } from "./seerr";
import { personalDiscovery, withoutHidden } from "./discover";
import { integration } from "./integrations";
import { getPrivateSettings } from "./settings";
import { cachedDiscovery, prefetchDiscovery } from "./discovery-cache";
import { remoteTitle } from "./details";
import { HttpError } from "./http";
import type { DiscoveryData, DiscoveryItem } from "../shared/types";

function warmTitles(items: DiscoveryItem[]) {
  for (const item of items.slice(0, 4)) prefetchDiscovery(`title:${item.kind}:${item.id}`, () => remoteTitle(item.kind, item.id));
}
export async function discoveryOverview(): Promise<DiscoveryData> {
  const settings = getPrivateSettings();
  if (!integration("seerr").key && !settings.tmdbToken) return { providerReady: false, trendingShows: [], upcomingShows: [], trendingMovies: [], upcomingMovies: [] };
  const data = await cachedDiscovery("overview", async () => {
    if (integration("seerr").key) {
      try { return await seerrDiscovery(); } catch (error) { if (!settings.tmdbToken) throw error; }
    }
    return fetchDiscovery(settings.tmdbToken!, settings.country);
  });
  const result = { ...data, trendingShows: withoutHidden(data.trendingShows), upcomingShows: withoutHidden(data.upcomingShows), trendingMovies: withoutHidden(data.trendingMovies), upcomingMovies: withoutHidden(data.upcomingMovies) };
  warmTitles([...result.trendingShows.slice(0, 2), ...result.trendingMovies.slice(0, 2)]);
  return result;
}
export async function discoveryBrowse(options: BrowseOptions) {
  const settings = getPrivateSettings();
  const result = await cachedDiscovery(`browse:${JSON.stringify([options.kind, options.sort, options.period, options.source ?? null, options.page])}`, async () => {
    const today = new Date().toISOString().slice(0, 10);
    const horizon = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    if (integration("seerr").key) {
      try { return await browseSeerr(options.kind, discoveryFilters(options, today, horizon, true)); }
      catch (error) { if (!settings.tmdbToken) throw error; }
    }
    if (settings.tmdbToken) return browseTmdb(settings.tmdbToken, options.kind, discoveryFilters(options, today, horizon));
    throw new HttpError("Connect discovery in Settings", 400);
  });
  const filtered = { ...result, items: withoutHidden(result.items) };
  warmTitles(filtered.items);
  return filtered;
}
export async function discoveryPersonal() {
  // Filtering on every read respects hides made after the cache was written.
  const rows = await cachedDiscovery("personal", personalDiscovery, 60 * 60_000);
  const filtered = rows.map(row => ({ ...row, items: withoutHidden(row.items) })).filter(row => row.items.length);
  warmTitles(filtered.flatMap(row => row.items.slice(0, 1)));
  return filtered;
}
export function startDiscoveryWarmer() {
  const warm = () => {
    if (!integration("seerr").key && !getPrivateSettings().tmdbToken) return;
    prefetchDiscovery("overview", discoveryOverview);
    prefetchDiscovery("personal", discoveryPersonal);
    for (const source of discoverySources) prefetchDiscovery(`source:${source.id}`, () => discoveryBrowse({ kind: "series", sort: "latest", period: "released", source: source.id, page: 1 }));
    for (const kind of ["series", "movie"] as const) for (const period of ["released", "upcoming"] as const)
      prefetchDiscovery(`${kind}:${period}`, () => discoveryBrowse({ kind, period, sort: "latest", page: 1 }));
    if(getPrivateSettings().tmdbToken)prefetchDiscovery("awards:best-picture",()=>awardDiscovery("best-picture"));
  };
  const initial = setTimeout(warm, 3000);
  const timer = setInterval(warm, 30 * 60_000);
  return () => { clearTimeout(initial); clearInterval(timer); };
}

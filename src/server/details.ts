import { cachedDiscovery } from "./discovery-cache";
import { db } from "./db";
import { getPrivateSettings } from "./settings";
import { fetchJson, HttpError } from "./http";
import { findMediaByTmdb, getMedia, listEpisodes } from "./repository";
import { integration } from "./integrations";
import { mapSeerrItem, seerrCollection, seerrTitle, seerrSeason, updateRequestCache, type SeerrTitle, type TitleKind } from "./seerr";
import { filmReleases, requestState } from "./requests";
import { setEpisodesWatched, setFilmWatched } from "./history";
import { cleanTitle, seriesState, seriesStateLabel } from "../shared/media";
import type { CollectionDetails, LibraryItem, MediaKind, TitleDetails, TrackingStatus } from "../shared/types";

export function remoteTitle(kind: TitleKind, tmdbId: number): Promise<SeerrTitle | null> {
  return cachedDiscovery(`title:${kind}:${tmdbId}`, () => fetchRemoteTitle(kind, tmdbId), 60 * 60_000);
}
async function fetchRemoteTitle(kind: TitleKind, tmdbId: number): Promise<SeerrTitle | null> {
  if (integration("seerr").key) {
    try {
      const title = await seerrTitle(kind, tmdbId);
      updateRequestCache(kind, tmdbId, title);
      return title;
    } catch { /* Fall back to TMDB. */ }
  }
  const token = getPrivateSettings().tmdbToken;
  if (!token) return null;
  const raw = await fetchJson<Record<string, any>>(`https://api.themoviedb.org/3/${kind === "series" ? "tv" : "movie"}/${tmdbId}?append_to_response=credits,external_ids,release_dates&language=en-GB`, { headers: { Authorization: `Bearer ${token}` } });
  return {
    voteAverage: raw.vote_average,
    numberOfSeasons: raw.number_of_seasons, numberOfEpisodes: raw.number_of_episodes,
    runtime: raw.runtime, episodeRunTime: raw.episode_run_time, tagline: raw.tagline, productionCompanies: raw.production_companies, productionCountries: raw.production_countries,
    id: raw.id, title: raw.title, name: raw.name, overview: raw.overview, posterPath: raw.poster_path, backdropPath: raw.backdrop_path,
    releaseDate: raw.release_date, firstAirDate: raw.first_air_date, status: raw.status, genres: raw.genres, networks: raw.networks,
    seasons: raw.seasons?.map((season: any) => ({ seasonNumber: season.season_number, name: season.name, episodeCount: season.episode_count, airDate: season.air_date })),
    credits: raw.credits, externalIds: { tvdbId: raw.external_ids?.tvdb_id, imdbId: raw.external_ids?.imdb_id ?? raw.imdb_id },
    originalLanguage: raw.original_language, collection: raw.belongs_to_collection,
    releases: raw.release_dates, inProduction: raw.in_production,
  };
}

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const languageName = (code: string | null | undefined) => {
  if (!code) return null;
  try { return languageNames.of(code) ?? null; } catch { return null; }
};

export async function titleDetails(kind: MediaKind, id: number, library = false): Promise<TitleDetails> {
  let local: LibraryItem | null = library ? getMedia(id) : null;
  if (library && !local) throw new HttpError("Title not found", 404);
  const actualKind: MediaKind = local?.kind ?? kind;
  const tmdbId = library ? local?.tmdbId ?? null : id;
  const remoteKind: TitleKind | null = actualKind === "sport" ? null : actualKind;
  let remote: SeerrTitle | null = null;
  if (tmdbId && remoteKind) {
    try { remote = await remoteTitle(remoteKind, tmdbId); }
    catch (error) { if (!local) throw error; }
  }
  if (!local && tmdbId && remoteKind) local = findMediaByTmdb(remoteKind, tmdbId);
  if (!remote && !local) throw new HttpError("Title metadata is unavailable; check the Seerr/TMDB connection", 503);

  const episodes = local && local.kind !== "movie" ? listEpisodes(local.id) : [];
  const country = getPrivateSettings().country;
  const releaseDates = actualKind === "movie" ? filmReleases(remote, tmdbId, country) : null;
  if (local && releaseDates) {
    db.prepare("UPDATE media_items SET release_cinema = COALESCE(?, release_cinema), release_digital = COALESCE(?, release_digital), release_physical = COALESCE(?, release_physical) WHERE id = ?")
      .run(releaseDates.cinema, releaseDates.digital, releaseDates.physical, local.id);
  }
  const date = remote?.releaseDate || remote?.firstAirDate || local?.premiereDate || null;
  const title = remote?.title || remote?.name || local?.title || "Unknown title";
  const statusLabel = actualKind === "movie"
    ? filmStatus(releaseDates)
    : seriesStateLabel(seriesState(remote?.status ?? local?.seriesStatus));
  const viewingEntries = local
    ? db.prepare("SELECT title, watched_on AS watchedOn FROM netflix_history WHERE media_item_id = ? ORDER BY watched_on DESC").all(local.id) as Array<{ title: string; watchedOn: string }>
    : [];
  const imdbId = remote?.externalIds?.imdbId ?? (local ? (db.prepare("SELECT imdb_id FROM media_items WHERE id = ?").get(local.id) as { imdb_id: string | null }).imdb_id : null);
  return {
    kind: actualKind,
    tmdbRating: remote?.voteAverage && remote.voteAverage>0 && remote.voteAverage<=10 ? remote.voteAverage : null,
    seasonCount: remote?.numberOfSeasons ?? (remote?.seasons?.filter(season=>season.seasonNumber>0).length || local?.seasonCount || null),
    episodeCount: remote?.numberOfEpisodes ?? (remote?.seasons?.reduce((total,season)=>total+(season.seasonNumber>0?season.episodeCount??0:0),0) || local?.episodeCount || null),
    title: cleanTitle(title),
    overview: remote?.overview || local?.overview || "",
    imageUrl: local?.imageUrl ?? (remote?.posterPath ? `https://image.tmdb.org/t/p/w500${remote.posterPath}` : null),
    year: date ? Number(date.slice(0, 4)) : local?.year ?? null,
    date,
    statusLabel,
    network: remote?.networks?.[0]?.name ?? local?.network ?? null,
    genres: (remote?.genres?.map((genre) => genre.name) ?? local?.genres ?? []).slice(0, 4),
    cast: actualKind === "movie" ? (remote?.credits?.cast ?? []).slice(0, 8).map((member) => member.name) : [],
    runtime: remote?.runtime ?? remote?.episodeRunTime?.[0] ?? local?.runtimeMinutes ?? null,
    tagline: remote?.tagline ?? null,
    productionCompanies: remote?.productionCompanies?.map(company => company.name) ?? [],
    countries: remote?.productionCountries?.map(country => country.name) ?? [],
    originalLanguage: languageName(remote?.originalLanguage),
    tmdbId,
    local,
    episodes,
    request: remoteKind ? requestState(remoteKind, tmdbId, integration("seerr").key ? remote : null, local, episodes) : null,
    requestServiceReady: Boolean(integration("seerr").key && remote),
    releaseDates,
    streamingProviders: remote?.watchProviders?.find((provider) => provider.iso_3166_1 === country)?.flatrate?.map((provider) => provider.name) ?? [],
    viewingEntries,
    awardTags: local?.awardTags ?? [],
    awardsText: local?.awardsText ?? null,
    ratings: local?.ratings ?? {},
    collection: remote?.collection ? { name: remote.collection.name, tmdbId: remote.collection.id } : null,
    hiddenFromDiscover: Boolean(tmdbId && remoteKind && db.prepare("SELECT 1 FROM discover_hidden WHERE media_type = ? AND tmdb_id = ?").get(remoteKind === "series" ? "tv" : "movie", tmdbId)),
    links: {
      tmdb: tmdbId && remoteKind ? `https://www.themoviedb.org/${remoteKind === "series" ? "tv" : "movie"}/${tmdbId}` : null,
      imdb: imdbId ? `https://www.imdb.com/title/${imdbId}/` : null,
      wikipedia: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(`${cleanTitle(title)} ${actualKind === "movie" ? "film" : actualKind === "sport" ? "" : "television series"}`.trim())}`,
      manage: remoteKind && tmdbId && integration("seerr").url ? `${integration("seerr").url}/${remoteKind === "series" ? "tv" : "movie"}/${tmdbId}` : null,
    },
  };
}

function filmStatus(releases: { cinema: string | null; digital: string | null; physical: string | null } | null): string | null {
  if (!releases) return null;
  const now = Date.now();
  const past = (value: string | null) => Boolean(value && new Date(value).getTime() <= now);
  if (past(releases.digital) || past(releases.physical)) return "Released";
  if (past(releases.cinema)) return "In cinemas";
  if (releases.cinema) return "Coming soon";
  return null;
}

/** Create (or find) a local record for a title that is not in Jellyfin. */
export async function ensureLocal(kind: TitleKind, tmdbId: number, trackingStatus: TrackingStatus, withEpisodes: boolean): Promise<number> {
  const existing = findMediaByTmdb(kind, tmdbId);
  if (existing) {
    if (withEpisodes && kind === "series") await importSeerrEpisodes(existing.id, tmdbId);
    return existing.id;
  }
  const remote = await remoteTitle(kind, tmdbId);
  if (!remote) throw new HttpError("Connect Seerr or TMDB first", 400);
  const title = remote.title || remote.name || "Untitled";
  const date = remote.releaseDate || remote.firstAirDate || null;
  const releases = kind === "movie" ? filmReleases(remote, tmdbId, getPrivateSettings().country) : null;
  const inserted = db.prepare(`INSERT INTO media_items (
      jellyfin_id, kind, title, sort_title, year, overview, premiere_date, poster_url, tmdb_id, tvdb_id, imdb_id, genres,
      original_language, network, series_status, tracking_status, missing_from_jellyfin, release_cinema, release_digital, release_physical
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).run(
    `tmdb:${kind}:${tmdbId}`, kind, title, title, date ? Number(date.slice(0, 4)) : null, remote.overview ?? null, date,
    remote.posterPath ? `https://image.tmdb.org/t/p/w500${remote.posterPath}` : null, String(tmdbId),
    remote.externalIds?.tvdbId ? String(remote.externalIds.tvdbId) : null, remote.externalIds?.imdbId ?? null,
    remote.genres?.length ? JSON.stringify(remote.genres.map((genre) => genre.name)) : null,
    languageName(remote.originalLanguage), remote.networks?.[0]?.name ?? null, kind === "series" ? remote.status ?? null : null,
    trackingStatus, releases?.cinema ?? null, releases?.digital ?? null, releases?.physical ?? null,
  );
  const mediaId = Number(inserted.lastInsertRowid);
  if (kind === "series" && withEpisodes) await importSeerrEpisodes(mediaId, tmdbId, remote);
  return mediaId;
}

export async function importSeerrEpisodes(mediaId: number, tmdbId: number, remote?: SeerrTitle | null, onlySeasons?: number[]) {
  const title = remote ?? await remoteTitle("series", tmdbId);
  const token = getPrivateSettings().tmdbToken;
  const insert = db.prepare(`INSERT INTO episodes (media_item_id, title, season_number, episode_number, air_date, overview)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(media_item_id, season_number, episode_number) DO UPDATE SET
    air_date = COALESCE(episodes.air_date, excluded.air_date), overview = COALESCE(episodes.overview, excluded.overview)`);
  for (const season of (title?.seasons ?? []).filter((entry) => entry.seasonNumber > 0 && (!onlySeasons || onlySeasons.includes(entry.seasonNumber)))) {
    let episodes: Array<{ name: string; seasonNumber: number; episodeNumber: number; airDate?: string; overview?: string }> = [];
    if (integration("seerr").key) episodes = (await seerrSeason(tmdbId, season.seasonNumber)).episodes;
    else if (token) {
      const result = await fetchJson<{ episodes: any[] }>(`https://api.themoviedb.org/3/tv/${tmdbId}/season/${season.seasonNumber}`, { headers: { Authorization: `Bearer ${token}` } });
      episodes = result.episodes.map((episode) => ({ name: episode.name, seasonNumber: episode.season_number, episodeNumber: episode.episode_number, airDate: episode.air_date, overview: episode.overview }));
    }
    db.transaction(() => {
      for (const episode of episodes) insert.run(mediaId, episode.name, episode.seasonNumber, episode.episodeNumber, episode.airDate || null, episode.overview || null);
    })();
  }
  if (!onlySeasons && (title?.seasons?.length ?? 0) > 0 && (integration("seerr").key || token)) db.prepare("UPDATE media_items SET schedule_complete=1 WHERE id=?").run(mediaId);
}

/** "I've seen this" for a title that is not in the library. */
export async function recordExternalWatched(kind: TitleKind, tmdbId: number, when: "today" | "earlier" = "earlier") {
  const mediaId = await ensureLocal(kind, tmdbId, "archived", true);
  const change = kind === "movie" ? setFilmWatched(mediaId, true, when) : setEpisodesWatched(mediaId, { type: "aired" }, true);
  return { ...change, item: getMedia(mediaId) };
}

/** Want to watch (films) or Watching (shows) for a title found on Discover. */
export async function trackExternal(kind: TitleKind, tmdbId: number, changes: { wantToWatch?: boolean; trackingStatus?: TrackingStatus }) {
  const mediaId = await ensureLocal(kind, tmdbId, changes.trackingStatus ?? "archived", kind === "series" && changes.trackingStatus === "following");
  if (kind === "movie" && changes.wantToWatch !== undefined) db.prepare("UPDATE media_items SET want_to_watch = ? WHERE id = ?").run(changes.wantToWatch ? 1 : 0, mediaId);
  if (kind === "series" && changes.trackingStatus) db.prepare("UPDATE media_items SET tracking_status = ? WHERE id = ?").run(changes.trackingStatus, mediaId);
  return getMedia(mediaId);
}

export function setDiscoverHidden(kind: TitleKind, tmdbId: number, hidden: boolean) {
  const type = kind === "series" ? "tv" : "movie";
  if (hidden) db.prepare("INSERT OR IGNORE INTO discover_hidden (media_type, tmdb_id) VALUES (?, ?)").run(type, tmdbId);
  else db.prepare("DELETE FROM discover_hidden WHERE media_type = ? AND tmdb_id = ?").run(type, tmdbId);
}

/** Every film in a TMDB collection, released or announced, with your own status for each. */
export async function collectionDetails(tmdbId: number): Promise<CollectionDetails> {
  if (!integration("seerr").key) throw new HttpError("Connect a request service in Settings to see whole collections", 400);
  const collection = await seerrCollection(tmdbId);
  const parts = collection.parts
    .filter((part) => !part.video)
    .sort((a, b) => (a.releaseDate || "9999").localeCompare(b.releaseDate || "9999"))
    .map((part) => {
      const local = findMediaByTmdb("movie", part.id);
      return { ...mapSeerrItem(part, "movie"), localId: local?.id ?? null, watched: local?.watched ?? false, wantToWatch: local?.wantToWatch ?? false };
    });
  return { id: collection.id, name: collection.name, parts };
}

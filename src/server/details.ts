import { db } from "./db";
import { getPrivateSettings } from "./settings";
import { fetchJson, HttpError } from "./http";
import { getMedia, listEpisodes } from "./repository";
import { integration, cachedAvailability } from "./integrations";
import { seerrTitle, seerrSeason, availabilityLabel, isRequestable, type SeerrTitle } from "./seerr";
import { updateMedia } from "./repository";

export async function recordExternalWatched(kind: "series" | "movie", tmdbId: number) {
  const details = await titleDetails(kind, tmdbId);
  const token = getPrivateSettings().tmdbToken;
  if (!token && !integration("seerr").key) throw new HttpError("Connect Seerr or TMDB first", 400);
  if (!details.date || new Date(details.date).getTime() > Date.now()) throw new HttpError("Title has not been released", 400);
  const seasons: Array<any> = [];
  if (kind === "series") for (const season of details.seasons) {
    if (integration("seerr").key) {
      const result = await seerrSeason(tmdbId, season.number);
      seasons.push(...result.episodes.map(episode => ({name: episode.name, season_number: episode.seasonNumber, episode_number: episode.episodeNumber, air_date: episode.airDate, overview: episode.overview})));
      continue;
    }
    const result = await fetchJson<{episodes: any[]}>(`https://api.themoviedb.org/3/tv/${tmdbId}/season/${season.number}`, {headers: {Authorization: `Bearer ${token}`}});
    seasons.push(...result.episodes);
  }
  return db.transaction(() => {
    let mediaId = details.local?.id;
    if (!mediaId) {
      const inserted = db.prepare(`INSERT INTO media_items (jellyfin_id, kind, title, sort_title, tmdb_id, premiere_date, overview, series_status, tracking_status, missing_from_jellyfin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'archived', 1)`).run(`tmdb:${kind}:${tmdbId}`, kind, details.title, details.title, String(tmdbId), details.date || null, details.overview, details.status || null);
      mediaId = Number(inserted.lastInsertRowid);
    }
    const insert = db.prepare(`INSERT INTO episodes (media_item_id, title, season_number, episode_number, air_date, overview) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(media_item_id, season_number, episode_number) DO NOTHING`);
    for (const episode of seasons) insert.run(mediaId, episode.name, episode.season_number, episode.episode_number, episode.air_date || null, episode.overview || null);
    return updateMedia(mediaId, {watched: true});
  })();
}

export async function titleDetails(kind: "series" | "movie", id: number, library = false) {
  const item = library ? getMedia(id) : null;
  if (library && !item) throw new HttpError("Title not found", 404);
  const row = library ? db.prepare("SELECT tmdb_id, tvdb_id FROM media_items WHERE id = ?").get(id) as {tmdb_id: string | null; tvdb_id: string | null} : null;
  const tmdbId = library ? row?.tmdb_id ? Number(row.tmdb_id) : null : id;
  const token = getPrivateSettings().tmdbToken;
  let remote: Record<string, any> | null = null;
  let seerr: SeerrTitle | null = null;
  if (tmdbId && integration("seerr").key) {
    try {
      seerr = await seerrTitle(kind, tmdbId);
      remote = {...seerr, poster_path: seerr.posterPath, release_date: seerr.releaseDate, first_air_date: seerr.firstAirDate,
        seasons: seerr.seasons?.map(season => ({name: season.name, season_number: season.seasonNumber}))};
    } catch { /* Fall back to TMDB or local metadata. */ }
  }
  if (!remote && tmdbId && token) {
    try {
      remote = await fetchJson(`${"https://api.themoviedb.org/3"}/${kind === "series" ? "tv" : "movie"}/${tmdbId}?append_to_response=credits,external_ids&language=en-GB`, { headers: { Authorization: `Bearer ${token}` } });
    } catch (error) { if (!library) throw error; }
  }
  const matched = !library && tmdbId ? db.prepare("SELECT id FROM media_items WHERE tmdb_id = ? AND kind = ?").get(String(tmdbId), kind) as {id: number} | undefined : null;
  const local = item || (matched ? getMedia(matched.id) : null);
  if (!remote && !local) throw new HttpError("Title metadata is unavailable; check the Seerr/TMDB connection", 503);
  const availability = cachedAvailability(kind, tmdbId, row?.tvdb_id);
  const seerrStatus = seerr?.mediaInfo?.status;
  return {
    title: remote?.title || remote?.name || local?.title || "Unknown title",
    overview: remote?.overview || local?.overview || "",
    imageUrl: remote?.poster_path ? `https://image.tmdb.org/t/p/w500${remote.poster_path}` : local?.imageUrl,
    date: remote?.release_date || remote?.first_air_date || local?.premiereDate,
    status: remote?.status || local?.seriesStatus,
    genres: (remote?.genres || []).map((g: {name: string}) => g.name),
    cast: (remote?.credits?.cast || []).slice(0, 8).map((c: {name: string}) => c.name),
    seasons: (remote?.seasons || []).filter((s: {season_number: number}) => s.season_number > 0).map((s: {season_number: number; name: string}) => {
      const status = seerr?.mediaInfo?.seasons?.find(season => season.seasonNumber === s.season_number)?.status;
      return { number: s.season_number, name: s.name, availability: seerr ? availabilityLabel(status) : null,
        requestable: Boolean(seerr && isRequestable(status) && seerrStatus !== 6) };
    }),
    tmdbId, kind, local,
    episodes: local?.kind === "series" ? listEpisodes(local.id) : [],
    viewingEntries: local ? db.prepare("SELECT title, watched_on AS watchedOn FROM netflix_history WHERE media_item_id = ? ORDER BY watched_on DESC").all(local.id) : [],
    seerrReady: Boolean(seerr),
    requestable: Boolean(seerr && (kind === "series" ? seerrStatus !== 6 && seerr.seasons?.some(season => season.seasonNumber > 0 && isRequestable(seerr?.mediaInfo?.seasons?.find(s => s.seasonNumber === season.seasonNumber)?.status)) : isRequestable(seerrStatus))),
    availability: seerr ? availabilityLabel(seerrStatus) : null,
    libraryAvailability: availability || null,
    streamingProviders: seerr?.watchProviders?.find(provider => provider.iso_3166_1 === getPrivateSettings().country)?.flatrate?.map(provider => provider.name) || [],
    seerrUrl: integration("seerr").url || null,
    tmdbUrl: tmdbId ? `https://www.themoviedb.org/${kind === "series" ? "tv" : "movie"}/${tmdbId}` : null,
    wikipediaSearchUrl: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent((remote?.title || remote?.name || local?.title || "") + (kind === "series" ? " television series" : " film"))}`,
  };
}

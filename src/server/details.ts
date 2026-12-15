import { db } from "./db";
import { getPrivateSettings } from "./settings";
import { fetchJson, HttpError } from "./http";
import { getMedia, listEpisodes } from "./repository";
import { integration } from "./integrations";
import { updateMedia } from "./repository";

export async function recordExternalWatched(kind: "series" | "movie", tmdbId: number) {
  const details = await titleDetails(kind, tmdbId);
  const token = getPrivateSettings().tmdbToken;
  if (!token) throw new HttpError("TMDB token required", 400);
  if (!details.date || new Date(details.date).getTime() > Date.now()) throw new HttpError("Title has not been released", 400);
  const seasons: Array<any> = [];
  if (kind === "series") for (const season of details.seasons) {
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
  const row = library ? db.prepare("SELECT tmdb_id FROM media_items WHERE id = ?").get(id) as {tmdb_id: string | null} : null;
  const tmdbId = library ? row?.tmdb_id ? Number(row.tmdb_id) : null : id;
  const token = getPrivateSettings().tmdbToken;
  let remote: Record<string, any> | null = null;
  if (tmdbId && token) {
    try {
      remote = await fetchJson(`${"https://api.themoviedb.org/3"}/${kind === "series" ? "tv" : "movie"}/${tmdbId}?append_to_response=credits,external_ids&language=en-GB`, { headers: { Authorization: `Bearer ${token}` } });
    } catch (error) { if (!library) throw error; }
  }
  const matched = !library && tmdbId ? db.prepare("SELECT id FROM media_items WHERE tmdb_id = ? AND kind = ?").get(String(tmdbId), kind) as {id: number} | undefined : null;
  const local = item || (matched ? getMedia(matched.id) : null);
  return {
    title: remote?.title || remote?.name || local?.title || "Unknown title",
    overview: remote?.overview || local?.overview || "",
    imageUrl: remote?.poster_path ? `https://image.tmdb.org/t/p/w500${remote.poster_path}` : local?.imageUrl,
    date: remote?.release_date || remote?.first_air_date || local?.premiereDate,
    status: remote?.status || local?.seriesStatus,
    genres: (remote?.genres || []).map((g: {name: string}) => g.name),
    cast: (remote?.credits?.cast || []).slice(0, 8).map((c: {name: string}) => c.name),
    seasons: (remote?.seasons || []).filter((s: {season_number: number}) => s.season_number > 0).map((s: {season_number: number; name: string}) => ({ number: s.season_number, name: s.name })),
    tmdbId, kind, local,
    episodes: local?.kind === "series" ? listEpisodes(local.id) : [],
    viewingEntries: local ? db.prepare("SELECT title, watched_on AS watchedOn FROM netflix_history WHERE media_item_id = ? ORDER BY watched_on DESC").all(local.id) : [],
    seerrReady: Boolean(integration("seerr").key),
    seerrUrl: integration("seerr").url || null,
    tmdbUrl: tmdbId ? `https://www.themoviedb.org/${kind === "series" ? "tv" : "movie"}/${tmdbId}` : null,
    wikipediaSearchUrl: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent((remote?.title || remote?.name || local?.title || "") + (kind === "series" ? " television series" : " film"))}`,
  };
}

import { db } from "./db";
import { integration, serviceJson } from "./integrations";
import { splitSportTitle } from "../shared/media";

interface SportarrLeague {
  id: number;
  externalId?: string;
  name: string;
  sport?: string;
  monitored?: boolean;
  posterUrl?: string | null;
  logoUrl?: string | null;
  description?: string | null;
}

interface SportarrEvent {
  id: number;
  title: string;
  leagueId: number;
  seasonNumber: number;
  episodeNumber: number;
  round?: string | null;
  eventDate?: string | null;
  venue?: string | null;
  location?: string | null;
  monitored?: boolean;
  hasFile?: boolean;
  status?: string;
  thumbUrl?: string | null;
}

/** "lg-000278" -> 900000278, the id Sportarr gives Jellyfin in the TVDB slot. */
export function leagueTvdbId(league: Pick<SportarrLeague, "externalId">): string | null {
  const match = league.externalId?.match(/(\d+)$/);
  return match ? String(900_000_000 + Number(match[1])) : null;
}

/**
 * Sportarr lists every event in a league's history (Formula 1 goes back to
 * 1950), so keep last season onwards plus anything you have a file for.
 */
export function relevantEvents(events: SportarrEvent[], now = new Date()): SportarrEvent[] {
  const fromSeason = now.getUTCFullYear() - 1;
  return events.filter((event) => event.seasonNumber >= fromSeason || event.hasFile);
}

/** Future sessions are often listed at 00:00 UTC before the real time is known. */
function eventTime(event: SportarrEvent): { date: string | null; timestamp: string | null } {
  if (!event.eventDate) return { date: null, timestamp: null };
  const date = event.eventDate.slice(0, 10);
  const placeholderTime = /T00:00:00(?:\.0+)?Z$/.test(event.eventDate) && event.status !== "completed";
  return { date, timestamp: placeholderTime ? null : new Date(event.eventDate).toISOString().replace(/\.\d{3}Z$/, "Z") };
}

export async function syncSportarr(): Promise<string> {
  if (!integration("sportarr").key || !integration("sportarr").url) return "";
  const leagues = await serviceJson<SportarrLeague[]>("sportarr", "/api/leagues");
  const events = relevantEvents(await serviceJson<SportarrEvent[]>("sportarr", "/api/events", {}, 120_000));
  let imported = 0;
  db.transaction(() => {
    for (const league of leagues) {
      const tvdbId = leagueTvdbId(league);
      let media = db.prepare(`SELECT id FROM media_items WHERE kind = 'sport' AND (sportarr_league_id = ? OR (? IS NOT NULL AND tvdb_id = ?))
        ORDER BY missing_from_jellyfin LIMIT 1`).get(league.id, tvdbId, tvdbId) as { id: number } | undefined;
      if (!media) {
        // Jellyfin may have it as a TV show if no other sport was detected yet.
        media = db.prepare("SELECT id FROM media_items WHERE tvdb_id = ? LIMIT 1").get(tvdbId) as { id: number } | undefined;
      }
      if (!media) {
        const inserted = db.prepare(`INSERT INTO media_items (jellyfin_id, kind, title, sort_title, tvdb_id, poster_url, tracking_status, missing_from_jellyfin)
          VALUES (?, 'sport', ?, ?, ?, ?, ?, 1)`).run(`sportarr:league:${league.id}`, league.name, league.name, tvdbId, league.posterUrl ?? null, league.monitored === false ? "archived" : "following");
        media = { id: Number(inserted.lastInsertRowid) };
      }
      db.prepare(`UPDATE media_items SET kind = 'sport', sportarr_league_id = ?, tvdb_id = COALESCE(tvdb_id, ?),
          poster_url = COALESCE(?, poster_url), network = COALESCE(?, network), series_status = COALESCE(series_status, 'continuing'),
          overview = COALESCE(overview, ?), tvmaze_id = NULL WHERE id = ?`)
        .run(league.id, tvdbId, league.posterUrl ?? null, league.sport ?? null, league.description ?? null, media.id);
      // Remove any wrong TV-guide schedule matched before sport was recognised.
      db.prepare("DELETE FROM episodes WHERE media_item_id = ? AND tvmaze_id IS NOT NULL AND jellyfin_id IS NULL AND sportarr_id IS NULL AND watched = 0").run(media.id);

      const upsert = db.prepare(`
        INSERT INTO episodes (media_item_id, sportarr_id, title, season_number, episode_number, air_date, air_timestamp,
          round_name, session_name, venue, monitored, in_library, image_url, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(media_item_id, season_number, episode_number) DO UPDATE SET
          sportarr_id = excluded.sportarr_id, title = excluded.title,
          air_date = excluded.air_date, air_timestamp = excluded.air_timestamp,
          round_name = excluded.round_name, session_name = excluded.session_name, venue = excluded.venue,
          monitored = excluded.monitored,
          in_library = CASE WHEN excluded.in_library = 1 THEN 1 WHEN episodes.jellyfin_id IS NOT NULL THEN episodes.in_library ELSE 0 END,
          image_url = COALESCE(excluded.image_url, episodes.image_url), last_seen_at = CURRENT_TIMESTAMP
      `);
      for (const event of events.filter((entry) => entry.leagueId === league.id)) {
        const { round, session } = splitSportTitle(event.title);
        const { date, timestamp } = eventTime(event);
        upsert.run(media.id, event.id, event.title, event.seasonNumber, event.episodeNumber, date, timestamp,
          round, session, event.venue ?? null, event.monitored ? 1 : 0, event.hasFile ? 1 : 0, event.thumbUrl ?? null);
        imported += 1;
      }
    }
  })();
  return `${imported} sport sessions updated`;
}

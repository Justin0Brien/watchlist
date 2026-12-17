import { parseNetflixExport, type NetflixDateOrder } from "../shared/netflix-csv";
import { db } from "./db";
import { cleanTitle } from "../shared/media";
import { acceptsViewing, logViewing, recordEpisodeViewing } from "./history";

const normalize = (text: string) => cleanTitle(text).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export function importNetflix(csv: string, order: NetflixDateOrder = "auto") {
  const {entries: rows, skippedRows} = parseNetflixExport(csv, order);
  let added = 0;
  db.transaction(() => {
    const insert = db.prepare("INSERT OR IGNORE INTO netflix_history (title, watched_on) VALUES (?, ?)");
    for (const row of rows) {
      added += insert.run(row.title, row.watchedOn).changes;
    }
    reconcileNetflix();
  })();
  return { added, duplicates: rows.length - added, skipped: skippedRows.length, skippedRows, ...netflixSummary() };
}

export function reconcileNetflix() {
  const media = db.prepare("SELECT id, kind, title FROM media_items").all() as Array<{ id: number; kind: string; title: string }>;
  const byTitle = new Map<string, typeof media>();
  for (const item of media) {const key = normalize(item.title); byTitle.set(key, [...(byTitle.get(key) || []), item]);}
  const history = db.prepare("SELECT * FROM netflix_history WHERE media_item_id IS NULL OR episode_id IS NULL").all() as Array<{ id: number; title: string; watched_on: string }>;
  for (const row of history) {
    const seasonMatch = row.title.match(/^(.+?): (?:Season|Series|Limited Series|Volume|Part)\s*(\d*): (.+)$/i);
    const titleKey = normalize(seasonMatch?.[1] || row.title);
    let candidates = (byTitle.get(titleKey) || []).filter(item => !seasonMatch || item.kind === "series");
    // Explicit season markers identify a series even when it isn't in Jellyfin.
    // Keep it as a history-only title; never infer that all its episodes were seen.
    if (!candidates.length && seasonMatch) {
      const title = seasonMatch[1];
      const inserted = db.prepare("INSERT INTO media_items (jellyfin_id, kind, title, sort_title, tracking_status, missing_from_jellyfin) VALUES (?, 'series', ?, ?, 'archived', 1)").run(`netflix:${normalize(title)}`, title, title);
      const item = {id: Number(inserted.lastInsertRowid), kind: "series", title};
      media.push(item); candidates = [item];
      byTitle.set(titleKey, [...(byTitle.get(titleKey) || []),item]);
    }
    if (candidates.length !== 1) continue;
    const item = candidates[0];
    if (!seasonMatch && item.kind !== "movie") continue;
    let episodeId: number | null = null;
    if (seasonMatch && item.kind === "series") {
      const episodes = db.prepare("SELECT id, title, episode_number FROM episodes WHERE media_item_id = ? AND season_number = ?").all(item.id, Number(seasonMatch[2]) || 1) as Array<{id: number; title: string; episode_number: number}>;
      const number = seasonMatch[3].match(/^Episode (\d+)$/i);
      const matches = episodes.filter(e => number ? e.episode_number === Number(number[1]) : normalize(e.title) === normalize(seasonMatch[3]));
      if (matches.length === 1) {
        episodeId = matches[0].id;
        const episode = db.prepare("SELECT unwatched_at FROM episodes WHERE id = ?").get(episodeId) as { unwatched_at: string | null };
        // A Netflix date is a real viewing day, unless you un-ticked the episode afterwards.
        if (acceptsViewing(episode.unwatched_at?.slice(0, 10) ?? null, row.watched_on)) recordEpisodeViewing(episodeId, item.id, row.watched_on, "netflix");
      }
    }
    if (item.kind === "movie") {
      const film = db.prepare("SELECT unwatched_at FROM media_items WHERE id = ?").get(item.id) as { unwatched_at: string | null };
      if (acceptsViewing(film.unwatched_at?.slice(0, 10) ?? null, row.watched_on)) {
        db.prepare("UPDATE media_items SET watched = 1, unwatched_at = NULL, want_to_watch = 0, last_watched_at = MAX(COALESCE(last_watched_at, ''), ?) WHERE id = ?").run(row.watched_on, item.id);
        logViewing(item.id, null, row.watched_on, "netflix");
      }
    } else if (!episodeId) {
      logViewing(item.id, null, row.watched_on, "netflix");
    }
    db.prepare("UPDATE netflix_history SET media_item_id = ?, episode_id = ? WHERE id = ?").run(item.id, episodeId, row.id);
  }
}
export function netflixSummary() {
  return db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN episode_id IS NOT NULL OR media_item_id IN (SELECT id FROM media_items WHERE kind = 'movie') THEN 1 ELSE 0 END) AS matched FROM netflix_history`).get() as {total: number; matched: number};
}
export function listNetflixHistory() {
  return db.prepare("SELECT id, title, watched_on AS watchedOn, media_item_id AS mediaId, episode_id AS episodeId FROM netflix_history ORDER BY watched_on DESC, id DESC").all();
}

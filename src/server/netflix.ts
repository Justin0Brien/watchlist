import { parse } from "csv-parse/sync";
import { db } from "./db";
import { cleanTitle } from "../shared/media";

const normalize = (text: string) => cleanTitle(text).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export function importNetflix(csv: string) {
  const rows = parse(csv, { columns: true, bom: true, skip_empty_lines: true }) as Array<{ Title: string; Date: string }>;
  if (rows.some(row => !row.Title || !/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(row.Date))) throw new Error("Expected Netflix Title,Date CSV with month/day/year dates");
  let added = 0;
  db.transaction(() => {
    const insert = db.prepare("INSERT OR IGNORE INTO netflix_history (title, watched_on) VALUES (?, ?)");
    for (const row of rows) {
      const [month, day, shortYear] = row.Date.split("/").map(Number);
      const year = shortYear < 100 ? 2000 + shortYear : shortYear;
      const date = new Date(Date.UTC(year, month - 1, day));
      if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error("Invalid Netflix date");
      added += insert.run(row.Title, date.toISOString().slice(0, 10)).changes;
    }
    reconcileNetflix();
  })();
  return { added, duplicates: rows.length - added, ...netflixSummary() };
}

export function reconcileNetflix() {
  const media = db.prepare("SELECT id, kind, title FROM media_items").all() as Array<{ id: number; kind: string; title: string }>;
  const history = db.prepare("SELECT * FROM netflix_history WHERE media_item_id IS NULL OR episode_id IS NULL").all() as Array<{ id: number; title: string; watched_on: string }>;
  for (const row of history) {
    const seasonMatch = row.title.match(/^(.+?): (?:Season|Series|Limited Series|Volume|Part)\s*(\d*): (.+)$/i);
    let candidates = media.filter(item => normalize(item.title) === normalize(seasonMatch?.[1] || row.title));
    // Explicit season markers identify a series even when it isn't in Jellyfin.
    // Keep it as a history-only title; never infer that all its episodes were seen.
    if (!candidates.length && seasonMatch) {
      const title = seasonMatch[1];
      const inserted = db.prepare("INSERT INTO media_items (jellyfin_id, kind, title, sort_title, tracking_status, missing_from_jellyfin) VALUES (?, 'series', ?, ?, 'archived', 1)").run(`netflix:${normalize(title)}`, title, title);
      const item = {id: Number(inserted.lastInsertRowid), kind: "series", title};
      media.push(item); candidates = [item];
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
        db.prepare("UPDATE episodes SET watched = 1, watched_at = MAX(COALESCE(watched_at, ''), ?) WHERE id = ?").run(row.watched_on, episodeId);
      }
    }
    if (item.kind === "movie") db.prepare("UPDATE media_items SET watched = 1 WHERE id = ?").run(item.id);
    db.prepare("UPDATE media_items SET last_watched_at = MAX(COALESCE(last_watched_at, ''), ?) WHERE id = ?").run(row.watched_on, item.id);
    db.prepare("UPDATE netflix_history SET media_item_id = ?, episode_id = ? WHERE id = ?").run(item.id, episodeId, row.id);
  }
}
export function netflixSummary() {
  return db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN episode_id IS NOT NULL OR media_item_id IN (SELECT id FROM media_items WHERE kind = 'movie') THEN 1 ELSE 0 END) AS matched FROM netflix_history`).get() as {total: number; matched: number};
}
export function listNetflixHistory() {
  return db.prepare("SELECT id, title, watched_on AS watchedOn, media_item_id AS mediaId, episode_id AS episodeId FROM netflix_history ORDER BY watched_on DESC, id DESC").all();
}

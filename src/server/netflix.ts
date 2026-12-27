import {
  parseNetflixExport,
  type NetflixDateOrder,
} from "../shared/netflix-csv";
import { netflixTitleParts } from "../shared/netflix-title";
import { HttpError } from "./http";
import { db } from "./db";
import { cleanTitle } from "../shared/media";
import { acceptsViewing, logViewing, recordEpisodeViewing } from "./history";

const normalize = (text: string) =>
  cleanTitle(text)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
export function importNetflix(csv: string, order: NetflixDateOrder = "auto") {
  const { entries: rows, skippedRows } = parseNetflixExport(csv, order);
  let added = 0;
  db.transaction(() => {
    const insert = db.prepare(
      "INSERT OR IGNORE INTO netflix_history (title, watched_on) VALUES (?, ?)",
    );
    for (const row of rows) {
      added += insert.run(row.title, row.watchedOn).changes;
    }
    reconcileNetflix();
  })();
  return {
    added,
    duplicates: rows.length - added,
    skipped: skippedRows.length,
    skippedRows,
    ...netflixSummary(),
  };
}

export function reconcileNetflix() {
  const media = db
    .prepare("SELECT id, kind, title FROM media_items")
    .all() as Array<{ id: number; kind: string; title: string }>;
  const byTitle = new Map<string, typeof media>();
  for (const item of media) {
    const key = normalize(item.title);
    byTitle.set(key, [...(byTitle.get(key) || []), item]);
  }
  const history = db
    .prepare(
      "SELECT * FROM netflix_history WHERE media_item_id IS NULL OR episode_id IS NULL",
    )
    .all() as Array<{
    id: number;
    title: string;
    watched_on: string;
    media_item_id: number | null;
  }>;
  for (const row of history) {
    const seasonMatch = row.title.match(
      /^(.+?): (?:Season|Series|Limited Series|Volume|Part)\s*(\d*): (.+)$/i,
    );
    const parts = netflixTitleParts(row.title);
    // A full production title wins over any colon interpretation.
    const localPart = parts.find((part) => {
      const shows = (byTitle.get(normalize(part.title)) ?? []).filter(
        (item) => item.kind === "series",
      );
      if (shows.length !== 1) return false;
      if (row.media_item_id === shows[0].id || seasonMatch) return true;
      const episodes = db
        .prepare("SELECT title FROM episodes WHERE media_item_id=?")
        .all(shows[0].id) as Array<{ title: string }>;
      return (
        episodes.filter(
          (episode) => normalize(episode.title) === normalize(part.episode),
        ).length === 1
      );
    });
    const split = seasonMatch
      ? parts[0]
      : (localPart ?? (row.media_item_id ? parts.at(-1) : undefined));
    const titleKey = normalize(seasonMatch?.[1] || row.title);
    const assigned = media.find((item) => item.id === row.media_item_id);
    let candidates = assigned
      ? [assigned]
      : (byTitle.get(titleKey) || []).filter(
          (item) => !seasonMatch || item.kind === "series",
        );
    if (!candidates.length && localPart)
      candidates = (byTitle.get(normalize(localPart.title)) ?? []).filter(
        (item) => item.kind === "series",
      );
    // Explicit season markers identify a series even when it isn't in Jellyfin.
    // Keep it as a history-only title; never infer that all its episodes were seen.
    if (!candidates.length && seasonMatch) {
      const title = seasonMatch[1];
      const inserted = db
        .prepare(
          "INSERT INTO media_items (jellyfin_id, kind, title, sort_title, tracking_status, missing_from_jellyfin) VALUES (?, 'series', ?, ?, 'archived', 1)",
        )
        .run(`netflix:${normalize(title)}`, title, title);
      const item = {
        id: Number(inserted.lastInsertRowid),
        kind: "series",
        title,
      };
      media.push(item);
      candidates = [item];
      byTitle.set(titleKey, [...(byTitle.get(titleKey) || []), item]);
    }
    if (candidates.length !== 1) continue;
    const item = candidates[0];
    // A title-only series entry establishes viewing of the production, not any particular episode.
    let episodeId: number | null = null;
    if (
      split &&
      item.kind === "series" &&
      normalize(item.title) !== normalize(row.title)
    ) {
      const episodes = db
        .prepare(
          "SELECT id, title, episode_number FROM episodes WHERE media_item_id = ? AND (? IS NULL OR season_number = ?)",
        )
        .all(item.id, split.season, split.season) as Array<{
        id: number;
        title: string;
        episode_number: number;
      }>;
      const number = split.episode.match(/^Episode (\d+)$/i);
      const matches = episodes.filter((e) =>
        number
          ? e.episode_number === Number(number[1])
          : normalize(e.title) === normalize(split.episode),
      );
      if (matches.length === 1) {
        episodeId = matches[0].id;
        const episode = db
          .prepare("SELECT unwatched_at FROM episodes WHERE id = ?")
          .get(episodeId) as { unwatched_at: string | null };
        // A Netflix date is a real viewing day, unless you un-ticked the episode afterwards.
        if (
          acceptsViewing(
            episode.unwatched_at?.slice(0, 10) ?? null,
            row.watched_on,
          )
        )
          recordEpisodeViewing(episodeId, item.id, row.watched_on, "netflix");
      }
    }
    if (item.kind === "movie") {
      const film = db
        .prepare("SELECT unwatched_at FROM media_items WHERE id = ?")
        .get(item.id) as { unwatched_at: string | null };
      if (
        acceptsViewing(film.unwatched_at?.slice(0, 10) ?? null, row.watched_on)
      ) {
        db.prepare(
          "UPDATE media_items SET watched = 1, unwatched_at = NULL, want_to_watch = 0, last_watched_at = MAX(COALESCE(last_watched_at, ''), ?) WHERE id = ?",
        ).run(row.watched_on, item.id);
        logViewing(item.id, null, row.watched_on, "netflix");
      }
    } else if (!episodeId) {
      logViewing(item.id, null, row.watched_on, "netflix");
    }
    db.prepare(
      "UPDATE netflix_history SET media_item_id = ?, episode_id = ? WHERE id = ?",
    ).run(item.id, episodeId, row.id);
  }
  db.prepare(
    `DELETE FROM watch_events WHERE source='netflix' AND episode_id IS NULL
    AND EXISTS (SELECT 1 FROM netflix_history n WHERE n.media_item_id=watch_events.media_item_id AND n.watched_on=watch_events.watched_at AND n.episode_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM netflix_history n WHERE n.media_item_id=watch_events.media_item_id AND n.watched_on=watch_events.watched_at AND n.episode_id IS NULL)`,
  ).run();
}
export function netflixSummary() {
  return db
    .prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN episode_id IS NOT NULL OR media_item_id IN (SELECT id FROM media_items WHERE kind = 'movie') THEN 1 ELSE 0 END) AS matched FROM netflix_history`,
    )
    .get() as { total: number; matched: number };
}
export function listNetflixHistory() {
  return db
    .prepare(
      "SELECT id, title, watched_on AS watchedOn, media_item_id AS mediaId, episode_id AS episodeId FROM netflix_history ORDER BY watched_on DESC, id DESC",
    )
    .all();
}

let resolving: Promise<void> | null = null;
export function resolveNetflixHistory(limit = 15): Promise<void> {
  if (resolving) return resolving;
  limit = Math.max(1, Math.min(100, limit));
  resolving = (async () => {
    while ((await resolveUnmatched(limit)) === limit) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  })().finally(() => {
    resolving = null;
  });
  return resolving;
}
async function resolveUnmatched(limit: number) {
  const { integration } = await import("./integrations");
  const { getPrivateSettings } = await import("./settings");
  const token = getPrivateSettings().tmdbToken;
  if (!integration("seerr").key && !token) return;
  const { searchSeerr } = await import("./seerr");
  const { searchTmdb } = await import("./tmdb");
  const { remoteTitle, ensureLocal, importSeerrEpisodes } =
    await import("./details");
  const { findMediaByTmdb } = await import("./repository");
  const rows = db
    .prepare(
      `SELECT n.title,n.media_item_id FROM netflix_history n LEFT JOIN media_items m ON m.id=n.media_item_id
    WHERE n.media_item_id IS NULL OR m.tmdb_id IS NULL`,
    )
    .all() as Array<{ title: string; media_item_id: number | null }>;
  const groups = new Map<
    string,
    {
      title: string;
      series: boolean;
      seasons: Set<number>;
      localId: number | null;
    }
  >();
  for (const row of rows) {
    const match = row.title.match(
      /^(.+?): (?:Season|Series|Limited Series|Volume|Part)\s*(\d*): (.+)$/i,
    );
    const title = match?.[1] ?? row.title;
    const key = normalize(title);
    const group = groups.get(key) ?? {
      title,
      series: Boolean(match),
      seasons: new Set<number>(),
      localId: row.media_item_id,
    };
    if (match) group.seasons.add(Number(match[2]) || 1);
    groups.set(key, group);
  }
  // Retry records that the previous matcher could not split without waiting for its cooldown.
  const due = [...groups.entries()]
    .map(([key, value]) => ({
      key,
      ...value,
      attempt:
        (
          db
            .prepare(
              "SELECT last_attempt FROM netflix_resolution_attempts WHERE title_key=?",
            )
            .get(`colon-v2:${key}`) as { last_attempt: number } | undefined
        )?.last_attempt ?? 0,
    }))
    .filter((group) => Date.now() - group.attempt > 86400000)
    .sort((a, b) => a.attempt - b.attempt)
    .slice(0, limit);
  for (const group of due) {
    db.prepare(
      "INSERT INTO netflix_resolution_attempts VALUES (?,?) ON CONFLICT(title_key) DO UPDATE SET last_attempt=excluded.last_attempt",
    ).run(`colon-v2:${group.key}`, Date.now());
    try {
      const results = integration("seerr").key
        ? await searchSeerr(group.title)
        : await searchTmdb(token!, group.title);
      let exact = [
        ...new Map(
          results
            .filter(
              (item) =>
                normalize(item.title) === group.key &&
                (!group.series || item.kind === "series"),
            )
            .map((item) => [`${item.kind}:${item.id}`, item]),
        ).values(),
      ];
      let inferred = false;
      if (!exact.length && !group.series) {
        for (const part of netflixTitleParts(group.title)) {
          const found = integration("seerr").key
            ? await searchSeerr(part.title)
            : await searchTmdb(token!, part.title);
          const shows = [
            ...new Map(
              found
                .filter(
                  (item) =>
                    item.kind === "series" &&
                    normalize(item.title) === normalize(part.title),
                )
                .map((item) => [item.id, item]),
            ).values(),
          ];
          if (shows.length !== 1) continue;
          if (!(await hasRemoteEpisode(shows[0].id, part.episode))) continue;
          exact = shows;
          inferred = true;
          break;
        }
      }
      if (exact.length !== 1) continue; // Ambiguous matches stay visible as unresolved history.
      const candidate = exact[0];
      const remote = await remoteTitle(candidate.kind, candidate.id);
      if (!remote) continue;
      const existing = findMediaByTmdb(candidate.kind, candidate.id);
      let mediaId = existing?.id ?? group.localId;
      if (existing && group.localId && existing.id !== group.localId) {
        const old = db
          .prepare("SELECT jellyfin_id FROM media_items WHERE id=?")
          .get(group.localId) as { jellyfin_id: string } | undefined;
        if (
          old?.jellyfin_id.startsWith("netflix:") &&
          !db
            .prepare("SELECT 1 FROM episodes WHERE media_item_id=? LIMIT 1")
            .get(group.localId)
        ) {
          db.transaction(() => {
            db.prepare(
              "UPDATE netflix_history SET media_item_id=?,episode_id=NULL WHERE media_item_id=?",
            ).run(existing.id, group.localId);
            db.prepare(
              "INSERT OR IGNORE INTO watch_events(media_item_id,episode_id,watched_at,source) SELECT ?,NULL,watched_at,source FROM watch_events WHERE media_item_id=?",
            ).run(existing.id, group.localId);
            db.prepare("DELETE FROM watch_events WHERE media_item_id=?").run(
              group.localId,
            );
            db.prepare("DELETE FROM media_items WHERE id=?").run(group.localId);
          })();
        }
      }
      if (!mediaId)
        mediaId = await ensureLocal(
          candidate.kind,
          candidate.id,
          "archived",
          false,
        );
      const date = remote.firstAirDate ?? remote.releaseDate ?? null;
      db.prepare(
        `UPDATE media_items SET tmdb_id=?,tvdb_id=COALESCE(tvdb_id,?),imdb_id=COALESCE(imdb_id,?),overview=COALESCE(overview,?),poster_url=COALESCE(poster_url,?),
        premiere_date=COALESCE(premiere_date,?),year=COALESCE(year,?),genres=COALESCE(genres,?),network=COALESCE(network,?),series_status=COALESCE(series_status,?) WHERE id=?`,
      ).run(
        String(candidate.id),
        remote.externalIds?.tvdbId ? String(remote.externalIds.tvdbId) : null,
        remote.externalIds?.imdbId ?? null,
        remote.overview ?? null,
        candidate.imageUrl ?? null,
        date,
        date ? Number(date.slice(0, 4)) : null,
        remote.genres?.length
          ? JSON.stringify(remote.genres.map((genre) => genre.name))
          : null,
        remote.networks?.[0]?.name ?? null,
        remote.status ?? null,
        mediaId,
      );
      if (
        candidate.kind === "series" &&
        (group.seasons.size || (inferred && !existing?.releasedSetKnown))
      )
        await importSeerrEpisodes(
          mediaId,
          candidate.id,
          remote,
          inferred ? undefined : [...group.seasons],
        );
      for (const row of rows) {
        const base =
          row.title.match(
            /^(.+?): (?:Season|Series|Limited Series|Volume|Part)\s*(\d*): (.+)$/i,
          )?.[1] ?? row.title;
        if (normalize(base) === group.key)
          db.prepare(
            "UPDATE netflix_history SET media_item_id=? WHERE title=? AND (media_item_id IS NULL OR media_item_id=?)",
          ).run(mediaId, row.title, group.localId);
      }
      reconcileNetflix();
    } catch {
      /* Failed metadata lookups leave original history intact; retry later. */
    }
  }
  return due.length;
}

export const netflixResolving = () => resolving !== null;

/** Verify missing-season interpretations before creating a library production. */
async function hasRemoteEpisode(tmdbId: number, episodeTitle: string) {
  const { remoteTitle } = await import("./details");
  const { integration } = await import("./integrations");
  const { getPrivateSettings } = await import("./settings");
  const { seerrSeason } = await import("./seerr");
  const { fetchJson } = await import("./http");
  const { findMediaByTmdb } = await import("./repository");
  const local = findMediaByTmdb("series", tmdbId);
  if (local?.releasedSetKnown) {
    const episodes = db
      .prepare("SELECT title FROM episodes WHERE media_item_id=?")
      .all(local.id) as Array<{ title: string }>;
    return (
      episodes.filter(
        (episode) => normalize(episode.title) === normalize(episodeTitle),
      ).length === 1
    );
  }
  const remote = await remoteTitle("series", tmdbId);
  let matches = 0;
  for (const season of remote?.seasons ?? []) {
    if (season.seasonNumber < 1) continue;
    const names = integration("seerr").key
      ? (await seerrSeason(tmdbId, season.seasonNumber)).episodes.map(
          (episode) => episode.name,
        )
      : (
          await fetchJson<{ episodes: Array<{ name: string }> }>(
            `https://api.themoviedb.org/3/tv/${tmdbId}/season/${season.seasonNumber}`,
            {
              headers: {
                Authorization: `Bearer ${getPrivateSettings().tmdbToken}`,
              },
            },
          )
        ).episodes.map((episode) => episode.name);
    matches += names.filter(
      (name) => normalize(name) === normalize(episodeTitle),
    ).length;
  }
  return matches === 1;
}

/** Explicit identification links the original records, rather than inventing a new viewing. */
export async function identifyNetflix(
  historyId: number,
  kind: "series" | "movie",
  tmdbId: number,
) {
  const row = db
    .prepare("SELECT title FROM netflix_history WHERE id=?")
    .get(historyId) as { title: string } | undefined;
  if (!row) throw new HttpError("Netflix history entry not found", 404);
  const { ensureLocal } = await import("./details");
  const { getMedia } = await import("./repository");
  const mediaId = await ensureLocal(
    kind,
    tmdbId,
    "archived",
    kind === "series",
  );
  const item = getMedia(mediaId)!;
  const parts = netflixTitleParts(row.title);
  const prefix = (
    parts.find((part) => normalize(part.title) === normalize(item.title)) ??
    parts.at(-1)
  )?.title;
  const rows = db
    .prepare("SELECT id,title FROM netflix_history WHERE media_item_id IS NULL")
    .all() as Array<{ id: number; title: string }>;
  db.transaction(() => {
    for (const entry of rows)
      if (
        entry.title === row.title ||
        (kind === "series" &&
          prefix &&
          netflixTitleParts(entry.title).some(
            (part) => normalize(part.title) === normalize(prefix),
          ))
      ) {
        db.prepare("UPDATE netflix_history SET media_item_id=? WHERE id=?").run(
          mediaId,
          entry.id,
        );
      }
    reconcileNetflix();
  })();
  return { item: getMedia(mediaId) };
}

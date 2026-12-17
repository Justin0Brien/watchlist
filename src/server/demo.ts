import { db } from "./db";

export function seedDemoData(): void {
  const count = db.prepare("SELECT COUNT(*) AS count FROM media_items").get() as { count: number };
  if (count.count > 0) return;

  const shows = [
    ["demo-slow-horses", "series", "Slow Horses", "Slow Horses", 2022, "A dysfunctional team of MI5 agents navigate the espionage world's smoke and mirrors.", 8.2, "following", "Apple TV+", "Running"],
    ["demo-severance", "series", "Severance", "Severance", 2022, "Office workers have their memories surgically divided between work and home lives.", 8.7, "following", "Apple TV+", "Running"],
    ["demo-bear", "series", "The Bear", "Bear, The", 2022, "A young chef returns to Chicago to run his family's sandwich shop.", 8.5, "archived", "Hulu", "Running"],
    ["demo-expanse", "series", "The Expanse", "Expanse, The", 2015, "Humanity has colonised the solar system, but old tensions are about to ignite.", 8.5, "archived", "Prime Video", "Ended"],
    ["demo-dune", "movie", "Dune: Part Two", "Dune: Part Two", 2024, "Paul Atreides unites with Chani and the Fremen while seeking revenge.", 8.5, "following", null, null],
    ["demo-past-lives", "movie", "Past Lives", "Past Lives", 2023, "Two deeply connected childhood friends reunite in New York decades later.", 7.8, "following", null, null],
  ] as const;
  const insertMedia = db.prepare(`
    INSERT INTO media_items (
      jellyfin_id, kind, title, sort_title, year, overview, community_rating,
      tracking_status, network, series_status, watched, last_watched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const ids = new Map<string, number>();
  for (const [jellyfinId, kind, title, sortTitle, year, overview, rating, status, network, seriesStatus] of shows) {
    const result = insertMedia.run(
      jellyfinId, kind, title, sortTitle, year, overview, rating, status, network, seriesStatus,
      kind === "movie" && title === "Past Lives" ? 1 : 0,
      kind === "series" || title === "Past Lives" ? new Date(Date.now() - Math.random() * 10 * 86400000).toISOString() : null,
    );
    ids.set(jellyfinId, Number(result.lastInsertRowid));
  }

  const episodeInsert = db.prepare(`
    INSERT INTO episodes (
      media_item_id, tvmaze_id, title, season_number, episode_number,
      air_date, air_time, air_timestamp, runtime_minutes, overview, watched, watched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let tvmazeId = 900000;
  const addEpisodes = (key: string, watched: number, total: number, nextInDays: number | null) => {
    const mediaId = ids.get(key)!;
    for (let index = 1; index <= total; index += 1) {
      const isWatched = index <= watched;
      const isNext = index === watched + 1 && nextInDays !== null;
      const air = isNext ? new Date(Date.now() + nextInDays * 86400000) : new Date(Date.now() - (total - index + 8) * 86400000);
      episodeInsert.run(
        mediaId,
        tvmazeId++,
        isNext ? ["A Kind of Darkness", "The After Hours", "Doors & Corners"][mediaId % 3] : `Episode ${index}`,
        2,
        index,
        air.toISOString().slice(0, 10),
        "21:00",
        air.toISOString(),
        48,
        isNext ? "A new chapter arrives, and old alliances are tested." : null,
        isWatched ? 1 : 0,
        isWatched ? air.toISOString() : null,
      );
    }
  };
  addEpisodes("demo-slow-horses", 7, 10, 2);
  addEpisodes("demo-severance", 5, 10, 6);
  addEpisodes("demo-bear", 10, 12, 12);
  addEpisodes("demo-expanse", 12, 12, null);
}

import { db } from "./db";
import { getPrivateSettings } from "./settings";
import { fetchJson, HttpError } from "./http";
import { mapItem } from "./tmdb";
import type { CreditsData, PersonCredit, PersonDetailsData, EpisodeDetailsData } from "../shared/types";

const image = (path?: string | null) => path ? `https://image.tmdb.org/t/p/w185${path}` : null;
const pending = new Map<string, Promise<any>>();
async function metadata(path: string): Promise<any> {
  const token = getPrivateSettings().tmdbToken;
  if (!token) throw new HttpError("Add a TMDB API read token in Settings for detailed cast, crew and people information.", 503);
  const cached = db.prepare("SELECT data, updated_at FROM metadata_cache WHERE key = ?").get(path) as { data: string; updated_at: number } | undefined;
  if (cached && Date.now() - cached.updated_at < 7 * 86400000) return JSON.parse(cached.data);
  if (pending.has(path)) return pending.get(path);
  const request = fetchJson<any>(`https://api.themoviedb.org/3/${path}${path.includes("?") ? "&" : "?"}language=en-GB`, { headers: { Authorization: `Bearer ${token}` } })
    .then(data => {
      db.prepare("INSERT INTO metadata_cache VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at").run(path, JSON.stringify(data), Date.now());
      return data;
    }).finally(() => pending.delete(path));
  pending.set(path, request);
  return request;
}

export function normaliseCredits(raw: any): CreditsData {
  const members = (entries: any[], crew = false): PersonCredit[] => {
    const result = new Map<number, PersonCredit>();
    for (const member of entries) {
      if (!Number.isInteger(member.id) || !member.name) continue;
      const roles: string[] = crew ? (member.jobs?.map((job: any) => job.job) ?? [member.job]) : (member.roles?.map((role: any) => role.character) ?? [member.character]);
      const current = result.get(member.id) ?? { id: member.id, name: member.name, imageUrl: image(member.profile_path), roles: [], department: member.department ?? null, guest: false };
      current.roles = [...new Set([...current.roles, ...roles.filter(Boolean)])];
      current.guest ||= Boolean(member.guest);
      result.set(member.id, current);
    }
    return [...result.values()];
  };
  return { cast: members([...(raw.cast ?? []), ...(raw.guest_stars ?? []).map((entry: any) => ({ ...entry, guest: true }))]), crew: members(raw.crew ?? [], true), note: "" };
}

async function credits(kind: "series" | "movie", id: number, season = -1, episode = -1): Promise<CreditsData> {
  const base = kind === "movie" ? `movie/${id}` : `tv/${id}`;
  const path = season >= 0 ? `${base}/season/${season}/episode/${episode}/credits` : `${base}/${kind === "series" ? "aggregate_credits" : "credits"}`;
  const result = normaliseCredits(await metadata(path));
  db.transaction(() => {
    db.prepare("DELETE FROM credits WHERE source_key = ?").run(path);
    for (const [type, members] of [["cast", result.cast], ["crew", result.crew]] as const) {
      for (const person of members) {
        db.prepare("INSERT INTO people VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, image_url=excluded.image_url").run(person.id, person.name, person.imageUrl);
        for (const role of person.roles.length ? person.roles : [type === "cast" ? "Cast" : "Crew"])
          db.prepare("INSERT OR IGNORE INTO credits VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(path, person.id, kind, id, season, episode, type, role);
      }
    }
  })();
  return result;
}

export async function titleCredits(kind: "series" | "movie", id: number, all = false): Promise<CreditsData> {
  if (kind === "movie" || all) return { ...await credits(kind, id), note: kind === "series" ? "Whole-series credits may reveal future appearances. Episode totals are hidden." : "" };
  const episodes = db.prepare(`SELECT e.season_number AS season, e.episode_number AS episode FROM episodes e
    JOIN media_items m ON m.id=e.media_item_id WHERE m.kind='series' AND CAST(m.tmdb_id AS INTEGER)=? AND e.watched=1
    ORDER BY e.watched_at DESC, e.season_number DESC, e.episode_number DESC LIMIT 8`).all(id) as Array<{ season: number; episode: number }>;
  const combined: any = { cast: [], crew: [] };
  // Small batches avoid flooding TMDB for long-running shows.
  for (let index = 0; index < episodes.length; index += 2) {
    const batch = await Promise.all(episodes.slice(index, index + 2).map(entry => credits(kind, id, entry.season, entry.episode)));
    for (const entry of batch) {
      for (const type of ["cast", "crew"] as const) combined[type].push(...entry[type].map(person => ({ id: person.id, name: person.name, profile_path: person.imageUrl?.split("/w185")[1], roles: person.roles.map(character => ({ character })), jobs: person.roles.map(job => ({ job })), department: person.department, guest: person.guest })));
    }
  }
  return { ...normaliseCredits(combined), note: episodes.length ? `Credits from up to 8 most recently watched episodes. Open individual episodes for their full credits.` : "No watched episodes yet. Whole-series credits may reveal future appearances." };
}

export async function episodeDetails(id: number): Promise<EpisodeDetailsData> {
  const row = db.prepare(`SELECT m.tmdb_id, e.season_number, e.episode_number FROM episodes e JOIN media_items m ON m.id=e.media_item_id WHERE e.id=? AND m.kind='series'`).get(id) as { tmdb_id: string | null; season_number: number; episode_number: number } | undefined;
  if (!row?.tmdb_id) throw new HttpError("This episode has no TMDB series identifier", 404);
  const raw = await metadata(`tv/${Number(row.tmdb_id)}/season/${row.season_number}/episode/${row.episode_number}`);
  return { title: raw.name ?? "Episode", overview: raw.overview ?? "", imageUrl: raw.still_path ? `https://image.tmdb.org/t/p/w500${raw.still_path}` : null, date: raw.air_date ?? null, runtime: raw.runtime ?? null, rating: raw.vote_average || null,
    credits: await credits("series", Number(row.tmdb_id), row.season_number, row.episode_number) };
}

export async function personDetails(id: number): Promise<PersonDetailsData> {
  const raw = await metadata(`person/${id}?append_to_response=combined_credits,external_ids`);
  const productions = new Map<string, PersonDetailsData["filmography"][number]>();
  for (const entry of [...(raw.combined_credits?.cast ?? []), ...(raw.combined_credits?.crew ?? [])]) {
    if (entry.adult || !["tv", "movie"].includes(entry.media_type)) continue;
    const kind = entry.media_type === "tv" ? "series" : "movie";
    const key = `${kind}:${entry.id}`;
    const current = productions.get(key) ?? { ...mapItem(entry, kind), roles: [] };
    const role = entry.character || entry.job;
    if (role && !current.roles.includes(role)) current.roles.push(role);
    productions.set(key, current);
  }
  const history: PersonDetailsData["history"] = [];
  for (const production of productions.values()) {
    const local = db.prepare(`SELECT m.id, m.title, m.last_watched_at,
      (SELECT MAX(e.watched_at) FROM episodes e WHERE e.media_item_id=m.id AND e.watched=1) AS episode_date
      FROM media_items m WHERE m.kind=? AND CAST(m.tmdb_id AS INTEGER)=?
      AND (m.watched=1 OR EXISTS(SELECT 1 FROM episodes e WHERE e.media_item_id=m.id AND e.watched=1))`).get(production.kind, production.id) as { id: number; title: string; last_watched_at: string | null; episode_date: string | null } | undefined;
    if (!local) continue;
    const exact = db.prepare(`SELECT COUNT(DISTINCT e.id) AS count, JSON_GROUP_ARRAY(DISTINCT c.role) AS roles, MAX(e.watched_at) AS date
      FROM credits c JOIN episodes e ON e.season_number=c.season AND e.episode_number=c.episode
      WHERE e.media_item_id=? AND e.watched=1 AND c.person_id=? AND c.kind='series' AND c.tmdb_id=?`).get(local.id, id, production.id) as { count: number; roles: string | null; date: string | null };
    history.push({ localId: local.id, kind: production.kind, title: local.title, roles: production.kind === "movie" ? production.roles : exact.roles ? JSON.parse(exact.roles) : [], lastWatched: production.kind === "movie" ? local.last_watched_at : exact.count ? exact.date : local.episode_date, verified: production.kind === "movie" || exact.count > 0, episodes: exact.count });
  }
  return { id, name: raw.name, imageUrl: image(raw.profile_path), biography: raw.biography ?? "", birthday: raw.birthday ?? null, deathday: raw.deathday ?? null, birthplace: raw.place_of_birth ?? null, knownFor: raw.known_for_department ?? null, aliases: raw.also_known_as ?? [], imdbId: raw.imdb_id ?? raw.external_ids?.imdb_id ?? null,
    filmography: [...productions.values()].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")), history: history.sort((a, b) => Number(b.verified) - Number(a.verified) || (b.lastWatched ?? "").localeCompare(a.lastWatched ?? "")) };
}

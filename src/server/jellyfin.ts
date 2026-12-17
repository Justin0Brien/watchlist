import { fetchJson, fetchWithTimeout, HttpError } from "./http";

export interface JellyfinConnection {
  url: string;
  apiKey: string;
  userId?: string;
}

interface JellyfinSystemInfo {
  ServerName: string;
  Version: string;
}

interface JellyfinUser {
  Id: string;
  Name: string;
}

export interface JellyfinItem {
  Id: string;
  Name: string;
  SortName?: string;
  Type: "Series" | "Movie" | "Episode" | "BoxSet";
  ProductionYear?: number;
  Overview?: string;
  PremiereDate?: string;
  CommunityRating?: number;
  ProviderIds?: Record<string, string>;
  ImageTags?: Record<string, string>;
  BackdropImageTags?: string[];
  SeriesId?: string;
  ParentId?: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  RunTimeTicks?: number;
  Genres?: string[];
  Tags?: string[];
  Studios?: Array<{ Name: string }>;
  OfficialRating?: string;
  ProductionLocations?: string[];
  OriginalTitle?: string;
  Status?: string;
  EndDate?: string;
  DateCreated?: string;
  LocationType?: string;
  /** Added by Watchlist: the Jellyfin library (view) the item came from. */
  LibraryName?: string;
  UserData?: {
    Played?: boolean;
    PlayCount?: number;
    LastPlayedDate?: string;
    PlaybackPositionTicks?: number;
  };
}

interface JellyfinItemsResponse {
  Items: JellyfinItem[];
  TotalRecordCount: number;
}

function baseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new HttpError("Jellyfin URL must begin with http:// or https://", 400);
  }
  return trimmed;
}

function headers(apiKey: string): HeadersInit {
  return {
    Accept: "application/json",
    "X-Emby-Token": apiKey,
    Authorization: `MediaBrowser Token="${apiKey}", Client="Watchlist", Device="Server", DeviceId="watchlist-server", Version="0.1.0"`,
  };
}

export async function testJellyfin(connection: JellyfinConnection) {
  const url = baseUrl(connection.url);
  const [system, users] = await Promise.all([
    fetchJson<JellyfinSystemInfo>(`${url}/System/Info/Public`, { headers: { Accept: "application/json" } }),
    fetchJson<JellyfinUser[]>(`${url}/Users`, { headers: headers(connection.apiKey) }),
  ]);

  if (connection.userId && !users.some((user) => user.Id === connection.userId)) {
    throw new HttpError("That Jellyfin user was not found", 400);
  }

  return {
    serverName: system.ServerName,
    serverVersion: system.Version,
    users: users.map((user) => ({ id: user.Id, name: user.Name })),
  };
}

export interface JellyfinCollection { name: string; tmdbId: string | null }
export interface JellyfinLibrary {
  items: JellyfinItem[];
  /** Film Jellyfin id -> the collections (box sets) it belongs to. */
  collections: Map<string, JellyfinCollection[]>;
}

const itemFields = [
  "ProviderIds", "Overview", "PremiereDate", "ProductionYear", "CommunityRating", "DateCreated", "SortName",
  "ParentId", "SeriesId", "RunTimeTicks", "Genres", "Tags", "Studios", "OfficialRating", "ProductionLocations", "OriginalTitle",
].join(",");

async function fetchAllItems(connection: Required<JellyfinConnection>, query: Record<string, string>): Promise<JellyfinItem[]> {
  const url = baseUrl(connection.url);
  const items: JellyfinItem[] = [];
  const limit = 500;
  let startIndex = 0;
  let total = Number.POSITIVE_INFINITY;
  while (startIndex < total) {
    const params = new URLSearchParams({ ...query, StartIndex: String(startIndex), Limit: String(limit) });
    const page = await fetchJson<JellyfinItemsResponse>(
      `${url}/Users/${encodeURIComponent(connection.userId)}/Items?${params}`,
      { headers: headers(connection.apiKey) },
      30_000,
    );
    items.push(...page.Items);
    total = page.TotalRecordCount;
    if (page.Items.length === 0) break;
    startIndex += page.Items.length;
  }
  return items;
}

export async function fetchJellyfinLibrary(connection: Required<JellyfinConnection>): Promise<JellyfinLibrary> {
  const url = baseUrl(connection.url);
  const views = await fetchJson<{ Items: Array<{ Id: string; Name: string; CollectionType?: string }> }>(
    `${url}/Users/${encodeURIComponent(connection.userId)}/Views`,
    { headers: headers(connection.apiKey) },
  );
  const items: JellyfinItem[] = [];
  const seen = new Set<string>();
  // Fetch each library separately so TV, films and sport stay distinguishable.
  for (const view of views.Items.filter((entry) => !entry.CollectionType || ["tvshows", "movies", "mixed", "homevideos"].includes(entry.CollectionType))) {
    const libraryItems = await fetchAllItems(connection, {
      ParentId: view.Id,
      Recursive: "true",
      IncludeItemTypes: "Series,Movie,Episode",
      Fields: itemFields,
      EnableUserData: "true",
    });
    for (const item of libraryItems) {
      if (seen.has(item.Id)) continue;
      seen.add(item.Id);
      items.push({ ...item, LibraryName: view.Name });
    }
  }

  const collections = new Map<string, JellyfinCollection[]>();
  const boxSets = await fetchAllItems(connection, { Recursive: "true", IncludeItemTypes: "BoxSet", Fields: "ProviderIds" });
  for (const boxSet of boxSets) {
    const members = await fetchAllItems(connection, { ParentId: boxSet.Id, IncludeItemTypes: "Movie", Recursive: "true" });
    const collection = { name: boxSet.Name, tmdbId: Object.entries(boxSet.ProviderIds ?? {}).find(([key]) => key.toLowerCase() === "tmdb")?.[1] ?? null };
    for (const member of members) collections.set(member.Id, [...(collections.get(member.Id) ?? []), collection]);
  }
  return { items, collections };
}

export async function proxyJellyfinImage(
  connection: JellyfinConnection,
  itemId: string,
  type: "Primary" | "Backdrop",
): Promise<Response> {
  const url = baseUrl(connection.url);
  const params = new URLSearchParams({ maxWidth: "900", quality: "88" });
  return fetchWithTimeout(
    `${url}/Items/${encodeURIComponent(itemId)}/Images/${type}?${params}`,
    { headers: headers(connection.apiKey) },
    20_000,
  );
}

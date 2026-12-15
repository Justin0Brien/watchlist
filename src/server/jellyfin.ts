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
  Type: "Series" | "Movie" | "Episode";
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

export async function fetchJellyfinLibrary(connection: Required<JellyfinConnection>): Promise<JellyfinItem[]> {
  const url = baseUrl(connection.url);
  const items: JellyfinItem[] = [];
  const limit = 500;
  let startIndex = 0;
  let total = Number.POSITIVE_INFINITY;

  while (startIndex < total) {
    const params = new URLSearchParams({
      Recursive: "true",
      IncludeItemTypes: "Series,Movie,Episode",
      Fields: "ProviderIds,Overview,PremiereDate,ProductionYear,CommunityRating,DateCreated,SortName,ParentId,SeriesId,RunTimeTicks",
      EnableUserData: "true",
      StartIndex: String(startIndex),
      Limit: String(limit),
    });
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

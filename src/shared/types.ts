export type TrackingStatus = "following" | "paused" | "archived";
export type MediaKind = "series" | "movie";

export interface EpisodeSummary {
  id: number;
  title: string;
  seasonNumber: number;
  episodeNumber: number;
  airDate: string | null;
  airTimestamp: string | null;
  runtimeMinutes: number | null;
  watched: boolean;
  overview: string | null;
  imageUrl: string | null;
}

export interface LibraryItem {
  id: number;
  jellyfinId: string;
  kind: MediaKind;
  title: string;
  sortTitle: string;
  year: number | null;
  overview: string | null;
  premiereDate: string | null;
  communityRating: number | null;
  imageUrl: string | null;
  backdropUrl: string | null;
  trackingStatus: TrackingStatus;
  watched: boolean;
  watchedEpisodeCount: number;
  episodeCount: number;
  progressPercent: number;
  tvmazeId: number | null;
  network: string | null;
  seriesStatus: string | null;
  nextEpisode: EpisodeSummary | null;
  lastWatchedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  missingFromJellyfin: boolean;
  importedViewingCount: number;
}

export interface DashboardData {
  upcoming: Array<EpisodeSummary & { show: Pick<LibraryItem, "id" | "title" | "imageUrl"> }>;
  continueWatching: LibraryItem[];
  recentlyWatched: LibraryItem[];
  stats: {
    following: number;
    unwatchedEpisodes: number;
    nextSevenDays: number;
    libraryItems: number;
  };
  lastSync: SyncStatus | null;
}

export interface SyncStatus {
  id: number;
  status: "running" | "success" | "failed";
  startedAt: string;
  finishedAt: string | null;
  itemsImported: number;
  schedulesUpdated: number;
  message: string | null;
}

export interface PublicSettings {
  jellyfinUrl: string;
  jellyfinUserId: string;
  jellyfinApiKeySet: boolean;
  tmdbTokenSet: boolean;
  timezone: string;
  country: string;
  syncIntervalHours: number;
  configured: boolean;
}

export interface JellyfinTestResult {
  ok: boolean;
  serverName?: string;
  serverVersion?: string;
  users?: Array<{ id: string; name: string }>;
  message?: string;
}

export interface DiscoveryItem {
  id: number;
  kind: MediaKind;
  title: string;
  overview: string;
  date: string | null;
  imageUrl: string | null;
  backdropUrl: string | null;
  rating: number | null;
  availability?: string;
}

export interface DiscoveryData {
  providerReady: boolean;
  trendingShows: DiscoveryItem[];
  upcomingShows: DiscoveryItem[];
  trendingMovies: DiscoveryItem[];
  upcomingMovies: DiscoveryItem[];
}

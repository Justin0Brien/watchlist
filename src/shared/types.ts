/** "following" is shown as "Watching"; "archived" as "Not watching". */
export type TrackingStatus = "following" | "archived";
export type MediaKind = "series" | "movie" | "sport";
export type Section = "tv" | "films" | "sport";

export const sectionKinds: Record<Section, MediaKind> = { tv: "series", films: "movie", sport: "sport" };
export const kindSections: Record<MediaKind, Section> = { series: "tv", movie: "films", sport: "sport" };

export type WatchedSource = "jellyfin" | "netflix" | "manual" | "bulk";

export interface EpisodeSummary {
  id: number;
  title: string;
  seasonNumber: number;
  episodeNumber: number;
  airDate: string | null;
  airTimestamp: string | null;
  runtimeMinutes: number | null;
  watched: boolean;
  /** When it was actually watched; null when only the fact is known. */
  watchedAt: string | null;
  inLibrary: boolean;
  overview: string | null;
  imageUrl: string | null;
  /** Sport only: e.g. "Abu Dhabi Grand Prix" and "Qualifying". */
  roundName: string | null;
  sessionName: string | null;
  venue: string | null;
}

export type SeriesState = "continuing" | "ended" | "upcoming" | null;
export type RequestBadge = "requested" | "awaiting_approval" | "failed" | null;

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
  runtimeMinutes?: number | null;
  imageUrl: string | null;
  backdropUrl: string | null;
  tmdbId: number | null;
  trackingStatus: TrackingStatus;
  /** Films: watched. Series/sport: every aired episode watched. */
  watched: boolean;
  wantToWatch: boolean;
  autoRequest: boolean;
  /** Present in Jellyfin now. */
  inLibrary: boolean;
  /** Not in Jellyfin, kept because you have viewing history for it. */
  historyOnly: boolean;
  releasedSetKnown?: boolean;
  seasonCount?: number;
  episodeCount: number;
  airedEpisodeCount: number;
  watchedEpisodeCount: number;
  upcomingEpisodeCount: number;
  inLibraryEpisodeCount: number;
  missingEpisodeCount: number;
  progressPercent: number;
  nextEpisode: EpisodeSummary | null;
  nextToWatch: EpisodeSummary | null;
  tvmazeId: number | null;
  network: string | null;
  seriesStatus: string | null;
  seriesState: SeriesState;
  genres: string[];
  keywords: string[];
  studios: string[];
  countries: string[];
  originalLanguage: string | null;
  officialRating: string | null;
  collections: CollectionRef[];
  awardTags: string[];
  awardsText: string | null;
  ratings: Ratings;
  releaseDates: ReleaseDates | null;
  request: RequestBadge;
  lastWatchedAt: string | null;
  dateAdded: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  missingFromJellyfin: boolean;
  importedViewingCount: number;
}

export interface CollectionRef {
  name: string;
  tmdbId: number | null;
}

export interface Ratings {
  imdb?: string;
  rottenTomatoes?: string;
  metacritic?: string;
}

export interface ReleaseDates {
  cinema: string | null;
  digital: string | null;
  physical: string | null;
}

export type ShowRef = Pick<LibraryItem, "id" | "kind" | "title" | "imageUrl"> & Partial<Pick<LibraryItem, "year" | "communityRating" | "network" | "genres" | "awardTags" | "episodeCount" | "seasonCount" | "seriesState" | "runtimeMinutes" | "ratings">>;

export interface CalendarEntry {
  key: string;
  type: "episode" | "sport" | "film";
  date: string;
  timestamp: string | null;
  title: string;
  subtitle: string;
  show: ShowRef;
  episode: EpisodeSummary | null;
  /** Films: which release this date is. */
  releaseType?: "cinema" | "digital" | "physical";
}

export interface RecentViewing {
  show: ShowRef;
  episode: Pick<EpisodeSummary, "id" | "title" | "seasonNumber" | "episodeNumber" | "sessionName" | "roundName" | "runtimeMinutes"> | null;
  watchedAt: string;
  completion?: "completed" | "unknown";
  source: WatchedSource;
}

export interface DashboardData {
  upcoming: CalendarEntry[];
  continueWatching: LibraryItem[];
  wantToWatch: LibraryItem[];
  recentlyWatched: RecentViewing[];
  stats: {
    following: number;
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

/** Service-neutral availability shown on Discover cards. */
export type Availability = "in_library" | "requested" | "blocked" | null;

export interface DiscoveryItem {
  genres?: string[];
  awardTags?: string[];
  network?: string | null;
  statusLabel?: string | null;
  seasonCount?: number | null;
  episodeCount?: number | null;
  popularity?: number | null;
  id: number;
  kind: "series" | "movie";
  title: string;
  overview: string;
  date: string | null;
  imageUrl: string | null;
  backdropUrl: string | null;
  rating: number | null;
  availability?: Availability;
}

/** A film in a collection, with what you have done with it. */
export interface CollectionPart extends DiscoveryItem {
  localId: number | null;
  watched: boolean;
  wantToWatch: boolean;
}

export interface CollectionDetails {
  id: number;
  name: string;
  parts: CollectionPart[];
}

export interface DiscoveryRow {
  id: string;
  title: string;
  items: DiscoveryItem[];
}

export interface DiscoveryData {
  providerReady: boolean;
  trendingShows: DiscoveryItem[];
  upcomingShows: DiscoveryItem[];
  trendingMovies: DiscoveryItem[];
  upcomingMovies: DiscoveryItem[];
}

/** Episode watched state before a change, so it can be undone exactly. */
export interface EpisodeState {
  id: number;
  watched: boolean;
  watchedAt: string | null;
  watchedSource: WatchedSource | null;
  unwatchedAt: string | null;
}

export interface FilmState {
  id: number;
  watched: boolean;
  watchedAt: string | null;
  unwatchedAt: string | null;
  wantToWatch?: boolean;
}

export interface HistoryChange {
  item: LibraryItem | null;
  changed: number;
  previous: { episodes: EpisodeState[]; film: FilmState | null };
}

export type RequestStateName =
  | "in_library" | "airing" | "missing" | "requested" | "awaiting_approval"
  | "waiting_release" | "downloading" | "failed" | "not_in_library" | "blocked";

export interface SeasonAvailability {
  number: number;
  name: string;
  episodeCount: number;
  airedCount: number;
  inLibraryCount: number;
  status: "in_library" | "airing" | "partial" | "requested" | "missing" | "upcoming";
  requestable: boolean;
}

export interface RequestState {
  state: RequestStateName;
  label: string;
  detail: string | null;
  tone: "good" | "pending" | "warn" | "neutral";
  primary: { type: "request" | "request_missing" | "retry"; label: string; seasons: number[] } | null;
  canCancel: boolean;
  seasons: SeasonAvailability[];
  manageUrl: string | null;
}

export interface AutoRequestCandidate {
  mediaId: number;
  title: string;
  tmdbId: number;
  seasons: number[];
  reason: string;
}

export interface TitleDetails {
  tmdbRating?: number | null;
  seasonCount: number | null;
  episodeCount: number | null;
  tagline: string | null;
  productionCompanies: string[];
  countries: string[];
  originalLanguage: string | null;
  kind: MediaKind;
  title: string;
  overview: string;
  imageUrl: string | null;
  year: number | null;
  date: string | null;
  statusLabel: string | null;
  network: string | null;
  genres: string[];
  cast: string[];
  runtime: number | null;
  tmdbId: number | null;
  local: LibraryItem | null;
  episodes: EpisodeSummary[];
  request: RequestState | null;
  requestServiceReady: boolean;
  releaseDates: ReleaseDates | null;
  streamingProviders: string[];
  viewingEntries: Array<{ title: string; watchedOn: string }>;
  awardTags: string[];
  awardsText: string | null;
  ratings: Ratings;
  collection: { name: string; tmdbId: number | null } | null;
  hiddenFromDiscover: boolean;
  links: { tmdb: string | null; imdb: string | null; wikipedia: string; manage: string | null };
}

export interface PersonCredit {
  id: number;
  name: string;
  imageUrl: string | null;
  roles: string[];
  department: string | null;
  guest: boolean;
}
export interface CreditsData {
  cast: PersonCredit[];
  crew: PersonCredit[];
  note: string;
}
export interface EpisodeDetailsData {
  title: string;
  overview: string;
  imageUrl: string | null;
  date: string | null;
  runtime: number | null;
  rating: number | null;
  credits: CreditsData;
}
export interface PersonDetailsData {
  id: number;
  name: string;
  imageUrl: string | null;
  biography: string;
  birthday: string | null;
  deathday: string | null;
  birthplace: string | null;
  knownFor: string | null;
  aliases: string[];
  imdbId: string | null;
  filmography: Array<DiscoveryItem & { roles: string[] }>;
  history: Array<{ localId: number; kind: "series" | "movie"; title: string; roles: string[]; lastWatched: string | null; verified: boolean; episodes: number }>;
}

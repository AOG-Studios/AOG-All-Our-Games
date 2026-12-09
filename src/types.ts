export interface Game {
  id: string;
  title: string;
  platform: string;
  appId: string | null;
  installPath: string | null;
  executable: string | null;
  lastPlayed: string | null;
  addedAt: string | null;
  isFavorite: boolean;
  isSubscription?: boolean;
  playtimeMinutes: number | null;
  genres: string[];
  tags: string[];
  operatingSystems: string[];
  sortingTitle?: string | null;
  developers?: string[];
  publishers?: string[];
  releaseDate?: string | null;
  rating?: number | null;
  coverImage?: string | null;
  backgroundImage?: string | null;
  iconImage?: string | null;
  metadataEdited?: boolean;
}

export interface ErrorNotification {
  id: string;
  code: number;
  message: string;
  createdAt: number;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  notes: string;
  publishedAt: string | null;
  releaseUrl: string;
  updateAvailable: boolean;
  installable: boolean;
  installUnavailableReason: string | null;
}

export interface UpdateDownloadProgress {
  downloaded: number;
  total: number;
}

export interface GameMetadata {
  id: string;
  title: string;
  sortingTitle: string | null;
  genres: string[];
  developers: string[];
  publishers: string[];
  releaseDate: string | null;
  rating: number | null;
  tags: string[];
  coverImage: string | null;
  backgroundImage: string | null;
  iconImage: string | null;
}

export interface SteamAchievement {
  id: string;
  name: string;
  description: string;
  icon: string | null;
  iconGray: string | null;
  hidden: boolean;
  playerPercentUnlocked: number | null;
  unlocked: boolean;
  unlockedAt: number | null;
}

export interface SteamGameDetails {
  achievements: SteamAchievement[];
  playtimeMinutes: number | null;
  lastPlayed: string | null;
  storeInfo: SteamStoreInfo | null;
  storeInfoError: string | null;
  friends: SteamFriendStats[];
  friendsError: string | null;
}

export interface SteamGameDetailsProgress {
  steamId: string;
  appId: string;
  details: SteamGameDetails;
}

export interface EpicGameDetails {
  storeInfo: SteamStoreInfo;
  coverImage: string | null;
}

export interface SteamFriendStats {
  steamId: string;
  name: string;
  achievementPercent: number | null;
  playtimeMinutes: number | null;
  lastPlayed: string | null;
}

export interface SteamFriendPresence {
  steamId: string;
  name: string;
  status: string;
  currentGame: string | null;
  avatarUrl: string | null;
}

export interface SteamStoreInfo {
  description: string | null;
  headerImage: string | null;
  screenshots: SteamStoreScreenshot[];
  videos: SteamStoreVideo[];
  genres: string[];
  categories: string[];
  releaseDate: string | null;
  criticScore: number | null;
  developers: string[];
  publishers: string[];
}

export interface SteamStoreScreenshot {
  full: string;
  thumbnail: string;
}

export interface SteamStoreVideo {
  title: string;
  url: string;
  thumbnail: string;
  fallbackUrls?: string[];
}

export interface SteamMetadataImportSummary {
  gamesUpdated: number;
  tagsImported: number;
  favoritesImported: number;
  hiddenGameIds: string[];
}

export interface ScanSummary {
  gamesFound: number;
  launchers: string[];
  warnings: string[];
}

export type LibraryView =
  | "All Games"
  | "Recently Played"
  | "Favorites"
  | "Installed Games"
  | string;

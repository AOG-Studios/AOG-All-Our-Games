import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  Check,
  ChevronRight,
  Filter,
  Gamepad2,
  Grid2X2,
  List,
  Link2,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "./icons";
import { type CSSProperties, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GameDetail } from "./components/GameDetail";
import { AppBottomBar } from "./components/AppBottomBar";
import { ChangelogDialog } from "./components/ChangelogDialog";
import { DiscoverStores } from "./components/DiscoverStores";
import {
  GameGrid,
  type GameCardFields,
  type GameGrouping,
  type GameSortMetrics,
  type ListViewFields,
} from "./components/GameGrid";
import { SettingsDialog, type SettingsSection } from "./components/SettingsDialog";
import {
  applyScrollSpeed,
  readGameLaunchBehavior,
  readInterfaceNumber,
  readWindowCloseBehavior,
  readWindowMinimizeBehavior,
  type GameLaunchBehavior,
  type WindowCloseBehavior,
  type WindowMinimizeBehavior,
} from "./lib/interfaceSettings";
import type { GameEditDefaults, GameMediaDefaults } from "./components/GameEditDialog";
import { Sidebar } from "./components/Sidebar";
import { SteamFriendsToggle, WindowControls } from "./components/WindowControls";
import { SteamFriendsDrawer } from "./components/SteamFriendsDrawer";
import {
  connectSteam,
  connectEpic,
  disconnectSteam,
  disconnectEpic,
  getAutoStart,
  getEpicAccountId,
  getEpicAccountName,
  isEpicAccountConfigured,
  getSteamAccountId,
  getSteamAccountName,
  getSteamGameDetails,
  importSteamMetadata,
  isDesktop,
  launchGame,
  listGames,
  isGameRunning,
  openAogWebsite,
  openAogFeedback,
  checkForAogUpdates,
  installAogUpdate,
  openGameFolder,
  openSteamStorePage,
  scanLibrary,
  saveGameMetadata,
  setAutoStart as setAutoStartInSystem,
  syncSteam,
  syncEpic,
  toggleFavorite,
  uninstallGame as uninstallInstalledGame,
} from "./lib/desktop";
import { initialLibraryView, isStartingPage, readStartingPage, type StartingPage } from "./lib/startingPage";
import type { ErrorNotification, Game, GameMetadata, LibraryView, ScanSummary, SteamGameDetails, SteamGameDetailsProgress, UpdateDownloadProgress, UpdateInfo } from "./types";
import { getErrorCode, safeErrorMessage } from "./lib/errorCodes";
import { useLocalization } from "./lib/localization";
import localChangelog from "../CHANGELOG.txt?raw";

type SortOrder =
  | "achievements"
  | "criticsRating"
  | "dateAdded"
  | "gameTime"
  | "genre"
  | "lastPlayed"
  | "platform"
  | "rating"
  | "releaseDate"
  | "sizeOnDisk"
  | "tags"
  | "title";
type LibraryLayout = "grid" | "list";
type CachedSteamGameDetails = {
  cachedAt: number;
  complete: boolean;
  details: SteamGameDetails;
};
const steamGameDetailsStorageKey = "aog-steam-game-details-cache-v3";
const legacySteamGameDetailsStorageKey = "aog-steam-game-details-cache-v2";
const steamGameDetailsCacheTtlMs = 15 * 60 * 1000;
const steamGameDetailsCacheLimit = 24;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isInvalidEpicRefreshTokenError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.toLowerCase().includes("invalid_refresh_token");
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isSteamGameDetails(value: unknown): value is SteamGameDetails {
  if (!isRecord(value) || !Array.isArray(value.achievements) || !Array.isArray(value.friends)) {
    return false;
  }

  const achievementsValid = value.achievements.every((achievement) =>
    isRecord(achievement) &&
    typeof achievement.id === "string" &&
    typeof achievement.name === "string" &&
    typeof achievement.description === "string" &&
    isNullableString(achievement.icon) &&
    isNullableString(achievement.iconGray) &&
    typeof achievement.hidden === "boolean" &&
    (typeof achievement.playerPercentUnlocked === "number" || achievement.playerPercentUnlocked === null) &&
    typeof achievement.unlocked === "boolean" &&
    (typeof achievement.unlockedAt === "number" || achievement.unlockedAt === null),
  );
  const friendsValid = value.friends.every((friend) =>
    isRecord(friend) &&
    typeof friend.steamId === "string" &&
    typeof friend.name === "string" &&
    (typeof friend.achievementPercent === "number" || friend.achievementPercent === null) &&
    (typeof friend.playtimeMinutes === "number" || friend.playtimeMinutes === null) &&
    isNullableString(friend.lastPlayed),
  );
  const storeInfoValid = value.storeInfo === null || (
    isRecord(value.storeInfo) &&
    isNullableString(value.storeInfo.description) &&
    isNullableString(value.storeInfo.headerImage) &&
    Array.isArray(value.storeInfo.screenshots) &&
    value.storeInfo.screenshots.every((screenshot) =>
      isRecord(screenshot) &&
      typeof screenshot.full === "string" &&
      typeof screenshot.thumbnail === "string",
    ) &&
    Array.isArray(value.storeInfo.videos) &&
    value.storeInfo.videos.every((video) =>
      isRecord(video) &&
      typeof video.title === "string" &&
      typeof video.url === "string" &&
      typeof video.thumbnail === "string" &&
      (video.fallbackUrls === undefined || isStringArray(video.fallbackUrls)),
    ) &&
    isStringArray(value.storeInfo.genres) &&
    isStringArray(value.storeInfo.categories) &&
    isNullableString(value.storeInfo.releaseDate) &&
    (typeof value.storeInfo.criticScore === "number" || value.storeInfo.criticScore === null) &&
    isStringArray(value.storeInfo.developers) &&
    isStringArray(value.storeInfo.publishers)
  );

  return achievementsValid &&
    friendsValid &&
    (typeof value.playtimeMinutes === "number" || value.playtimeMinutes === null) &&
    isNullableString(value.lastPlayed) &&
    storeInfoValid &&
    isNullableString(value.storeInfoError) &&
    isNullableString(value.friendsError);
}

function readSteamGameDetailsCache(): Record<string, CachedSteamGameDetails> {
  const entries: Record<string, CachedSteamGameDetails> = {};
  try {
    for (const [storageKey, version] of [
      [legacySteamGameDetailsStorageKey, 2],
      [steamGameDetailsStorageKey, 3],
    ] as const) {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) continue;

      try {
        const parsed: unknown = JSON.parse(raw);
        if (!isRecord(parsed) || parsed.version !== version || !isRecord(parsed.entries)) {
          throw new Error("Steam details cache has an unsupported format.");
        }

        const storedEntries = Object.entries(parsed.entries);
        const validEntries = storedEntries.filter((entry): entry is [string, CachedSteamGameDetails] => {
          const cached = entry[1];
          return isRecord(cached) &&
            typeof cached.cachedAt === "number" &&
            typeof cached.complete === "boolean" &&
            isSteamGameDetails(cached.details);
        });
        if (validEntries.length !== storedEntries.length) {
          console.warn("Discarded invalid entries from the Steam game details cache.");
        }
        for (const [key, cached] of validEntries) {
          entries[key] = version === 2 ? { ...cached, complete: false } : cached;
        }
      } catch (error) {
        console.warn(`Could not read the Steam game details cache at ${storageKey}.`, error);
      }
    }
    return entries;
  } catch (error) {
    console.warn("Could not read the Steam game details cache.", error);
    return entries;
  }
}

function writeSteamGameDetailsCache(entries: Record<string, CachedSteamGameDetails>): void {
  const newestEntries = Object.entries(entries)
    .sort((left, right) => right[1].cachedAt - left[1].cachedAt)
    .slice(0, steamGameDetailsCacheLimit);

  try {
    window.localStorage.setItem(
      steamGameDetailsStorageKey,
      JSON.stringify({ version: 3, entries: Object.fromEntries(newestEntries) }),
    );
  } catch (error) {
    console.warn("Could not save the Steam game details cache.", error);
  }
}

const sortOptions: Array<{ value: SortOrder; label: string }> = [
  { value: "achievements", label: "Achievements %" },
  { value: "criticsRating", label: "Critics rating" },
  { value: "dateAdded", label: "Date added" },
  { value: "gameTime", label: "Game time" },
  { value: "genre", label: "Genre" },
  { value: "lastPlayed", label: "Last played" },
  { value: "platform", label: "Platform" },
  { value: "rating", label: "Rating" },
  { value: "releaseDate", label: "Release date" },
  { value: "sizeOnDisk", label: "Size on disk" },
  { value: "tags", label: "Tags" },
  { value: "title", label: "Title" },
];
const groupOptions: Array<{ value: GameGrouping; label: string }> = [
  { value: "none", label: "Don't group" },
  { value: "criticsRating", label: "Critics rating" },
  { value: "dateAdded", label: "Date added" },
  { value: "genre", label: "Genre" },
  { value: "installed", label: "Installed" },
  { value: "platform", label: "Platform" },
  { value: "rating", label: "Rating" },
  { value: "releaseDate", label: "Release date" },
  { value: "subscription", label: "Subscription" },
  { value: "tags", label: "Tags" },
];
const gridCardFieldOptions: Array<{ value: keyof GameCardFields; label: string }> = [
  { value: "title", label: "Title" },
  { value: "rating", label: "Rating" },
  { value: "status", label: "Status" },
  { value: "additionalData", label: "Additional data" },
];
const listFieldOptions: Array<{ value: keyof ListViewFields; label: string; unavailable?: boolean }> = [
  { value: "achievements", label: "Achievements %" },
  { value: "criticsRating", label: "Critics rating" },
  { value: "gameIcon", label: "Game icon" },
  { value: "gameTime", label: "Game time" },
  { value: "genres", label: "Genres" },
  { value: "lastPlayed", label: "Last played" },
  { value: "platformIcon", label: "Platform icon" },
  { value: "platformName", label: "Platform name" },
  { value: "rating", label: "Rating" },
  { value: "releaseDate", label: "Release date" },
  { value: "sizeOnDisk", label: "Size on disk", unavailable: true },
  { value: "status", label: "Status" },
  { value: "tags", label: "Tags" },
];
const defaultGridCardFields: GameCardFields = {
  title: false,
  rating: false,
  status: false,
  additionalData: false,
};
const defaultListViewFields: ListViewFields = {
  achievements: true,
  criticsRating: false,
  gameIcon: true,
  gameTime: true,
  genres: false,
  lastPlayed: false,
  platformIcon: true,
  platformName: false,
  rating: true,
  releaseDate: false,
  sizeOnDisk: false,
  status: true,
  tags: true,
};
const emptyGameMetrics: GameSortMetrics = {
  achievementPercent: null,
  criticScore: null,
  playtimeMinutes: null,
};
const platformFilterOptions = ["Epic Games", "Other", "Steam"];
const operatingSystemOptions = ["Windows", "macOS", "Linux"];
const steamLaunchBannerMessage = "Please wait, we are launching a Steam game";
const isStorePlatform = (platform: string): boolean =>
  platform === "Epic Games" || platform === "Steam";

function compareSortValues(
  left: string | number | null,
  right: string | number | null,
  direction: "asc" | "desc" = "asc",
): number {
  if (left === null || left === "") return right === null || right === "" ? 0 : 1;
  if (right === null || right === "") return -1;
  const result = typeof left === "number" && typeof right === "number"
    ? left - right
    : String(left).localeCompare(String(right));
  return direction === "desc" ? -result : result;
}

function libraryArtworkSource(game: Game): string | null {
  const background = game.backgroundImage?.trim();
  if (background) return background;

  const cover = game.coverImage?.trim();
  if (game.metadataEdited && cover) return cover;

  if (game.platform === "Steam" && game.appId?.trim()) {
    const appId = encodeURIComponent(game.appId.trim());
    return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900_2x.jpg`;
  }

  return cover || game.iconImage?.trim() || null;
}

function recentArtworkSource(game: Game): string | null {
  const cover = game.coverImage?.trim();
  if (cover) return cover;

  if (game.platform === "Steam" && game.appId?.trim()) {
    const appId = encodeURIComponent(game.appId.trim());
    return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`;
  }

  return game.platform === "Epic Games" ? null : game.iconImage?.trim() || null;
}

function storedDensity(): number {
  const value = Number(localStorage.getItem("aog-density"));
  return value >= 150 && value <= 220 ? value : 150;
}

function storedLayout(): LibraryLayout {
  return localStorage.getItem("aog-layout") === "list" ? "list" : "grid";
}

function storedBoolean(key: string, fallback: boolean): boolean {
  const value = localStorage.getItem(key);
  return value === null ? fallback : value === "true";
}

function storedGridCardFields(): GameCardFields {
  const value = localStorage.getItem("aog-grid-card-fields");
  if (!value) return defaultGridCardFields;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) return defaultGridCardFields;
    return {
      title: parsed.title === true,
      rating: parsed.rating === true,
      status: parsed.status === true,
      additionalData: parsed.additionalData === true,
    };
  } catch (error) {
    console.warn("Could not read grid card options from local storage; using defaults.", error);
    return defaultGridCardFields;
  }
}

function storedListViewFields(): ListViewFields {
  const value = localStorage.getItem("aog-list-view-fields");
  if (!value) return defaultListViewFields;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) return defaultListViewFields;
    return {
      achievements: parsed.achievements === true,
      criticsRating: parsed.criticsRating === true,
      gameIcon: parsed.gameIcon === true,
      gameTime: parsed.gameTime === true,
      genres: parsed.genres === true,
      lastPlayed: parsed.lastPlayed === true,
      platformIcon: parsed.platformIcon === true,
      platformName: parsed.platformName === true,
      rating: parsed.rating === true,
      releaseDate: parsed.releaseDate === true,
      sizeOnDisk: false,
      status: parsed.status === true,
      tags: parsed.tags === true,
    };
  } catch (error) {
    console.warn("Could not read list view options from local storage; using defaults.", error);
    return defaultListViewFields;
  }
}

function storedListRowHeight(): number {
  const value = Number(localStorage.getItem("aog-list-row-height"));
  if (value === 28 || value === 32) return 36;
  return value >= 24 && value <= 40 ? value : 36;
}

function storedStringArray(key: string): string[] {
  try {
    const value = localStorage.getItem(key);
    if (!value) return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string")
      ? parsed
      : [];
  } catch {
    console.warn(`Could not read ${key} from local storage; using an empty list.`);
    return [];
  }
}

const GAME_START_DETECTION_TIMEOUT_MS = 180_000;

export default function App() {
  const { translate } = useLocalization();
  const [games, setGames] = useState<Game[]>([]);
  const [steamAccountId, setSteamAccountId] = useState<string | null>(null);
  const [steamAccountName, setSteamAccountName] = useState<string | null>(null);
  const [steamFriendsOpen, setSteamFriendsOpen] = useState(false);
  const [showFriendsSidebar, setShowFriendsSidebar] = useState(() => storedBoolean("aog-show-friends-sidebar", true));
  const [scrollSpeed, setScrollSpeed] = useState(() => readInterfaceNumber("aog-scroll-speed", 1.5, 0.5, 3));
  const [uiZoom, setUiZoom] = useState(() => readInterfaceNumber("aog-ui-zoom", 100, 80, 120));
  const [windowMinimizeBehavior, setWindowMinimizeBehavior] = useState<WindowMinimizeBehavior>(readWindowMinimizeBehavior);
  const [windowCloseBehavior, setWindowCloseBehavior] = useState<WindowCloseBehavior>(readWindowCloseBehavior);
  const [gameLaunchBehavior, setGameLaunchBehavior] = useState<GameLaunchBehavior>(readGameLaunchBehavior);
  const [epicAccountId, setEpicAccountId] = useState<string | null>(null);
  const [epicAccountName, setEpicAccountName] = useState<string | null>(null);
  const [epicLegendaryAvailable, setEpicLegendaryAvailable] = useState(false);
  const [startingPage, setStartingPage] = useState<StartingPage>(readStartingPage);
  const [activeView, setActiveView] = useState<LibraryView>(() => initialLibraryView(readStartingPage()));
  const [viewHistory, setViewHistory] = useState<LibraryView[]>(() => [initialLibraryView(readStartingPage())]);
  const [viewHistoryIndex, setViewHistoryIndex] = useState(0);
  const [selectedGame, setSelectedGame] = useState<Game | null>(null);
  const [search, setSearch] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [showInstalledOnly, setShowInstalledOnly] = useState(false);
  const [showNotInstalledOnly, setShowNotInstalledOnly] = useState(false);
  const [platformFilters, setPlatformFilters] = useState<string[]>([]);
  const [genreFilters, setGenreFilters] = useState<string[]>([]);
  const [operatingSystemFilters, setOperatingSystemFilters] = useState<string[]>([]);
  const [showNoTagsOnly, setShowNoTagsOnly] = useState(false);
  const [showHiddenOnly, setShowHiddenOnly] = useState(false);
  const [hiddenGameIds, setHiddenGameIds] = useState<string[]>(() => storedStringArray("aog-hidden-games"));
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [sortOrder, setSortOrder] = useState<SortOrder>("title");
  const [groupBy, setGroupBy] = useState<GameGrouping>("none");
  const [density, setDensity] = useState(storedDensity);
  const [gridCardFields, setGridCardFields] = useState<GameCardFields>(storedGridCardFields);
  const [listViewFields, setListViewFields] = useState<ListViewFields>(storedListViewFields);
  const [listRowHeight, setListRowHeight] = useState(storedListRowHeight);
  const [layout, setLayout] = useState<LibraryLayout>(storedLayout);
  const theme = "charcoal";
  const accentColor = "#20b8f2";
  const [scanOnStartup, setScanOnStartup] = useState(() => storedBoolean("aog-scan-startup", true));
  const [autoStart, setAutoStart] = useState(() => storedBoolean("aog-auto-start", false));
  const [artworkEnabled, setArtworkEnabled] = useState(() => storedBoolean("aog-artwork", true));
  const [failedLibraryArtworkSources, setFailedLibraryArtworkSources] = useState<string[]>([]);
  const [closeEpicOnGameClose, setCloseEpicOnGameClose] = useState(() => storedBoolean("aog-close-epic-on-game-close", false));
  const [closeSteamOnGameClose, setCloseSteamOnGameClose] = useState(() => storedBoolean("aog-close-steam-on-game-close", false));
  const [showSteamSubscriptions, setShowSteamSubscriptions] = useState(() => storedBoolean("aog-show-steam-subscriptions", true));
  const [isScanning, setIsScanning] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOverlayOpen, setSidebarOverlayOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null);
  const updateCheckStarted = useRef(false);
  const [errorNotifications, setErrorNotifications] = useState<ErrorNotification[]>([]);
  const notificationSequence = useRef(0);
  const forceExitOnClose = useRef(false);
  const setErrorMessage = useCallback((message: string) => {
    const normalized = message.trim().toLowerCase();
    if (
      !normalized ||
      normalized.includes("steam did not return achievement definitions (nomatch)") ||
      /steam(?: guard)? sign-in (?:was )?cancel(?:led|ed)/.test(normalized)
    ) return;

    const createdAt = Date.now();
    const detail = safeErrorMessage(message).replace(/\s+/g, " ").slice(0, 180);
    setErrorNotifications((current) => [
      {
        id: `${createdAt}-${notificationSequence.current++}`,
        code: getErrorCode(message),
        message: detail,
        createdAt,
      },
      ...current,
    ].slice(0, 50));
  }, []);
  const [toastMessage, setToastMessage] = useState("");
  const [scanSummary, setScanSummary] = useState<ScanSummary | null>(null);
  const [runningIds, setRunningIds] = useState<string[]>([]);
  const pendingGameStarts = useRef(new Map<string, number>());
  const steamGameDetailsCache = useRef<Record<string, CachedSteamGameDetails> | null>(null);
  if (steamGameDetailsCache.current === null) {
    steamGameDetailsCache.current = readSteamGameDetailsCache();
  }
  const [steamGameDetails, setSteamGameDetails] = useState<Record<string, SteamGameDetails>>(() =>
    Object.fromEntries(
      Object.entries(steamGameDetailsCache.current ?? {}).map(([key, cached]) => [key, cached.details]),
    ),
  );
  const [steamGameProgress, setSteamGameProgress] = useState<Record<string, SteamGameDetails>>({});
  const steamGameDetailRequests = useRef(new Map<string, Promise<SteamGameDetails>>());
  const steamProgressListener = useRef<Promise<void>>(Promise.resolve());
  const [loadingSteamGameId, setLoadingSteamGameId] = useState<string | null>(null);
  const [steamGameDetailsError, setSteamGameDetailsError] = useState<{ gameId: string; message: string } | null>(null);
  const selectedGameId = selectedGame?.id;
  const selectedGamePlatform = selectedGame?.platform;
  const selectedGameAppId = selectedGame?.appId;
  const epicImportInProgress = useRef(false);
  const launchingSteamGameId = useRef<string | null>(null);
  const started = useRef(false);
  const scanOnStartupRef = useRef(scanOnStartup);
  scanOnStartupRef.current = scanOnStartup;
  const searchInput = useRef<HTMLInputElement>(null);
  const cacheSteamGameDetails = (
    cacheKey: string,
    details: SteamGameDetails,
    complete: boolean,
  ) => {
    const current = steamGameDetailsCache.current ?? {};
    if (!complete && current[cacheKey]?.complete) return;

    const next = {
      ...current,
      [cacheKey]: { cachedAt: Date.now(), complete, details },
    };
    const retainedEntries = Object.fromEntries(
      Object.entries(next)
        .sort((left, right) => right[1].cachedAt - left[1].cachedAt)
        .slice(0, steamGameDetailsCacheLimit),
    );
    steamGameDetailsCache.current = retainedEntries;
    writeSteamGameDetailsCache(retainedEntries);
  };
  const toolbarMenuRef = useRef<HTMLDivElement>(null);
  const optionsMenuRef = useRef<HTMLDivElement>(null);
  const settingsWindowOpening = useRef(false);
  const gameEditWindowOpenings = useRef(new Set<string>());

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow().onCloseRequested((event) => {
      if (forceExitOnClose.current || readWindowCloseBehavior() !== "tray") return;
      event.preventDefault();
      void getCurrentWindow().hide().catch((error: unknown) => {
        setErrorMessage(`Could not minimize AOG to the system tray: ${String(error)}`);
      });
    }).then((stop) => {
      if (active) {
        unlisten = stop;
      } else {
        stop();
      }
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Could not monitor window close requests: ${String(error)}`);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [setErrorMessage]);

  useEffect(() => {
    if (!isDesktop || updateCheckStarted.current) return;
    updateCheckStarted.current = true;
    setCheckingUpdates(true);
    void checkForAogUpdates()
      .then((info) => {
        setUpdateInfo(info);
        if (info.updateAvailable) setChangelogOpen(true);
      })
      .catch((error: unknown) => {
        setUpdateError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        setCheckingUpdates(false);
      });
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let mounted = true;
    let unlisten: (() => void) | undefined;
    void listen<UpdateDownloadProgress>("update-download-progress", (event) => {
      if (mounted) setUpdateProgress(event.payload);
    }).then((stop) => {
      unlisten = stop;
      if (!mounted) stop();
    }).catch((error: unknown) => {
      if (mounted) setUpdateError(`Update progress could not be observed: ${String(error)}`);
    });
    return () => {
      mounted = false;
      unlisten?.();
    };
  }, []);

  const refresh = useCallback(async () => {
    const [library, accountId, accountName, epicId, epicName, legendaryAvailable] = await Promise.all([
      listGames(),
      getSteamAccountId(),
      getSteamAccountName(),
      getEpicAccountId(),
      getEpicAccountName(),
      isEpicAccountConfigured(),
    ]);
    setGames(library);
    setSteamAccountId(accountId);
    setSteamAccountName(accountName);
    setEpicAccountId(epicId);
    setEpicAccountName(epicName);
    setEpicLegendaryAvailable(legendaryAvailable);
    setSelectedGame((current) => current ? library.find((game) => game.id === current.id) ?? null : null);
    return library;
  }, []);

  const scan = useCallback(async () => {
    if (!isDesktop) return;
    setIsScanning(true);
    try {
      const summary = await scanLibrary();
      await refresh();
      setScanSummary(summary);
      if (summary.warnings.length) {
        setErrorMessage(summary.warnings.join(" · "));
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setIsScanning(false);
    }
  }, [refresh]);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    let mounted = true;
    if (!started.current) {
      started.current = true;
      void (async () => {
        try {
          const library = await refresh();
          if (scanOnStartupRef.current || library.length === 0) await scan();
          const [connectedEpic, legendaryAvailable] = await Promise.all([
            getEpicAccountId(),
            isEpicAccountConfigured(),
          ]);
          if (connectedEpic && legendaryAvailable) {
            epicImportInProgress.current = true;
            try {
              await syncEpic();
            } finally {
              epicImportInProgress.current = false;
            }
            await refresh();
          }
        } catch (error) {
          if (isInvalidEpicRefreshTokenError(error)) {
            console.warn("Epic automatic sync was skipped because its saved refresh token is no longer valid.", error);
          } else {
            setErrorMessage(error instanceof Error ? error.message : String(error));
          }
        }
      })();
    }
    void listen("library-updated", () => {
      if (!epicImportInProgress.current) void refresh();
      setToastMessage((current) => current === "Importing Steam..." || current === "Importing Epic..." ? "" : current);
    }).then((stop) => {
      unlisten = stop;
      if (!mounted) stop();
    }).catch((error: unknown) => {
      if (mounted) setErrorMessage(`Library updates could not be observed: ${String(error)}`);
    });
    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [refresh, scan]);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen("steam-account-connected", () => {
      void refresh().catch((error: unknown) => {
        if (active) {
          setErrorMessage(`Steam account status could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
        }
      });
    }).then((stop) => {
      if (active) {
        unlisten = stop;
      } else {
        stop();
      }
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Steam account updates could not be observed: ${String(error)}`);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [refresh]);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    void getAutoStart().then((enabled) => {
      if (!active) return;
      setAutoStart(enabled);
      try {
        localStorage.setItem("aog-auto-start", String(enabled));
      } catch (error) {
        setErrorMessage(`Could not save the auto-start setting: ${String(error)}`);
      }
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Auto-start setting could not be read: ${String(error)}`);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    void listen<{ key: string; value: string }>("aog-settings-changed", ({ payload }) => {
      switch (payload.key) {
        case "aog-density": {
          const value = Number(payload.value);
          if (value >= 150 && value <= 220) setDensity(value);
          break;
        }
        case "aog-scan-startup":
          setScanOnStartup(payload.value === "true");
          break;
        case "aog-auto-start":
          setAutoStart(payload.value === "true");
          break;
        case "aog-starting-page":
          if (isStartingPage(payload.value)) setStartingPage(payload.value);
          break;
        case "aog-artwork":
          setArtworkEnabled(payload.value === "true");
          break;
        case "aog-close-epic-on-game-close":
          setCloseEpicOnGameClose(payload.value === "true");
          break;
        case "aog-close-steam-on-game-close":
          setCloseSteamOnGameClose(payload.value === "true");
          break;
        case "aog-show-steam-subscriptions":
          setShowSteamSubscriptions(payload.value === "true");
          break;
        case "aog-show-friends-sidebar":
          setShowFriendsSidebar(payload.value === "true");
          if (payload.value !== "true") setSteamFriendsOpen(false);
          break;
        case "aog-scroll-speed": {
          const value = Number(payload.value);
          if (Number.isFinite(value) && value >= 0.5 && value <= 3) setScrollSpeed(value);
          break;
        }
        case "aog-ui-zoom": {
          const value = Number(payload.value);
          if (Number.isFinite(value) && value >= 80 && value <= 120) setUiZoom(value);
          break;
        }
        case "aog-game-launch-behavior":
          if (payload.value === "none" || payload.value === "minimize" || payload.value === "tray") {
            setGameLaunchBehavior(payload.value);
          }
          break;
        case "aog-window-minimize-behavior":
          setWindowMinimizeBehavior(payload.value === "tray" ? "tray" : "taskbar");
          break;
        case "aog-window-close-behavior":
          setWindowCloseBehavior(payload.value === "tray" ? "tray" : "exit");
          break;
        case "aog-bookmarks-imported":
          void refresh().catch((error: unknown) => {
            setErrorMessage(`Imported bookmarks could not be refreshed: ${String(error)}`);
          });
          break;
        case "aog-hidden-games":
          setHiddenGameIds(storedStringArray("aog-hidden-games"));
          break;
      }
    }).then((stop) => {
      unlisten = stop;
    }).catch((error: unknown) => {
      setErrorMessage(`Settings changes could not be observed: ${String(error)}`);
    });
    return () => unlisten?.();
  }, []);

  useEffect(() => applyScrollSpeed(scrollSpeed), [scrollSpeed]);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    let mounted = true;
    void listen<{ gameId: string; isHidden: boolean }>("aog-game-edit-saved", ({ payload }) => {
      void refresh().then(() => {
        const hiddenIds = storedStringArray("aog-hidden-games");
        setHiddenGameIds(hiddenIds);
        if (payload.isHidden && hiddenIds.includes(payload.gameId)) {
          setSelectedGame((current) => current?.id === payload.gameId ? null : current);
        }
      }).catch((error: unknown) => {
        setErrorMessage(`The edited game could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }).then((stop) => {
      unlisten = stop;
      if (!mounted) stop();
    }).catch((error: unknown) => {
      if (mounted) setErrorMessage(`Game edits could not be observed: ${String(error)}`);
    });
    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [refresh]);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    let active = true;
    void listen<string>("steam-auth-status", ({ payload }) => {
      const message = payload.toLocaleLowerCase();
      if (message.includes("warning")) {
        setErrorMessage(payload);
      } else if (message.includes("import")) {
        setToastMessage("Importing Steam...");
      }
    }).then((stop) => {
      if (active) {
        unlisten = stop;
      } else {
        stop();
      }
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Steam import status could not be observed: ${String(error)}`);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    let active = true;
    void listen<string>("epic-auth-status", ({ payload }) => {
      const message = payload.toLocaleLowerCase();
      if (message.includes("warning")) {
        setErrorMessage(payload);
      } else if (message.includes("import")) {
        setToastMessage("Importing Epic...");
      }
    }).then((stop) => {
      if (active) {
        unlisten = stop;
      } else {
        stop();
      }
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Epic import status could not be observed: ${String(error)}`);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    let active = true;
    void listen<string>("aog-launcher-error", ({ payload }) => {
      setErrorMessage(payload);
    }).then((stop) => {
      if (active) {
        unlisten = stop;
      } else {
        stop();
      }
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Launcher errors could not be observed: ${String(error)}`);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    let active = true;
    void listen<string>("aog-game-launch-finished", ({ payload: gameId }) => {
      if (launchingSteamGameId.current !== gameId) return;
      launchingSteamGameId.current = null;
      setToastMessage((current) => current === steamLaunchBannerMessage ? "" : current);
    }).then((stop) => {
      if (active) {
        unlisten = stop;
      } else {
        stop();
      }
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Steam launch status could not be observed: ${String(error)}`);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!toastMessage || toastMessage === steamLaunchBannerMessage || /^(Importing (Steam|Epic)|Syncing integrations|Checking for AOG updates)/.test(toastMessage)) return;
    const timer = window.setTimeout(() => setToastMessage(""), 3600);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    const handleShortcut = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchInput.current?.focus();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!toolbarMenuRef.current?.contains(event.target)) {
        setFilterOpen(false);
        setAddOpen(false);
      }
      if (!optionsMenuRef.current?.contains(event.target)) setOptionsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, []);

  useEffect(() => {
    if (!isDesktop || (!selectedGameId && runningIds.length === 0)) return;
    let active = true;
    const updateRunning = async () => {
      try {
        const gameIds = [...new Set([...runningIds, ...(selectedGameId ? [selectedGameId] : [])])];
        const statuses = await Promise.all(
          gameIds.map(async (id) => ({ id, running: await isGameRunning(id) })),
        );
        if (!active) return;

        const now = Date.now();
        const nextRunningIds = new Set(runningIds);
        for (const { id, running } of statuses) {
          const startedAt = pendingGameStarts.current.get(id);
          if (running) {
            nextRunningIds.add(id);
            pendingGameStarts.current.delete(id);
            if (launchingSteamGameId.current === id) {
              launchingSteamGameId.current = null;
              setToastMessage((current) => current === steamLaunchBannerMessage ? "" : current);
            }
          } else if (
            startedAt !== undefined &&
            now - startedAt < GAME_START_DETECTION_TIMEOUT_MS
          ) {
            nextRunningIds.add(id);
          } else {
            nextRunningIds.delete(id);
            pendingGameStarts.current.delete(id);
            if (launchingSteamGameId.current === id) {
              launchingSteamGameId.current = null;
              setToastMessage((current) => current === steamLaunchBannerMessage ? "" : current);
            }
          }
        }

        const nextIds = [...nextRunningIds];
        if (nextIds.length !== runningIds.length || nextIds.some((id, index) => id !== runningIds[index])) {
          setRunningIds(nextIds);
        }
      } catch (error) {
        if (active) setErrorMessage(error instanceof Error ? error.message : String(error));
      }
    };
    void updateRunning();
    const timer = window.setInterval(() => { void updateRunning(); }, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isDesktop, selectedGameId, runningIds]);

  useEffect(() => {
    if (!isDesktop) return;

    let active = true;
    let stopListening: (() => void) | null = null;
    steamProgressListener.current = listen<SteamGameDetailsProgress>(
      "steam-game-details-progress",
      ({ payload }) => {
        const cacheKey = `${payload.steamId}:${payload.appId}`;
        cacheSteamGameDetails(cacheKey, payload.details, false);
        setSteamGameProgress((cached) => ({ ...cached, [cacheKey]: payload.details }));
      },
    ).then((unlisten) => {
      if (active) {
        stopListening = unlisten;
      } else {
        unlisten();
      }
    }).catch((error: unknown) => {
      console.error("Could not subscribe to Steam game detail progress.", error);
    });

    return () => {
      active = false;
      stopListening?.();
    };
  }, []);

  useEffect(() => {
    if (!isDesktop || !selectedGameId || selectedGamePlatform !== "Steam" || !steamAccountId) {
      setLoadingSteamGameId(null);
      setSteamGameDetailsError(null);
      return;
    }

    const cacheKey = `${steamAccountId}:${selectedGameAppId ?? selectedGameId}`;
    const cachedDetails = steamGameDetails[cacheKey];
    const cachedEntry = steamGameDetailsCache.current?.[cacheKey];
    const hasFreshCompleteCache = Boolean(
      cachedDetails &&
      cachedEntry?.complete &&
      Date.now() - cachedEntry.cachedAt < steamGameDetailsCacheTtlMs,
    );
    if (hasFreshCompleteCache) {
      setLoadingSteamGameId(null);
      setSteamGameDetailsError(null);
      setSteamGameProgress((cached) => {
        if (!(cacheKey in cached)) return cached;
        const next = { ...cached };
        delete next[cacheKey];
        return next;
      });
      return;
    }

    const hasCompleteCachedDetails = Boolean(cachedDetails && cachedEntry?.complete);
    let active = true;
    let request: Promise<SteamGameDetails> | null = null;
    if (!hasCompleteCachedDetails) setLoadingSteamGameId(selectedGameId);
    setSteamGameDetailsError(null);
    const loadDetails = async () => {
      try {
        await steamProgressListener.current;
        if (!active) return;

        request = steamGameDetailRequests.current.get(cacheKey) ?? getSteamGameDetails(selectedGameId);
        steamGameDetailRequests.current.set(cacheKey, request);
        const details = await request;
        cacheSteamGameDetails(cacheKey, details, true);
        setSteamGameDetails((cached) => ({ ...cached, [cacheKey]: details }));
        setSteamGameProgress((cached) => {
          if (!(cacheKey in cached)) return cached;
          const next = { ...cached };
          delete next[cacheKey];
          return next;
        });
      } catch (error: unknown) {
        if (active) {
          const message = error instanceof Error ? error.message : String(error);
          setSteamGameDetailsError({
            gameId: selectedGameId,
            message,
          });
          setErrorMessage(message);
          setSteamGameProgress((cached) => {
            if (!(cacheKey in cached)) return cached;
            const next = { ...cached };
            delete next[cacheKey];
            return next;
          });
        }
      } finally {
        if (request && steamGameDetailRequests.current.get(cacheKey) === request) {
          steamGameDetailRequests.current.delete(cacheKey);
        }
        if (active && !hasCompleteCachedDetails) setLoadingSteamGameId(null);
      }
    };
    void loadDetails();

    return () => {
      active = false;
    };
  }, [selectedGameId, selectedGamePlatform, selectedGameAppId, steamAccountId, steamGameDetails]);

  const gameMetrics = useMemo<Record<string, GameSortMetrics>>(() => Object.fromEntries(
    games.map((game) => {
      if (!steamAccountId || game.platform !== "Steam") return [game.id, emptyGameMetrics];
      const cacheKey = `${steamAccountId}:${game.appId ?? game.id}`;
      const details = steamGameDetails[cacheKey] ?? steamGameProgress[cacheKey];
      const achievements = details?.achievements ?? [];
      const achievementPercent = achievements.length
        ? (achievements.filter((achievement) => achievement.unlocked).length / achievements.length) * 100
        : null;
      return [game.id, {
        achievementPercent,
        criticScore: details?.storeInfo?.criticScore ?? null,
        playtimeMinutes: details?.playtimeMinutes ?? null,
      }];
    }),
  ), [games, steamAccountId, steamGameDetails, steamGameProgress]);

  const visibleGames = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const hiddenIds = new Set(hiddenGameIds);
    const metricsFor = (game: Game) => gameMetrics[game.id];
    const result = games.filter((game) => {
      if (activeView === "Recently Played" && !game.lastPlayed) return false;
      if (activeView === "Favorites" && !game.isFavorite) return false;
      if (activeView === "Installed Games" && !game.installPath) return false;
      if (!showSteamSubscriptions && game.isSubscription) return false;
      if (showInstalledOnly && !showNotInstalledOnly && !game.installPath) return false;
      if (showNotInstalledOnly && !showInstalledOnly && game.installPath) return false;
      if (hiddenIds.has(game.id) !== showHiddenOnly) return false;
      if (platformFilters.length && !platformFilters.some((platform) =>
        platform === "Other"
          ? game.platform !== "Steam" && game.platform !== "Epic Games"
          : game.platform === platform,
      )) return false;
      if (genreFilters.length && !genreFilters.some((genre) => game.genres.includes(genre))) return false;
      if (operatingSystemFilters.length &&
          !operatingSystemFilters.some((system) => game.operatingSystems.includes(system))) return false;
      if (showNoTagsOnly && game.tags.length > 0) return false;
      return !query || `${game.title} ${game.platform}`.toLocaleLowerCase().includes(query);
    });
    result.sort((left, right) => {
      const leftTitle = left.sortingTitle?.trim() || left.title;
      const rightTitle = right.sortingTitle?.trim() || right.title;
      const leftMetrics = metricsFor(left);
      const rightMetrics = metricsFor(right);
      let comparison = 0;
      switch (sortOrder) {
        case "achievements":
          comparison = compareSortValues(leftMetrics.achievementPercent, rightMetrics.achievementPercent, "desc");
          break;
        case "criticsRating":
          comparison = compareSortValues(leftMetrics.criticScore, rightMetrics.criticScore, "desc");
          break;
        case "dateAdded":
          comparison = compareSortValues(left.addedAt, right.addedAt, "desc");
          break;
        case "gameTime":
          comparison = compareSortValues(
            left.playtimeMinutes ?? leftMetrics.playtimeMinutes,
            right.playtimeMinutes ?? rightMetrics.playtimeMinutes,
            "desc",
          );
          break;
        case "genre":
          comparison = compareSortValues(left.genres[0] ?? null, right.genres[0] ?? null);
          break;
        case "lastPlayed":
          comparison = compareSortValues(left.lastPlayed, right.lastPlayed, "desc");
          break;
        case "platform":
          comparison = compareSortValues(left.platform, right.platform);
          break;
        case "rating":
          comparison = compareSortValues(left.rating ?? null, right.rating ?? null, "desc");
          break;
        case "releaseDate":
          comparison = compareSortValues(left.releaseDate ?? null, right.releaseDate ?? null, "desc");
          break;
        case "tags":
          comparison = compareSortValues(left.tags[0] ?? null, right.tags[0] ?? null);
          break;
        case "title":
        case "sizeOnDisk":
          break;
      }
      return comparison || leftTitle.localeCompare(rightTitle);
    });
    return result;
  }, [activeView, gameMetrics, games, genreFilters, hiddenGameIds, operatingSystemFilters, platformFilters, search, showHiddenOnly, showInstalledOnly, showNoTagsOnly, showNotInstalledOnly, showSteamSubscriptions, sortOrder]);
  const hasBookmarks = games.some((game) => game.isFavorite);

  const libraryBackdropArtwork = useMemo(() => {
    if (!artworkEnabled) return [];
    const seen = new Set<string>();
    const failedSources = new Set(failedLibraryArtworkSources);
    return visibleGames.flatMap((game) => {
      const source = libraryArtworkSource(game);
      if (!source || seen.has(source) || failedSources.has(source)) return [];
      seen.add(source);
      return [{ game, source }];
    }).slice(0, 4);
  }, [artworkEnabled, failedLibraryArtworkSources, visibleGames]);

  const pageTitle = activeView === "All Games" ? "Owned games" : activeView;
  const availableGenres = [...new Set(games.flatMap((game) => game.genres))]
    .sort((left, right) => left.localeCompare(right));
  const activeFilterCount =
    Number(showInstalledOnly) +
    Number(showNotInstalledOnly) +
    Number(showHiddenOnly) +
    Number(showNoTagsOnly) +
    platformFilters.length +
    genreFilters.length +
    operatingSystemFilters.length;
  const installedOnlyActive =
    activeView === "Installed Games" || (showInstalledOnly && !showNotInstalledOnly);
  const navigateToView = (view: LibraryView, updatePlatformFilter = true) => {
    if (view !== activeView) {
      const nextHistory = [...viewHistory.slice(0, viewHistoryIndex + 1), view];
      setViewHistory(nextHistory);
      setViewHistoryIndex(nextHistory.length - 1);
    }
    setActiveView(view);
    try {
      localStorage.setItem("aog-last-view", view);
    } catch (error) {
      setErrorMessage(`Could not save the previous library view: ${String(error)}`);
    }
    if (updatePlatformFilter) setPlatformFilters(isStorePlatform(view) ? [view] : []);
    setSelectedGame(null);
  };
  const clearFilters = () => {
    setShowInstalledOnly(false);
    setShowNotInstalledOnly(false);
    setPlatformFilters([]);
    setGenreFilters([]);
    setOperatingSystemFilters([]);
    setShowNoTagsOnly(false);
    setShowHiddenOnly(false);
    if (isStorePlatform(activeView)) navigateToView("All Games", false);
  };
  const navigateToOwnedGames = () => {
    setOperatingSystemFilters([]);
    navigateToView("All Games");
  };
  const toggleInstalledGames = () => {
    if (installedOnlyActive) {
      setShowInstalledOnly(false);
      setShowNotInstalledOnly(false);
      if (activeView === "Installed Games") navigateToOwnedGames();
      return;
    }
    setShowInstalledOnly(true);
    setShowNotInstalledOnly(false);
  };
  const navigateHistory = (index: number) => {
    const view = viewHistory[index];
    if (!view) return;
    setViewHistoryIndex(index);
    setActiveView(view);
    try {
      localStorage.setItem("aog-last-view", view);
    } catch (error) {
      setErrorMessage(`Could not save the previous library view: ${String(error)}`);
    }
    setPlatformFilters(isStorePlatform(view) ? [view] : []);
    setSelectedGame(null);
  };
  const togglePlatformFilter = (platform: string) => {
    const next = platformFilters.includes(platform)
      ? platformFilters.filter((value) => value !== platform)
      : [...platformFilters, platform];
    setPlatformFilters(next);
    if (platformFilters.includes(platform) && next.length === 0 && isStorePlatform(activeView)) {
      navigateToView("All Games", false);
    } else if (next.length === 1 && activeView === "All Games") {
      if (isStorePlatform(next[0])) navigateToView(next[0], false);
    } else if (next.length > 1 && isStorePlatform(activeView)) {
      navigateToView("All Games", false);
    }
  };
  const saveGameEdits = async (metadata: GameMetadata, hidden: boolean) => {
    const game = games.find((item) => item.id === metadata.id);
    if (!game) throw new Error("This game is no longer in your library.");
    if (isDesktop) await saveGameMetadata(metadata);

    const updated: Game = { ...game, ...metadata, metadataEdited: true };
    setGames((items) => items.map((item) => item.id === updated.id ? updated : item));
    setSelectedGame(updated);

    if (hidden !== hiddenGameIds.includes(game.id)) {
      const next = hidden
        ? [...new Set([...hiddenGameIds, game.id])]
        : hiddenGameIds.filter((id) => id !== game.id);
      try {
        localStorage.setItem("aog-hidden-games", JSON.stringify(next));
      } catch (error) {
        throw new Error(`Could not save hidden games: ${error instanceof Error ? error.message : String(error)}`);
      }
      setHiddenGameIds(next);
      if (hidden) setSelectedGame(null);
      else setShowHiddenOnly(false);
    }
  };
  const setGameHidden = (game: Game, hidden: boolean) => {
    const currentlyHidden = hiddenGameIds.includes(game.id);
    if (currentlyHidden === hidden) return;

    const next = hidden
      ? [...new Set([...hiddenGameIds, game.id])]
      : hiddenGameIds.filter((id) => id !== game.id);
    try {
      localStorage.setItem("aog-hidden-games", JSON.stringify(next));
    } catch (error) {
      setErrorMessage(`Could not save hidden games: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    setHiddenGameIds(next);
    if (hidden) setSelectedGame((current) => current?.id === game.id ? null : current);
    else setShowHiddenOnly(false);
  };
  const openGameStorePage = async (game: Game) => {
    if (game.platform !== "Steam" || !game.appId || !/^\d+$/.test(game.appId.trim())) return;
    try {
      if (isDesktop) {
        await openSteamStorePage(game.appId);
      } else {
        const storeWindow = window.open(`https://store.steampowered.com/app/${encodeURIComponent(game.appId.trim())}/`, "_blank");
        if (!storeWindow) {
          setErrorMessage("The Steam store page could not be opened. Allow pop-ups and try again.");
        } else {
          storeWindow.opener = null;
        }
      }
    } catch (error) {
      setErrorMessage(`Could not open the Steam store page: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const uninstallGame = async (game: Game) => {
    if (!isDesktop) {
      setErrorMessage("Uninstalling games is available in the AOG desktop app.");
      return;
    }
    if (!game.installPath || !["Steam", "Epic Games"].includes(game.platform)) return;

    const confirmed = window.confirm(
      `Uninstall ${game.title} using ${game.platform}? The launcher will handle removing the game. AOG will not delete files directly.`,
    );
    if (!confirmed) return;

    try {
      await uninstallInstalledGame(game.id);
      setToastMessage(`${game.platform} opened its uninstall flow. Scan your library after the uninstall finishes.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const rateGame = async (game: Game, rating: number | null) => {
    const metadata: GameMetadata = {
      id: game.id,
      title: game.title,
      sortingTitle: game.sortingTitle ?? null,
      genres: game.genres,
      developers: game.developers ?? [],
      publishers: game.publishers ?? [],
      releaseDate: game.releaseDate ?? null,
      rating,
      tags: game.tags,
      coverImage: game.coverImage ?? null,
      backgroundImage: game.backgroundImage ?? null,
      iconImage: game.iconImage ?? null,
    };
    try {
      if (isDesktop) await saveGameMetadata(metadata);
      const updated: Game = { ...game, ...metadata, metadataEdited: true };
      setGames((items) => items.map((item) => item.id === game.id ? updated : item));
      setSelectedGame((current) => current?.id === game.id ? updated : current);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const toggleGameFavorite = async (game: Game): Promise<boolean> => {
    const favorite = !game.isFavorite;
    try {
      if (isDesktop) await toggleFavorite(game.id, favorite);
      setGames((items) => items.map((item) => item.id === game.id ? { ...item, isFavorite: favorite } : item));
      setSelectedGame((current) => current?.id === game.id ? { ...current, isFavorite: favorite } : current);
      return true;
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
      return false;
    }
  };
  const importBookmarks = async (bookmarkIds: string[]): Promise<number> => {
    const wanted = new Set(bookmarkIds);
    const matchingGames = games.filter((game) => wanted.has(game.id));
    try {
      for (const game of games) {
        const favorite = wanted.has(game.id);
        if (game.isFavorite !== favorite && isDesktop) {
          await toggleFavorite(game.id, favorite);
        }
      }
    } catch (error) {
      await refresh().catch((refreshError: unknown) => {
        setErrorMessage(`The library could not be refreshed after a bookmark import error: ${String(refreshError)}`);
      });
      throw error;
    }

    setGames((current) => current.map((game) => ({ ...game, isFavorite: wanted.has(game.id) })));
    setSelectedGame((current) => current ? { ...current, isFavorite: wanted.has(current.id) } : current);
    return matchingGames.length;
  };
  const playGame = async (game: Game) => {
    const showSteamLaunchBanner = game.platform === "Steam" && Boolean(game.installPath);
    let launchAccepted = false;
    if (showSteamLaunchBanner) {
      launchingSteamGameId.current = game.id;
      setToastMessage(steamLaunchBannerMessage);
    }
    try {
      if (!isDesktop) {
        setErrorMessage("Launching games is available in the AOG desktop app.");
        if (launchingSteamGameId.current === game.id) {
          launchingSteamGameId.current = null;
          setToastMessage((current) => current === steamLaunchBannerMessage ? "" : current);
        }
        return;
      }
      const closeClientOnExit = game.platform === "Steam"
        ? closeSteamOnGameClose
        : game.platform === "Epic Games"
          ? closeEpicOnGameClose
          : false;
      if (game.installPath) {
        pendingGameStarts.current.set(game.id, Date.now());
        setRunningIds((current) => current.includes(game.id) ? current : [...current, game.id]);
      }
      await launchGame(game.id, closeClientOnExit);
      launchAccepted = true;
      if (gameLaunchBehavior === "minimize") {
        await getCurrentWindow().minimize();
      } else if (gameLaunchBehavior === "tray") {
        await getCurrentWindow().hide();
      }
      await refresh();
    } catch (error) {
      if (!launchAccepted) {
        pendingGameStarts.current.delete(game.id);
        setRunningIds((current) => current.filter((id) => id !== game.id));
      }
      if (launchingSteamGameId.current === game.id) {
        launchingSteamGameId.current = null;
        setToastMessage((current) => current === steamLaunchBannerMessage ? "" : current);
      }
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const openFolder = async (game: Game) => {
    try {
      await openGameFolder(game.id);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const copyInstallPath = async (game: Game) => {
    if (!game.installPath) return;
    try {
      await navigator.clipboard.writeText(game.installPath);
    } catch (error) {
      setErrorMessage(`Could not copy the installation path: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const connectSteamAccount = async () => {
    try {
      const count = await connectSteam();
      await refresh();
      setSteamGameDetails({});
      setToastMessage((current) => current === "Importing Steam..." ? "" : current);
      return count;
    } catch (error) {
      setToastMessage("");
      await refresh().catch((refreshError: unknown) => {
        setErrorMessage(`Steam account status could not be refreshed: ${safeErrorMessage(refreshError)}`);
      });
      throw error;
    }
  };
  const syncSteamAccount = async () => {
    try {
      setToastMessage("Importing Steam...");
      const count = await syncSteam();
      await refresh();
      setSteamGameDetails({});
      setToastMessage((current) => current === "Importing Steam..." ? "" : current);
      return count;
    } catch (error) {
      setToastMessage("");
      throw error;
    }
  };
  const disconnectSteamAccount = async () => {
    await disconnectSteam();
    setSteamGameDetails({});
    await refresh();
  };
  const connectEpicAccount = async () => {
    epicImportInProgress.current = true;
    try {
      const count = await connectEpic();
      await refresh();
      setToastMessage("");
      return count;
    } catch (error) {
      try {
        await refresh();
      } catch (refreshError) {
        setErrorMessage(`Epic account status could not be refreshed: ${refreshError instanceof Error ? refreshError.message : String(refreshError)}`);
      }
      setToastMessage("");
      throw error;
    } finally {
      epicImportInProgress.current = false;
    }
  };
  const syncEpicAccount = async () => {
    epicImportInProgress.current = true;
    try {
      setToastMessage("Importing Epic...");
      const count = await syncEpic();
      await refresh();
      setToastMessage("");
      return count;
    } catch (error) {
      setToastMessage("");
      await refresh().catch((refreshError: unknown) => {
        setErrorMessage(`The Epic library could not be refreshed after synchronization: ${refreshError instanceof Error ? refreshError.message : String(refreshError)}`);
      });
      throw error;
    } finally {
      epicImportInProgress.current = false;
    }
  };
  const disconnectEpicAccount = async () => {
    await disconnectEpic();
    await refresh();
  };
  const syncIntegrations = async () => {
    setToastMessage("Syncing integrations...");
    try {
      await scan();
      if (steamAccountId) await syncSteamAccount();
      if (epicAccountId) await syncEpicAccount();
      setToastMessage("Integrations synced.");
    } catch (error) {
      setToastMessage("");
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const openAogWebsiteExternally = async () => {
    try {
      if (isDesktop) {
        await openAogWebsite();
      } else {
        window.open("https://nexi499.de", "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const openAogFeedbackExternally = async () => {
    try {
      if (isDesktop) {
        await openAogFeedback();
      } else {
        window.open("https://github.com/AOG-Studios/AOG-All-Our-Games/issues/new", "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const checkForUpdates = async () => {
    setChangelogOpen(true);
    if (!isDesktop) {
      setUpdateError("Update checks are available in the AOG desktop app.");
      return;
    }
    setCheckingUpdates(true);
    setUpdateError(null);
    try {
      const info = await checkForAogUpdates();
      setUpdateInfo(info);
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : String(error));
    } finally {
      setCheckingUpdates(false);
    }
  };
  const openChangelog = () => {
    setChangelogOpen(true);
    if (!updateInfo && !checkingUpdates && isDesktop) void checkForUpdates();
  };
  const installAvailableUpdate = async () => {
    if (!updateInfo?.updateAvailable || !updateInfo.installable) return;
    setInstallingUpdate(true);
    setUpdateProgress({ downloaded: 0, total: 0 });
    setUpdateError(null);
    try {
      await installAogUpdate(updateInfo.latestVersion);
    } catch (error) {
      setInstallingUpdate(false);
      setUpdateProgress(null);
      setUpdateError(error instanceof Error ? error.message : String(error));
    }
  };
  const exitApplication = async () => {
    if (!isDesktop) {
      setToastMessage("Exit is available in the AOG desktop app.");
      return;
    }
    try {
      forceExitOnClose.current = true;
      await getCurrentWindow().close();
    } catch (error) {
      forceExitOnClose.current = false;
      setErrorMessage(`AOG could not be closed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const changeDensity = (value: number) => {
    setDensity(value);
    localStorage.setItem("aog-density", String(value));
  };
  const changeGridCardField = (field: keyof GameCardFields, value: boolean) => {
    setGridCardFields((current) => {
      const next = { ...current, [field]: value };
      localStorage.setItem("aog-grid-card-fields", JSON.stringify(next));
      return next;
    });
  };
  const changeListViewField = (field: keyof ListViewFields, value: boolean) => {
    setListViewFields((current) => {
      const next = { ...current, [field]: field === "sizeOnDisk" ? false : value };
      localStorage.setItem("aog-list-view-fields", JSON.stringify(next));
      return next;
    });
  };
  const changeListRowHeight = (value: number) => {
    setListRowHeight(value);
    localStorage.setItem("aog-list-row-height", String(value));
  };
  const changeScanOnStartup = (value: boolean) => {
    setScanOnStartup(value);
    localStorage.setItem("aog-scan-startup", String(value));
  };
  const changeAutoStart = async (value: boolean) => {
    try {
      await setAutoStartInSystem(value);
      setAutoStart(value);
      localStorage.setItem("aog-auto-start", String(value));
    } catch (error) {
      setErrorMessage(`Could not update Windows startup behavior: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const changeStartingPage = (value: StartingPage) => {
    setStartingPage(value);
    try {
      localStorage.setItem("aog-starting-page", value);
    } catch (error) {
      setErrorMessage(`Could not save the starting page: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const changeCloseEpicOnGameClose = (value: boolean) => {
    setCloseEpicOnGameClose(value);
    localStorage.setItem("aog-close-epic-on-game-close", String(value));
  };
  const changeCloseSteamOnGameClose = (value: boolean) => {
    setCloseSteamOnGameClose(value);
    localStorage.setItem("aog-close-steam-on-game-close", String(value));
  };
  const changeShowSteamSubscriptions = (value: boolean) => {
    setShowSteamSubscriptions(value);
    localStorage.setItem("aog-show-steam-subscriptions", String(value));
    if (value && steamAccountId) {
      void syncSteamAccount().catch((error: unknown) => {
        setErrorMessage(`Steam subscriptions could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  };
  const changeShowFriendsSidebar = (value: boolean) => {
    try {
      localStorage.setItem("aog-show-friends-sidebar", String(value));
    } catch (error) {
      setErrorMessage(`Could not save the friends sidebar setting: ${String(error)}`);
      return;
    }
    setShowFriendsSidebar(value);
    if (!value) setSteamFriendsOpen(false);
  };
  const changeScrollSpeed = (value: number) => {
    try {
      localStorage.setItem("aog-scroll-speed", String(value));
    } catch (error) {
      setErrorMessage(`Could not save the scroll speed: ${String(error)}`);
      return;
    }
    setScrollSpeed(value);
  };
  const changeUiZoom = (value: number) => {
    try {
      localStorage.setItem("aog-ui-zoom", String(value));
    } catch (error) {
      setErrorMessage(`Could not save the UI zoom: ${String(error)}`);
      return;
    }
    setUiZoom(value);
  };
  const changeGameLaunchBehavior = (value: GameLaunchBehavior) => {
    try {
      localStorage.setItem("aog-game-launch-behavior", value);
    } catch (error) {
      setErrorMessage(`Could not save the game launch behavior: ${String(error)}`);
      return;
    }
    setGameLaunchBehavior(value);
  };
  const changeWindowMinimizeBehavior = (value: WindowMinimizeBehavior) => {
    try {
      localStorage.setItem("aog-window-minimize-behavior", value);
      setWindowMinimizeBehavior(value);
    } catch (error) {
      setErrorMessage(`Could not save the window minimize behavior: ${String(error)}`);
    }
  };
  const changeWindowCloseBehavior = (value: WindowCloseBehavior) => {
    try {
      localStorage.setItem("aog-window-close-behavior", value);
      setWindowCloseBehavior(value);
    } catch (error) {
      setErrorMessage(`Could not save the window close behavior: ${String(error)}`);
    }
  };
  const importSteamLibraryMetadata = async () => {
    const result = await importSteamMetadata();
    const nextHiddenIds = [...new Set([...hiddenGameIds, ...result.hiddenGameIds])];
    localStorage.setItem("aog-hidden-games", JSON.stringify(nextHiddenIds));
    setHiddenGameIds(nextHiddenIds);
    await refresh();
    return `Imported metadata for ${result.gamesUpdated} games: ${result.tagsImported} tags, ${result.favoritesImported} bookmarks, and ${result.hiddenGameIds.length} hidden games.`;
  };
  const changeLayout = (value: LibraryLayout) => {
    setLayout(value);
    localStorage.setItem("aog-layout", value);
  };
  const renderSearchControl = () => {
    return (
      <div className="library-search-wrap">
        <div className="search-box library-search-box">
          <Search size={14} />
          <input
            type="text"
            ref={searchInput}
            placeholder={translate("search")}
            spellCheck={false}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              if (selectedGame) {
                setSelectedGame(null);
                window.requestAnimationFrame(() => searchInput.current?.focus());
              }
            }}
            aria-label="Search games and platforms"
          />
          {search && (
            <button
              type="button"
              className="library-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setSearch("");
                searchInput.current?.focus();
              }}
            >
              <X size={14} strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>
    );
  };
  const openGameEditWindow = async (
    game: Game,
    isHidden: boolean,
    defaults: GameEditDefaults,
    mediaDefaults: GameMediaDefaults,
    initialRating?: number,
  ) => {
    const label = "game-edit";
    if (gameEditWindowOpenings.current.has(label)) return;
    gameEditWindowOpenings.current.add(label);
    try {
      const current = await WebviewWindow.getByLabel(label);
      if (current) {
        await current.unminimize();
        await current.show();
        await current.setFocus();
        return;
      }
      const options = encodeURIComponent(JSON.stringify({ isHidden, defaults, mediaDefaults, initialRating }));
      const editWindow = new WebviewWindow(label, {
        url: `/?window=game-edit&gameId=${encodeURIComponent(game.id)}&options=${options}`,
        title: `Editing ${game.title}`,
        width: 478,
        height: 620,
        center: true,
        focus: true,
        decorations: false,
        resizable: false,
        transparent: true,
        shadow: false,
        theme: "dark",
      });
      await new Promise<void>((resolve, reject) => {
        void editWindow.once("tauri://created", () => resolve()).catch(reject);
        void editWindow.once("tauri://error", (event) => {
          reject(new Error(String(event.payload)));
        }).catch(reject);
      });
    } catch (error) {
      setErrorMessage(`Game editor window could not be opened: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      gameEditWindowOpenings.current.delete(label);
    }
  };
  const openSettings = async (section: SettingsSection = "general") => {
    setSettingsSection(section);
    setAddOpen(false);
    setOptionsOpen(false);
    if (!isDesktop) {
      setSettingsOpen(true);
      return;
    }
    if (settingsWindowOpening.current) return;
    settingsWindowOpening.current = true;
    try {
      const current = await WebviewWindow.getByLabel("settings");
      if (current) {
        await current.emit("aog-settings-section", section);
        await current.unminimize();
        await current.show();
        await current.setFocus();
        return;
      }
      const settingsWindow = new WebviewWindow("settings", {
        url: `/?window=settings&section=${section}`,
        title: "AOG Settings",
        width: 900,
        height: 680,
        minWidth: 760,
        minHeight: 560,
        center: true,
        focus: true,
        decorations: false,
        theme: "dark",
      });
      await new Promise<void>((resolve, reject) => {
        void settingsWindow.once("tauri://created", () => resolve()).catch(reject);
        void settingsWindow.once("tauri://error", (event) => {
          reject(new Error(String(event.payload)));
        }).catch(reject);
      });
    } catch (error) {
      setErrorMessage(`Settings window could not be opened: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      settingsWindowOpening.current = false;
    }
  };
  const startWindowDrag = (event: MouseEvent<HTMLElement>) => {
    if (!isDesktop || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button, a, input, select, textarea, .search-box, .window-controls, [role='button'], [role='menu'], [role='group']")) return;
    void getCurrentWindow().startDragging().catch((error: unknown) => {
      setErrorMessage(`Could not move the window: ${String(error)}`);
    });
  };
  const zoomFactor = uiZoom / 100;
  return (
    <div
      className={`app-shell app-shell--${theme}`}
      style={{
        "--accent": accentColor,
        zoom: zoomFactor,
        height: `${100 / zoomFactor}vh`,
        minHeight: `min(${640 / zoomFactor}px, ${100 / zoomFactor}vh)`,
      } as CSSProperties & { "--accent": string }}
    >
      {!isDesktop && showFriendsSidebar && (
        <SteamFriendsToggle
          open={steamFriendsOpen}
          onToggle={() => setSteamFriendsOpen((open) => !open)}
          className="window-controls__friends--web"
        />
      )}
      {showFriendsSidebar && (
        <SteamFriendsDrawer
          open={steamFriendsOpen}
          isConnected={Boolean(steamAccountId)}
          onClose={() => setSteamFriendsOpen(false)}
        />
      )}
      <Sidebar
        onWindowDrag={startWindowDrag}
        activeView={activeView}
        selectedGameId={selectedGame?.id ?? null}
        favoriteGames={games.filter((game) => game.isFavorite && !hiddenGameIds.includes(game.id))}
        ownedCount={games.length}
        installedCount={games.filter((game) => game.installPath).length}
        showFriendsSidebar={showFriendsSidebar}
        notifications={errorNotifications}
        onNavigate={navigateToView}
        onOpenGame={setSelectedGame}
        onDeleteBookmark={toggleGameFavorite}
        onError={setErrorMessage}
        onSearch={() => searchInput.current?.focus()}
        onOpenSettings={() => { void openSettings(); }}
        onSyncIntegrations={() => { void syncIntegrations(); }}
        canGoBack={viewHistoryIndex > 0}
        canGoForward={viewHistoryIndex < viewHistory.length - 1}
        onBack={() => navigateHistory(viewHistoryIndex - 1)}
        onForward={() => navigateHistory(viewHistoryIndex + 1)}
        onCheckUpdates={checkForUpdates}
        onOpenChangelog={openChangelog}
        onOpenFeedback={() => { void openAogFeedbackExternally(); }}
        onOpenExternal={() => { void openAogWebsiteExternally(); }}
        onExit={() => { void exitApplication(); }}
        onOverlayOpenChange={setSidebarOverlayOpen}
        onDismissNotification={(id) => setErrorNotifications((current) => current.filter((notification) => notification.id !== id))}
        onDismissAllNotifications={() => setErrorNotifications([])}
      />
      {isDesktop && (
        <WindowControls
          onError={setErrorMessage}
          friendsOpen={steamFriendsOpen}
          onToggleFriends={() => setSteamFriendsOpen((open) => !open)}
          showFriendsSidebar={showFriendsSidebar}
          minimizeBehavior={windowMinimizeBehavior}
        />
      )}
      <div className={`workspace${selectedGame ? " workspace--detail" : ""}${!selectedGame && activeView === "Installed Games" && layout === "list" ? " workspace--installed-list" : ""}`}>
        <DiscoverStores
          active={!selectedGame && activeView === "Discover"}
          suspended={sidebarOverlayOpen || settingsOpen || steamFriendsOpen || changelogOpen || Boolean(toastMessage)}
          onWindowDrag={startWindowDrag}
        />
        {!selectedGame && (
          <div className="library-ambient" aria-hidden="true">
            {libraryBackdropArtwork.map(({ game, source }, index) => (
              <img
                key={`${game.id}-${source}`}
                className={`library-ambient__image library-ambient__image--${index + 1}${libraryBackdropArtwork.length === 1 ? " library-ambient__image--single" : ""}`}
                src={source}
                alt=""
                loading="eager"
                decoding="async"
                onError={() => {
                  console.warn(`Could not load ambient artwork for ${game.title}.`, source);
                  setFailedLibraryArtworkSources((current) =>
                    current.includes(source) ? current : [...current, source],
                  );
                }}
              />
            ))}
            <div className="library-ambient__shade" />
          </div>
        )}
        {!selectedGame && (
          <header className="topbar" onMouseDown={startWindowDrag}>
            <div className="topbar__crumb"><span>LIBRARY</span><i />{pageTitle}</div>
            <div className="topbar__drag" />
          </header>
        )}

        {selectedGame ? (
          <GameDetail
            game={games.find((game) => game.id === selectedGame.id) ?? selectedGame}
            isDesktop={isDesktop}
            onWindowDrag={startWindowDrag}
            isHidden={hiddenGameIds.includes(selectedGame.id)}
            onBack={() => setSelectedGame(null)}
            onForward={() => navigateHistory(viewHistoryIndex + 1)}
            canForward={viewHistoryIndex < viewHistory.length - 1}
            onPlay={playGame}
            onUninstall={uninstallGame}
            onFavorite={toggleGameFavorite}
            onOpenEditor={(game, hidden, defaults, mediaDefaults, initialRating) => {
              void openGameEditWindow(game, hidden, defaults, mediaDefaults, initialRating);
            }}
            onSaveEdits={saveGameEdits}
            isRunning={runningIds.includes(selectedGame.id)}
            artworkEnabled={artworkEnabled}
            onOpenFolder={(game) => void openFolder(game)}
            onCopyPath={(game) => void copyInstallPath(game)}
            steamDetails={steamAccountId
              ? steamGameDetails[`${steamAccountId}:${selectedGame.appId ?? selectedGame.id}`]
                ?? steamGameProgress[`${steamAccountId}:${selectedGame.appId ?? selectedGame.id}`]
                ?? null
              : null}
            steamDetailsLoading={loadingSteamGameId === selectedGame.id}
            steamDetailsError={steamGameDetailsError?.gameId === selectedGame.id ? steamGameDetailsError.message : null}
            steamConnected={Boolean(steamAccountId)}
            steamAccountName={steamAccountName}
            epicAccountName={epicAccountName}
          />
        ) : activeView === "Discover" ? null : (
          <main className="library-view">
            <div className="library-toolbar">
              <nav className="library-section-tabs" aria-label="Library sections">
                <button
                  type="button"
                  className={`library-section-tab${activeView !== "Recently Played" && activeView !== "Favorites" && activeView !== "Installed Games" ? " is-active" : ""}`}
                  aria-current={activeView !== "Recently Played" && activeView !== "Favorites" && activeView !== "Installed Games" ? "page" : undefined}
                  onClick={navigateToOwnedGames}
                >
                  {translate("games")}
                </button>
                <button
                  type="button"
                  className={`library-section-tab${activeView === "Recently Played" ? " is-active" : ""}`}
                  aria-current={activeView === "Recently Played" ? "page" : undefined}
                  onClick={() => navigateToView("Recently Played")}
                >
                  {translate("recentlyPlayed")}
                </button>
                <button
                  type="button"
                  className={`library-section-tab${activeView === "Favorites" ? " is-active" : ""}`}
                  aria-current={activeView === "Favorites" ? "page" : undefined}
                  onClick={() => navigateToView("Favorites")}
                >
                  {translate("bookmarks")}
                </button>
              </nav>
              <div className="library-toolbar__right">
                {renderSearchControl()}
                <span className="library-toolbar__separator" aria-hidden="true" />
                <button
                  type="button"
                  className={`toolbar-icon-button library-installed-toggle${installedOnlyActive ? " is-active" : ""}`}
                  aria-label="Show installed games"
                  aria-pressed={installedOnlyActive}
                  title="Installed games"
                  onClick={toggleInstalledGames}
                >
                  <span className="library-installed-toggle__icon" aria-hidden="true">
                    <Gamepad2 size={18} />
                    <Check size={9} />
                  </span>
                </button>
                <div className="library-view-mode" role="group" aria-label="View mode">
                  <button
                    className={`toolbar-icon-button${layout === "grid" ? " is-active" : ""}`}
                    type="button"
                    aria-label="Grid view"
                    aria-pressed={layout === "grid"}
                    onClick={() => changeLayout("grid")}
                  >
                    <Grid2X2 size={16} />
                  </button>
                  <button
                    className={`toolbar-icon-button${layout === "list" ? " is-active" : ""}`}
                    type="button"
                    aria-label="Details view"
                    aria-pressed={layout === "list"}
                    onClick={() => changeLayout("list")}
                  >
                    <List size={16} />
                  </button>
                </div>
                <div className="toolbar-menu-wrap" ref={toolbarMenuRef}>
                  <div className={`toolbar-filter-control${filterOpen || activeFilterCount ? " toolbar-filter-control--active" : ""}${activeFilterCount ? " toolbar-filter-control--has-clear" : ""}`}>
                    <button
                      className={`toolbar-action${filterOpen || activeFilterCount ? " toolbar-action--active" : ""}`}
                      onClick={() => { setFilterOpen((open) => !open); setAddOpen(false); setOptionsOpen(false); }}
                      aria-expanded={filterOpen}
                      aria-haspopup="menu"
                    >
                      <Filter size={14} />
                      <span>Filter and sort</span>
                      {activeFilterCount > 0 && <span className="toolbar-action__count">{activeFilterCount}</span>}
                    </button>
                    {activeFilterCount > 0 && (
                      <button
                        className="toolbar-icon-button toolbar-filter-clear-active"
                        onClick={clearFilters}
                        aria-label="Clear active filters"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                  {filterOpen && (
                    <div className="toolbar-filter-popover" role="group" aria-label="Filter and sort">
                      <div className="toolbar-filter-popover__header">
                        <strong>Filter and sort</strong>
                        <label className="toolbar-filter-sort">
                          <span>Sort by</span>
                          <select
                            className="toolbar-sort-select"
                            aria-label="Sort games"
                            value={sortOrder}
                            onChange={(event) => {
                              const nextSort = sortOptions.find((option) => option.value === event.currentTarget.value);
                              if (nextSort) setSortOrder(nextSort.value);
                            }}
                          >
                            {sortOptions.map((option) => (
                              <option key={option.value} value={option.value} disabled={option.value === "sizeOnDisk"}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="toolbar-filter-grid">
                        <section className="toolbar-filter-section">
                          <span className="toolbar-popover__heading">STATUS</span>
                          <label className="toolbar-filter">
                            <input type="checkbox" checked disabled />
                            <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                            <span>Owned</span>
                          </label>
                          <label className="toolbar-filter">
                            <input type="checkbox" disabled />
                            <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                            <span>Subscriptions</span>
                          </label>
                          <label className="toolbar-filter">
                            <input type="checkbox" checked={showInstalledOnly} onChange={(event) => setShowInstalledOnly(event.target.checked)} />
                            <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                            <span>Installed</span>
                          </label>
                          <label className="toolbar-filter">
                            <input type="checkbox" checked={showNotInstalledOnly} onChange={(event) => setShowNotInstalledOnly(event.target.checked)} />
                            <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                            <span>Not installed</span>
                          </label>
                          <label className="toolbar-filter">
                            <input type="checkbox" checked={showHiddenOnly} onChange={(event) => setShowHiddenOnly(event.target.checked)} />
                            <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                            <span>Hidden</span>
                          </label>
                        </section>
                        <section className="toolbar-filter-section">
                          <span className="toolbar-popover__heading">GENRE</span>
                          {availableGenres.length ? availableGenres.map((genre) => (
                            <label className="toolbar-filter" key={genre}>
                              <input
                                type="checkbox"
                                checked={genreFilters.includes(genre)}
                                onChange={() => setGenreFilters((current) =>
                                  current.includes(genre)
                                    ? current.filter((value) => value !== genre)
                                    : [...current, genre],
                                )}
                              />
                              <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                              <span>{genre}</span>
                            </label>
                          )) : <span className="toolbar-filter-empty">No genre data available</span>}
                        </section>
                        <section className="toolbar-filter-section">
                          <span className="toolbar-popover__heading">PLATFORM</span>
                          {platformFilterOptions.map((platform) => (
                            <label className="toolbar-filter" key={platform}>
                              <input
                                type="checkbox"
                                checked={platformFilters.includes(platform)}
                                onChange={() => togglePlatformFilter(platform)}
                              />
                              <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                              <span>{platform === "Epic Games" ? "Epic Games Store" : platform}</span>
                            </label>
                          ))}
                        </section>
                        <section className="toolbar-filter-section">
                          <span className="toolbar-popover__heading">OS &amp; CONSOLES</span>
                          {operatingSystemOptions.map((system) => (
                            <label className="toolbar-filter" key={system}>
                              <input
                                type="checkbox"
                                checked={operatingSystemFilters.includes(system)}
                                onChange={() => setOperatingSystemFilters((current) =>
                                  current.includes(system)
                                    ? current.filter((value) => value !== system)
                                    : [...current, system],
                                )}
                              />
                              <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                              <span>{system}</span>
                            </label>
                          ))}
                        </section>
                        <section className="toolbar-filter-section">
                          <span className="toolbar-popover__heading">RATING</span>
                          <label className="toolbar-filter">
                            <input type="checkbox" disabled />
                            <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                            <span>No rating</span>
                          </label>
                        </section>
                        <section className="toolbar-filter-section">
                          <span className="toolbar-popover__heading">TAGS</span>
                          <label className="toolbar-filter">
                            <input type="checkbox" checked={showNoTagsOnly} onChange={(event) => setShowNoTagsOnly(event.target.checked)} />
                            <span className="toolbar-filter__box" aria-hidden="true"><Check size={10} /></span>
                            <span>No tags</span>
                          </label>
                        </section>
                      </div>
                      <footer className="toolbar-filter-footer">
                        <button
                          className="toolbar-filter-clear"
                          disabled={activeFilterCount === 0}
                          onClick={clearFilters}
                        >
                          Clear all
                        </button>
                        <button className="toolbar-filter-apply" onClick={() => setFilterOpen(false)}>Done</button>
                      </footer>
                    </div>
                  )}
                  <button
                    className="toolbar-icon-button"
                    onClick={() => { setAddOpen((open) => !open); setFilterOpen(false); setOptionsOpen(false); }}
                    aria-label="Add games or connect accounts"
                    aria-expanded={addOpen}
                    aria-haspopup="menu"
                  >
                    <Plus size={17} />
                  </button>
                  {addOpen && (
                    <div className="toolbar-popover toolbar-popover--add" role="menu" aria-label="Add games">
                      <button role="menuitem" onClick={() => { setAddOpen(false); void openSettings("integrations"); }}>
                        <Link2 size={15} /><span>Connect gaming accounts</span>
                      </button>
                      <button role="menuitem" disabled={!isDesktop || isScanning} onClick={() => { setAddOpen(false); void scan(); }}>
                        {isScanning ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
                        <span>{isScanning ? "Scanning folders…" : "Scan folders for games"}</span>
                      </button>
                    </div>
                  )}
                </div>
                <div className="toolbar-menu-wrap toolbar-menu-wrap--options" ref={optionsMenuRef}>
                  <button
                    className="toolbar-icon-button library-options-button"
                    onClick={() => { setOptionsOpen((open) => !open); setFilterOpen(false); setAddOpen(false); }}
                    aria-label="View options"
                    aria-expanded={optionsOpen}
                    aria-haspopup="menu"
                  >
                    <SlidersHorizontal size={16} />
                  </button>
                  {optionsOpen && (
                    <div className="toolbar-popover toolbar-popover--options" role="menu" aria-label="View options">
                      <button className="toolbar-options-row" role="menuitem" onClick={() => { changeLayout("grid"); setOptionsOpen(false); }}>
                        <span className="toolbar-options-row__label"><Grid2X2 size={15} />Grid</span>
                        {layout === "grid" && <Check size={14} />}
                      </button>
                      <button className="toolbar-options-row" role="menuitem" onClick={() => { changeLayout("list"); setOptionsOpen(false); }}>
                        <span className="toolbar-options-row__label"><List size={15} />List</span>
                        {layout === "list" && <Check size={14} />}
                      </button>
                      <div className="toolbar-menu-divider" />
                      <div className="toolbar-options-submenu-wrap toolbar-options-submenu-wrap--customize">
                        <button className="toolbar-options-row" role="menuitem" aria-haspopup="menu">
                          <span>Customize {layout} view</span><ChevronRight size={14} />
                        </button>
                        <div
                          className="toolbar-options-submenu toolbar-options-submenu--customize"
                          role="menu"
                          aria-label={`Customize ${layout} view`}
                        >
                          <div className="toolbar-options-submenu__heading">Size</div>
                          <label className="toolbar-options-size">
                            <input
                              aria-label={layout === "grid" ? "Cover size" : "List row size"}
                              type="range"
                              min={layout === "grid" ? 150 : 24}
                              max={layout === "grid" ? 220 : 40}
                              step={layout === "grid" ? 1 : 2}
                              value={layout === "grid" ? density : listRowHeight}
                              onChange={(event) => layout === "grid"
                                ? changeDensity(Number(event.target.value))
                                : changeListRowHeight(Number(event.target.value))}
                            />
                          </label>
                          <div className="toolbar-menu-divider" />
                          {layout === "grid"
                            ? gridCardFieldOptions.map((option) => (
                              <label className="toolbar-options-checkbox" key={option.value}>
                                <input
                                  type="checkbox"
                                  checked={gridCardFields[option.value]}
                                  onChange={(event) => changeGridCardField(option.value, event.target.checked)}
                                />
                                <span className="toolbar-options-checkbox__box" aria-hidden="true"><Check size={10} /></span>
                                <span>{option.label}</span>
                              </label>
                            ))
                            : listFieldOptions.map((option) => (
                              <label
                                className={`toolbar-options-checkbox${option.unavailable ? " is-unavailable" : ""}`}
                                key={option.value}
                              >
                                <input
                                  type="checkbox"
                                  checked={listViewFields[option.value]}
                                  disabled={option.unavailable}
                                  onChange={(event) => changeListViewField(option.value, event.target.checked)}
                                />
                                <span className="toolbar-options-checkbox__box" aria-hidden="true"><Check size={10} /></span>
                                <span>{option.label}</span>
                              </label>
                            ))}
                        </div>
                      </div>
                      <div className="toolbar-options-submenu-wrap toolbar-options-submenu-wrap--group">
                        <button className="toolbar-options-row" role="menuitem" aria-haspopup="menu">
                          <span>Group by</span>
                          <ChevronRight size={14} />
                        </button>
                        <div className="toolbar-options-submenu toolbar-options-submenu--group" role="menu" aria-label="Group by">
                          {groupOptions.map((option) => (
                            <button
                              className="toolbar-options-row toolbar-options-row--choice"
                              role="menuitemradio"
                              aria-checked={groupBy === option.value}
                              key={option.value}
                              onClick={() => { setGroupBy(option.value); setOptionsOpen(false); }}
                            >
                              <span>{option.label}</span>
                              {groupBy === option.value && <Check size={14} />}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {visibleGames.length ? (
              <>
                <GameGrid
                  games={visibleGames}
                  density={density}
                  layout={layout}
                  artworkEnabled={artworkEnabled}
                  cardFields={gridCardFields}
                  listFields={listViewFields}
                  listRowHeight={listRowHeight}
                  hiddenGameIds={hiddenGameIds}
                  groupBy={groupBy}
                  metricsByGame={gameMetrics}
                  runningIds={runningIds}
                  onSelect={setSelectedGame}
                  onLaunch={playGame}
                  onFavorite={toggleGameFavorite}
                  onHide={setGameHidden}
                  onUninstall={uninstallGame}
                  onOpenStorePage={(game) => { void openGameStorePage(game); }}
                  onRate={rateGame}
                  onError={setErrorMessage}
                />
              </>
            ) : (
              <div className="empty-state">
                <div className="empty-state__symbol"><Search size={22} strokeWidth={1.5} /></div>
                <h2>{search
                  ? translate("noGamesMatchSearch")
                  : activeView === "Favorites"
                    ? hasBookmarks ? translate("noBookmarksMatchFilters") : translate("noBookmarksYet")
                    : translate("libraryWaiting")}</h2>
                <p>{search
                  ? translate("tryAnotherTitlePlatform")
                  : activeView === "Favorites"
                    ? hasBookmarks
                      ? "Try adjusting your filters to see your bookmarked games."
                      : games.length
                        ? "Bookmark games from your library to find them here."
                        : isDesktop
                          ? "Scan for games, then bookmark your favorites here."
                          : "Open AOG as a desktop app to scan local games, then bookmark your favorites."
                    : isDesktop
                      ? "AOG looks for games from supported launchers installed on this PC."
                      : "Open AOG as a desktop app to scan local game installations."}</p>
                {isDesktop && !search && (activeView !== "Favorites" || games.length === 0) && <button className="secondary-button" onClick={() => void scan()} disabled={isScanning}>{isScanning ? "Scanning…" : translate("scanForGames")}</button>}
              </div>
            )}
            {scanSummary && !scanSummary.warnings.length && scanSummary.gamesFound === 0 && (
              <div className="scan-footnote">No supported game installations were found. You can scan again after installing a game.</div>
            )}
          </main>
        )}
      </div>
      <AppBottomBar
        games={games}
        artworkEnabled={artworkEnabled}
        artworkSourceForGame={recentArtworkSource}
        onOpenGame={setSelectedGame}
        onOpenChangelog={openChangelog}
        onOpenFeedback={() => { void openAogFeedbackExternally(); }}
        updateAvailable={Boolean(updateInfo?.updateAvailable)}
        updateError={updateError}
      />
      {toastMessage && (
        <div className="aog-toast" role="status" aria-live="polite">
          <span>{toastMessage}</span>
          <button onClick={() => setToastMessage("")} aria-label="Dismiss message"><X size={14} /></button>
        </div>
      )}
      {changelogOpen && (
        <ChangelogDialog
          onClose={() => setChangelogOpen(false)}
          onCheckUpdates={() => { void checkForUpdates(); }}
          onInstallUpdate={() => { void installAvailableUpdate(); }}
          onFeedback={() => { void openAogFeedbackExternally(); }}
          updateInfo={updateInfo}
          notes={localChangelog}
          checking={checkingUpdates}
          installing={installingUpdate}
          progress={updateProgress}
          error={updateError}
          desktop={isDesktop}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          initialSection={settingsSection}
          onError={setErrorMessage}
          scanOnStartup={scanOnStartup}
          autoStart={autoStart}
          startingPage={startingPage}
          steamAccountId={steamAccountId}
          steamAccountName={steamAccountName}
          epicAccountId={epicAccountId}
          epicAccountName={epicAccountName}
          epicLegendaryAvailable={epicLegendaryAvailable}
          closeEpicOnGameClose={closeEpicOnGameClose}
          closeSteamOnGameClose={closeSteamOnGameClose}
          showSteamSubscriptions={showSteamSubscriptions}
          showFriendsSidebar={showFriendsSidebar}
          scrollSpeed={scrollSpeed}
          uiZoom={uiZoom}
          windowMinimizeBehavior={windowMinimizeBehavior}
          windowCloseBehavior={windowCloseBehavior}
          gameLaunchBehavior={gameLaunchBehavior}
          favoriteGameIds={games.filter((game) => game.isFavorite).map((game) => game.id)}
          onScanOnStartupChange={changeScanOnStartup}
          onAutoStartChange={changeAutoStart}
          onStartingPageChange={changeStartingPage}
          onCloseEpicOnGameCloseChange={changeCloseEpicOnGameClose}
          onCloseSteamOnGameCloseChange={changeCloseSteamOnGameClose}
          onShowSteamSubscriptionsChange={changeShowSteamSubscriptions}
          onShowFriendsSidebarChange={changeShowFriendsSidebar}
          onScrollSpeedChange={changeScrollSpeed}
          onUiZoomChange={changeUiZoom}
          onWindowMinimizeBehaviorChange={changeWindowMinimizeBehavior}
          onWindowCloseBehaviorChange={changeWindowCloseBehavior}
          onGameLaunchBehaviorChange={changeGameLaunchBehavior}
          onImportBookmarks={importBookmarks}
          onImportSteamMetadata={importSteamLibraryMetadata}
          onClose={() => setSettingsOpen(false)}
          onSteamConnect={connectSteamAccount}
          onSteamDisconnect={disconnectSteamAccount}
          onEpicConnect={connectEpicAccount}
          onEpicDisconnect={disconnectEpicAccount}
        />
      )}
    </div>
  );
}

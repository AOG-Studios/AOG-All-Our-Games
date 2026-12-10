import { ArrowLeft, ArrowRight, Bookmark, CalendarDays, ChevronRight, Clock3, Download, LoaderCircle, Play, SlidersHorizontal, Trophy } from "../icons";
import type Hls from "hls.js";
import { type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { getEpicGameDetails, getGameArtwork } from "../lib/desktop";
import { useLocalization } from "../lib/localization";
import type { EpicGameDetails, Game, GameMetadata, SteamAchievement, SteamGameDetails } from "../types";
import { GameEditDialog, type GameEditDefaults, type GameMediaDefaults } from "./GameEditDialog";
import { RatingStars } from "./RatingStars";
import { EpicMark } from "./Sidebar";
import { SteamMark } from "./SteamMark";

type DetailTab = "overview" | "progress";

interface GameDetailProps {
  game: Game;
  isDesktop: boolean;
  onWindowDrag: (event: MouseEvent<HTMLElement>) => void;
  onBack: () => void;
  onForward: () => void;
  canForward: boolean;
  onPlay: (game: Game) => void;
  onUninstall: (game: Game) => void | Promise<void>;
  onFavorite: (game: Game) => void;
  onOpenEditor: (game: Game, isHidden: boolean, defaults: GameEditDefaults, mediaDefaults: GameMediaDefaults, initialRating?: number) => void;
  onSaveEdits: (metadata: GameMetadata, isHidden: boolean) => Promise<void>;
  isHidden: boolean;
  isRunning: boolean;
  artworkEnabled: boolean;
  onOpenFolder: (game: Game) => void;
  onCopyPath: (game: Game) => void;
  steamDetails: SteamGameDetails | null;
  steamDetailsLoading: boolean;
  steamDetailsError: string | null;
  steamConnected: boolean;
  steamAccountName: string | null;
  epicAccountName: string | null;
}

function artworkFor(game: Game, epicHeaderImage: string | null): string | null {
  if (game.backgroundImage) return game.backgroundImage;
  if (game.platform === "Steam" && game.appId) {
    return `https://cdn.akamai.steamstatic.com/steam/apps/${encodeURIComponent(game.appId)}/library_hero.jpg`;
  }
  if (game.platform === "Epic Games" && !game.metadataEdited && epicHeaderImage) return epicHeaderImage;
  return game.coverImage ?? null;
}

const steamAchievementIconHosts = [
  "https://shared.fastly.steamstatic.com",
  "https://shared.akamai.steamstatic.com",
  "https://cdn.cloudflare.steamstatic.com",
  "https://steamcdn-a.akamaihd.net",
  "https://cdn.akamai.steamstatic.com",
];
const steamAchievementIconPath = /\/(?:community_assets\/images|steamcommunity\/public\/images)\/apps\//;

function steamAchievementIconSources(path: string, original?: string): string[] {
  const extension = path.match(/\.(?:jpe?g|png|webp)$/i)?.[0] ?? ".jpg";
  const imagePath = path.replace(/\.(?:jpe?g|png|webp)$/i, "");
  const alternateExtension = extension.toLowerCase() === ".png" ? ".jpg" : ".png";
  const sources = [
    original,
    ...steamAchievementIconHosts.map((host) => `${host}${imagePath}${extension}`),
    ...steamAchievementIconHosts.slice(0, 2).map((host) => `${host}${imagePath}${alternateExtension}`),
  ];
  return [...new Set(sources.filter((source): source is string => Boolean(source)))];
}

function achievementIconSources(icon: string | null, game: Game): string[] {
  if (!icon) return [];
  const value = icon.trim();
  if (/^\/\//.test(value) || /^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value.startsWith("//") ? `https:${value}` : value);
      if (steamAchievementIconPath.test(url.pathname)) {
        return steamAchievementIconSources(url.pathname, url.href);
      }
      return [url.href];
    } catch {
      return [value];
    }
  }

  const iconPath = value.startsWith("/") ? value : `/${value}`;
  if (steamAchievementIconPath.test(iconPath)) {
    return steamAchievementIconSources(iconPath);
  }
  if (!game.appId) return [];

  const normalizedIcon = value.replace(/\.(?:jpe?g|png|webp)$/i, "");
  const appId = encodeURIComponent(game.appId);
  const iconName = encodeURIComponent(normalizedIcon);
  const modernPath = `/community_assets/images/apps/${appId}/${iconName}`;
  const legacyPath = `/steamcommunity/public/images/apps/${appId}/${iconName}`;
  return [
    ...steamAchievementIconSources(modernPath),
    ...steamAchievementIconSources(legacyPath),
  ];
}

function achievementDate(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function achievementRarityLabel(percent: number | null): string | null {
  if (percent === null) return null;
  if (percent <= 5) return "legendary";
  if (percent <= 10) return "epic";
  if (percent <= 25) return "rare";
  if (percent <= 50) return "uncommon";
  return "common";
}

function friendlySteamError(message: string | null | undefined): string | null {
  if (!message) return null;
  const normalized = message.toLowerCase();

  if (normalized.includes("achievement definitions") && normalized.includes("nomatch")) {
    return "Steam hasn't published achievement details for this game. It may not support Steam achievements yet. If you expected progress, try launching the game once and check again.";
  }
  if (normalized.includes("this account's achievements") && normalized.includes("nomatch")) {
    return "Steam couldn't find achievement progress for this account. If you haven't played the game yet, launch it once and check again.";
  }
  if (normalized.includes("steam store details are unavailable")) {
    return "Steam doesn't have a public Store overview for this game.";
  }
  if (normalized.includes("steam store details returned http 404")) {
    return "Steam couldn't find a Store page for this game.";
  }
  if (normalized.includes("steam store details returned http")) {
    return "Steam Store information is temporarily unavailable. Try again later.";
  }
  if (normalized.includes("did not provide your friends list")) {
    return "Steam couldn't load your friends list. Check your connection and try again.";
  }
  if (normalized.includes("timed out") || normalized.includes("network") || normalized.includes("connection")) {
    return "Steam didn't respond in time. Check your internet connection and try again.";
  }
  if (normalized.includes("steam could not complete the request")) {
    return "Steam couldn't load this game's details right now. Check your connection and try again.";
  }

  return message;
}

function isYouTubeEmbed(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:"
      && parsed.hostname === "www.youtube-nocookie.com"
      && /^\/embed\/[A-Za-z0-9_-]+$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function relativeDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(`${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return null;

  const elapsedSeconds = Math.max(0, (Date.now() - date.getTime()) / 1000);
  return formatRelativeSeconds(elapsedSeconds);
}

function relativeTimestamp(timestamp: number): string {
  const elapsedSeconds = Math.max(0, (Date.now() - timestamp * 1000) / 1000);
  return formatRelativeSeconds(elapsedSeconds);
}

function formatPlaytime(minutes: number | null): string {
  if (minutes === null) return "—";
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function formatRelativeSeconds(elapsedSeconds: number): string {
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 60 * 60 * 24 * 365],
    ["month", 60 * 60 * 24 * 30],
    ["week", 60 * 60 * 24 * 7],
    ["day", 60 * 60 * 24],
    ["hour", 60 * 60],
    ["minute", 60],
  ];
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const match = units.find(([, seconds]) => elapsedSeconds >= seconds);
  return match ? formatter.format(-Math.floor(elapsedSeconds / match[1]), match[0]) : "Just now";
}

function achievementImage(achievement: SteamAchievement, game: Game): string[] {
  const icons = achievement.unlocked
    ? [achievement.icon, achievement.iconGray]
    : [achievement.iconGray, achievement.icon];
  return [...new Set(icons.flatMap((icon) => achievementIconSources(icon, game)))];
}

function AchievementImage({
  sources,
  size,
  name,
  description,
  rarity,
  playerPercentUnlocked,
}: {
  sources: string[];
  size: number;
  name: string;
  description: string;
  rarity: string | null;
  playerPercentUnlocked: number | null;
}) {
  const [sourceIndex, setSourceIndex] = useState(0);
  const sourceKey = sources.join("|");
  const rarityDetails = rarity
    ? `${rarity}${playerPercentUnlocked !== null ? ` · ${playerPercentUnlocked.toFixed(1)}%` : ""}`
    : playerPercentUnlocked !== null ? `${playerPercentUnlocked.toFixed(1)}%` : null;

  useEffect(() => {
    setSourceIndex(0);
  }, [sourceKey]);

  const source = sources[sourceIndex];
  if (source) {
    return (
      <>
        <img src={source} alt="" onError={() => setSourceIndex((index) => index + 1)} />
        <span className="achievement-tooltip" role="tooltip">
          <strong>{name}</strong>
          <span>{description}</span>
          {rarityDetails && <span className="achievement-tooltip__rarity">{rarityDetails}</span>}
        </span>
      </>
    );
  }
  return (
    <>
      <Trophy size={size} />
      <span className="achievement-tooltip" role="tooltip">
        <strong>{name}</strong>
        <span>{description}</span>
        {rarityDetails && <span className="achievement-tooltip__rarity">{rarityDetails}</span>}
      </span>
    </>
  );
}

export function GameDetail({
  game,
  isDesktop,
  onWindowDrag,
  onBack,
  onForward,
  canForward,
  onPlay,
  onUninstall,
  onFavorite,
  onOpenEditor,
  onSaveEdits,
  isHidden,
  isRunning,
  artworkEnabled,
  onOpenFolder,
  onCopyPath,
  steamDetails,
  steamDetailsLoading,
  steamDetailsError,
  steamConnected,
  steamAccountName,
  epicAccountName,
}: GameDetailProps) {
  const { translate } = useLocalization();
  const [menuOpen, setMenuOpen] = useState(false);
  const [installationMenuOpen, setInstallationMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editRatingOverride, setEditRatingOverride] = useState<number | undefined>();
  const [activeTab, setActiveTab] = useState<DetailTab>("overview");
  const [visibleActivityCount, setVisibleActivityCount] = useState(5);
  const [activeScreenshot, setActiveScreenshot] = useState(0);
  const [activeVideoIndex, setActiveVideoIndex] = useState<number | null>(null);
  const [videoSourceIndex, setVideoSourceIndex] = useState(0);
  const [requestedFullScreenshot, setRequestedFullScreenshot] = useState<string | null>(null);
  const [loadedFullScreenshot, setLoadedFullScreenshot] = useState<string | null>(null);
  const [readyStoreVideo, setReadyStoreVideo] = useState<string | null>(null);
  const [failedStoreImage, setFailedStoreImage] = useState<string | null>(null);
  const [failedStoreVideo, setFailedStoreVideo] = useState<string | null>(null);
  const [epicGameDetailsState, setEpicGameDetailsState] = useState<{
    gameId: string;
    details: EpicGameDetails;
  } | null>(null);
  const [loadingEpicGameId, setLoadingEpicGameId] = useState<string | null>(null);
  const [epicGameDetailsError, setEpicGameDetailsError] = useState<{ gameId: string; message: string } | null>(null);
  const failedVideoSourcesRef = useRef<Set<string>>(new Set());
  const storeVideoRef = useRef<HTMLVideoElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const detailViewRef = useRef<HTMLElement>(null);
  const detailScrollbarThumbRef = useRef<HTMLDivElement>(null);
  const scrollDragRef = useRef<{ pointerId: number; pointerY: number; scrollTop: number } | null>(null);
  const [epicArtwork, setEpicArtwork] = useState<{ gameId: string; url: string | null } | null>(null);
  const epicDetails = epicGameDetailsState?.gameId === game.id ? epicGameDetailsState.details : null;
  useEffect(() => {
    const appId = game.appId?.trim();
    if (!isDesktop || !artworkEnabled || game.platform !== "Epic Games" || !appId || game.backgroundImage || game.coverImage) {
      setEpicArtwork(null);
      return;
    }

    let active = true;
    void getGameArtwork("Epic Games", appId).then((artwork) => {
      if (active) setEpicArtwork({ gameId: game.id, url: artwork });
    }).catch((error: unknown) => {
      if (active) console.warn(`Could not load Epic artwork for ${game.title}.`, error);
    });
    return () => {
      active = false;
    };
  }, [artworkEnabled, game.appId, game.backgroundImage, game.coverImage, game.id, game.platform, game.title, isDesktop]);
  useEffect(() => {
    if (!isDesktop || game.platform !== "Epic Games" || !game.appId) {
      setEpicGameDetailsState(null);
      setLoadingEpicGameId(null);
      setEpicGameDetailsError(null);
      return;
    }

    let active = true;
    setEpicGameDetailsState(null);
    setEpicGameDetailsError(null);
    setLoadingEpicGameId(game.id);
    void getEpicGameDetails(game.id)
      .then((details) => {
        if (active && details) setEpicGameDetailsState({ gameId: game.id, details });
      })
      .catch((error: unknown) => {
        if (active) {
          const message = error instanceof Error ? error.message : String(error);
          setEpicGameDetailsError({ gameId: game.id, message });
          console.warn(`Could not load Epic store details for ${game.title}.`, error);
        }
      })
      .finally(() => {
        if (active) setLoadingEpicGameId(null);
      });
    return () => {
      active = false;
    };
  }, [game.appId, game.id, game.platform, game.title, isDesktop]);
  const image = artworkEnabled
    ? artworkFor(game, epicDetails?.storeInfo.headerImage ?? null)
      ?? (epicArtwork?.gameId === game.id ? epicArtwork.url : null)
    : null;
  const playtimeMinutes = steamDetails?.playtimeMinutes ?? game.playtimeMinutes;
  const playtime = formatPlaytime(playtimeMinutes);
  const lastPlayedValue = steamDetails?.lastPlayed ?? game.lastPlayed;
  const accountName = game.platform === "Steam" ? steamAccountName : game.platform === "Epic Games" ? epicAccountName : null;
  const supportsSteamAchievements = game.platform === "Steam";
  const achievements = steamDetails?.achievements ?? [];
  const friendStats = steamDetails?.friends ?? [];
  const storeInfo = game.platform === "Epic Games" ? epicDetails?.storeInfo ?? null : steamDetails?.storeInfo ?? null;
  const readableSteamError = friendlySteamError(steamDetailsError);
  const readableStoreError = game.platform === "Epic Games"
    ? epicGameDetailsError?.gameId === game.id ? epicGameDetailsError.message : null
    : friendlySteamError(steamDetails?.storeInfoError);
  const storeDetailsLoading = game.platform === "Epic Games"
    ? loadingEpicGameId === game.id
    : steamDetailsLoading;
  const screenshots = storeInfo?.screenshots ?? [];
  const videos = storeInfo?.videos ?? [];
  const activeVideo = activeVideoIndex === null ? null : videos[activeVideoIndex] ?? null;
  const activeVideoUrls = activeVideo ? [activeVideo.url, ...(activeVideo.fallbackUrls ?? [])] : [];
  const activeVideoUrl = activeVideoUrls[videoSourceIndex] ?? null;
  const selectedScreenshot = screenshots[activeScreenshot] ?? null;
  const screenshotCandidates = selectedScreenshot
    ? [selectedScreenshot.thumbnail, selectedScreenshot.full, storeInfo?.headerImage ?? null]
    : [storeInfo?.headerImage ?? null];
  const previewScreenshot = screenshotCandidates.find((url) => url && url !== failedStoreImage) ?? null;
  const fullScreenshot = selectedScreenshot?.full ?? storeInfo?.headerImage ?? null;
  const screenshot = previewScreenshot;
  const shouldShowFullScreenshot = requestedFullScreenshot === fullScreenshot
    && fullScreenshot !== screenshot
    && fullScreenshot !== failedStoreImage;
  const unlockedAchievements = achievements.filter((achievement) => achievement.unlocked);
  const achievementPercent = achievements.length
    ? Math.round((unlockedAchievements.length / achievements.length) * 100)
    : 0;
  const globalUnlockRates = achievements
    .map((achievement) => achievement.playerPercentUnlocked)
    .filter((percent): percent is number => percent !== null);
  const averageGlobalUnlockRate = globalUnlockRates.length
    ? globalUnlockRates.reduce((sum, percent) => sum + percent, 0) / globalUnlockRates.length
    : null;
  const friendAchievementRates = friendStats
    .map((friend) => friend.achievementPercent)
    .filter((percent): percent is number => percent !== null);
  const friendPlaytimes = friendStats
    .map((friend) => friend.playtimeMinutes)
    .filter((minutes): minutes is number => minutes !== null);
  const averageFriendAchievementRate = friendAchievementRates.length
    ? friendAchievementRates.reduce((sum, percent) => sum + percent, 0) / friendAchievementRates.length
    : null;
  const averageFriendPlaytime = friendPlaytimes.length
    ? friendPlaytimes.reduce((sum, minutes) => sum + minutes, 0) / friendPlaytimes.length
    : null;
  const friendsRank = friendAchievementRates.length && achievements.length
    ? friendAchievementRates.filter((percent) => percent > achievementPercent).length + 1
    : null;
  const recentActivity = [...unlockedAchievements]
    .sort((left, right) => (right.unlockedAt ?? 0) - (left.unlockedAt ?? 0))
    .reduce<Array<{ day: string; timestamp: number | null; achievements: SteamAchievement[] }>>((groups, achievement) => {
      const timestamp = achievement.unlockedAt;
      const day = timestamp ? new Date(timestamp * 1000).toISOString().slice(0, 10) : achievement.id;
      const group = groups.find((candidate) => candidate.day === day);
      if (group) {
        group.achievements.push(achievement);
      } else {
        groups.push({ day, timestamp, achievements: [achievement] });
      }
      return groups;
    }, []);
  const visibleActivity = recentActivity.slice(0, visibleActivityCount);
  const lastPlayed = lastPlayedValue
    ? new Date(`${lastPlayedValue.replace(" ", "T")}Z`).toLocaleDateString()
    : steamDetails || game.platform === "Epic Games" ? "Never" : "–";
  const lastPlayedAgo = relativeDate(lastPlayedValue);
  const hasPlaytime = playtimeMinutes !== null && playtimeMinutes > 0;
  const hasLastPlayedActivity = Boolean(lastPlayedValue) && !hasPlaytime;
  const genres = game.metadataEdited ? game.genres : storeInfo?.genres.length ? storeInfo.genres : game.genres;
  const styles = game.tags.length ? game.tags : storeInfo?.categories ?? [];
  const developers = game.metadataEdited ? game.developers ?? [] : storeInfo?.developers.length ? storeInfo.developers : game.developers ?? [];
  const publishers = game.metadataEdited ? game.publishers ?? [] : storeInfo?.publishers.length ? storeInfo.publishers : game.publishers ?? [];
  const releaseDate = game.metadataEdited ? game.releaseDate ?? null : storeInfo?.releaseDate ?? null;
  const steamArtUrl = game.platform === "Steam" && game.appId
    ? `https://cdn.akamai.steamstatic.com/steam/apps/${encodeURIComponent(game.appId)}`
    : null;
  const epicCoverUrl = game.platform === "Epic Games" ? epicDetails?.coverImage ?? epicArtwork?.url ?? null : null;
  const epicBackgroundUrl = game.platform === "Epic Games" ? epicDetails?.storeInfo.headerImage ?? null : null;
  const mediaDefaults: GameMediaDefaults = {
    coverImage: steamArtUrl
      ? [`${steamArtUrl}/library_600x900.jpg`, `${steamArtUrl}/header.jpg`]
      : epicCoverUrl ? [epicCoverUrl, epicBackgroundUrl].filter((url): url is string => Boolean(url)) : [],
    backgroundImage: steamArtUrl
      ? [`${steamArtUrl}/library_hero.jpg`, `${steamArtUrl}/header.jpg`]
      : epicBackgroundUrl ? [epicBackgroundUrl, epicCoverUrl].filter((url): url is string => Boolean(url)) : [],
    iconImage: steamArtUrl
      ? [`${steamArtUrl}/header.jpg`, `${steamArtUrl}/library_600x900.jpg`]
      : epicCoverUrl ? [epicCoverUrl] : [],
  };
  const editDefaults: GameEditDefaults = {
    sortingTitle: game.sortingTitle?.trim() || game.title.replace(/:/g, ""),
    genres,
    developers,
    publishers,
    releaseDate,
  };
  const criticScore = supportsSteamAchievements ? storeInfo?.criticScore ?? null : null;
  const criticStars = criticScore === null ? 0 : Math.max(0, Math.min(5, Math.round(criticScore / 20)));
  const ratingValue = game.rating ?? criticStars;
  const failActiveVideoSource = useCallback(() => {
    if (!activeVideo || !activeVideoUrl || failedVideoSourcesRef.current.has(activeVideoUrl)) return;
    failedVideoSourcesRef.current.add(activeVideoUrl);
    console.warn(`Steam trailer source failed for ${activeVideo.title}.`, activeVideoUrl);
    if (videoSourceIndex < activeVideoUrls.length - 1) {
      setVideoSourceIndex((index) => Math.min(index + 1, activeVideoUrls.length - 1));
      setReadyStoreVideo(null);
    } else {
      setFailedStoreVideo(activeVideo.url);
    }
  }, [activeVideo?.title, activeVideo?.url, activeVideoUrl, activeVideoUrls.length, videoSourceIndex]);

  const openEditor = (initialRating?: number) => {
    if (isDesktop) {
      onOpenEditor(game, isHidden, editDefaults, mediaDefaults, initialRating);
    } else {
      setEditRatingOverride(initialRating);
      setEditOpen(true);
    }
    setMenuOpen(false);
    setInstallationMenuOpen(false);
  };

  useEffect(() => {
    setActiveScreenshot(0);
    setActiveVideoIndex(null);
    setVideoSourceIndex(0);
    failedVideoSourcesRef.current.clear();
    setRequestedFullScreenshot(null);
    setLoadedFullScreenshot(null);
    setReadyStoreVideo(null);
    setFailedStoreImage(null);
    setFailedStoreVideo(null);
    setActiveTab("overview");
    setVisibleActivityCount(5);
  }, [game.id]);

  useEffect(() => {
    const video = storeVideoRef.current;
    const url = activeVideoUrl;
    if (!url || !video || !activeVideo || failedStoreVideo === activeVideo.url || !/\.m3u8(?:$|[?#])/i.test(url)) return;

    let disposed = false;
    let hls: Hls | null = null;
    void import("hls.js")
      .then(({ default: HlsPlayer }) => {
        if (disposed) return;
        if (!HlsPlayer.isSupported()) {
          if (video.canPlayType("application/vnd.apple.mpegurl")) {
            video.src = url;
          } else {
            failActiveVideoSource();
          }
          return;
        }

        hls = new HlsPlayer({ enableWorker: false });
        let mediaRecoveryAttempted = false;
        hls.on(HlsPlayer.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          if (data.type === HlsPlayer.ErrorTypes.MEDIA_ERROR && !mediaRecoveryAttempted) {
            mediaRecoveryAttempted = true;
            hls?.recoverMediaError();
            return;
          }
          console.warn("Steam trailer HLS playback failed.", data.type, data.details);
          failActiveVideoSource();
        });
        hls.attachMedia(video);
        hls.loadSource(url);
      })
      .catch((error: unknown) => {
        if (!disposed) {
          console.error("Could not initialize Steam trailer playback.", error);
          failActiveVideoSource();
        }
      });

    return () => {
      disposed = true;
      hls?.destroy();
    };
  }, [activeVideo?.url, activeVideoUrl, failActiveVideoSource, failedStoreVideo]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setMenuOpen(false);
        setInstallationMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [menuOpen]);

  useEffect(() => {
    const view = detailViewRef.current;
    const thumb = detailScrollbarThumbRef.current;
    const scrollbar = thumb?.parentElement;
    if (!view || !thumb || !scrollbar) return;

    const updateScrollbar = () => {
      const viewportHeight = view.clientHeight;
      const scrollRange = Math.max(0, view.scrollHeight - viewportHeight);
      const maxScroll = scrollRange > 12 ? scrollRange : 0;
      const thumbHeight = maxScroll > 0
        ? Math.min(viewportHeight, Math.max(24, (viewportHeight * viewportHeight) / view.scrollHeight))
        : 0;
      const thumbTravel = Math.max(0, viewportHeight - thumbHeight);
      const thumbTop = maxScroll > 0 ? (view.scrollTop / maxScroll) * thumbTravel : 0;

      scrollbar.classList.toggle("is-visible", maxScroll > 0);
      scrollbar.setAttribute("aria-hidden", maxScroll > 0 ? "false" : "true");
      thumb.tabIndex = maxScroll > 0 ? 0 : -1;
      thumb.setAttribute("aria-valuemax", String(Math.round(maxScroll)));
      thumb.setAttribute("aria-valuenow", String(Math.round(view.scrollTop)));
      thumb.style.height = `${thumbHeight}px`;
      thumb.style.transform = `translateY(${thumbTop}px)`;
    };

    const resizeObserver = new ResizeObserver(updateScrollbar);
    resizeObserver.observe(view);
    const content = view.querySelector(".detail-view__content");
    if (content) resizeObserver.observe(content);
    view.addEventListener("scroll", updateScrollbar, { passive: true });
    window.addEventListener("resize", updateScrollbar);
    updateScrollbar();

    return () => {
      resizeObserver.disconnect();
      view.removeEventListener("scroll", updateScrollbar);
      window.removeEventListener("resize", updateScrollbar);
    };
  }, [activeTab, game.id]);

  const handleScrollbarPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const view = detailViewRef.current;
    const thumb = detailScrollbarThumbRef.current;
    if (!view || !thumb) return;
    scrollDragRef.current = {
      pointerId: event.pointerId,
      pointerY: event.clientY,
      scrollTop: view.scrollTop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    event.preventDefault();
  };

  const handleScrollbarPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = scrollDragRef.current;
    const view = detailViewRef.current;
    const thumb = detailScrollbarThumbRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !view || !thumb) return;
    const scrollRange = view.scrollHeight - view.clientHeight;
    const thumbTravel = view.clientHeight - thumb.clientHeight;
    if (scrollRange > 0 && thumbTravel > 0) {
      view.scrollTop = drag.scrollTop + ((event.clientY - drag.pointerY) * scrollRange) / thumbTravel;
    }
  };

  const handleScrollbarPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrollDragRef.current?.pointerId === event.pointerId) scrollDragRef.current = null;
  };

  const handleScrollbarKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const view = detailViewRef.current;
    if (!view) return;
    const pageStep = view.clientHeight * 0.9;
    const lineStep = 40;
    let nextScrollTop: number;
    switch (event.key) {
      case "ArrowDown": nextScrollTop = view.scrollTop + lineStep; break;
      case "ArrowUp": nextScrollTop = view.scrollTop - lineStep; break;
      case "PageDown": nextScrollTop = view.scrollTop + pageStep; break;
      case "PageUp": nextScrollTop = view.scrollTop - pageStep; break;
      case "Home": nextScrollTop = 0; break;
      case "End": nextScrollTop = view.scrollHeight; break;
      default: return;
    }
    event.preventDefault();
    view.scrollTop = nextScrollTop;
  };

  return (
    <>
    <main className="detail-view" id="game-detail-scroll" ref={detailViewRef}>
      <div className="detail-view__backdrop">
        {image && <img src={image} alt="" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
        <div className="detail-view__backdrop-shade" />
      </div>
      <div className="detail-toolbar" onMouseDown={onWindowDrag}>
        <div className="detail-navigation">
          <button className="back-button" onClick={onBack} aria-label="Back to library"><ArrowLeft size={18} /></button>
          <button className="back-button" onClick={onForward} aria-label="Forward" disabled={!canForward}><ArrowRight size={18} /></button>
          <button
            className={`back-button${game.isFavorite ? " is-active" : ""}`}
            onClick={() => onFavorite(game)}
            aria-label={game.isFavorite ? "Remove bookmark" : "Bookmark game"}
          >
            <Bookmark size={17} fill={game.isFavorite ? "currentColor" : "none"} />
          </button>
        </div>
        <div className="detail-toolbar__center">
          <div className="detail-tabs" role="tablist" aria-label="Game details">
            <button
              className={activeTab === "overview" ? "detail-tab is-active" : "detail-tab"}
              role="tab"
              aria-selected={activeTab === "overview"}
              aria-controls="game-detail-overview"
              onClick={() => setActiveTab("overview")}
            >
              Overview
            </button>
            <button
              className={activeTab === "progress" ? "detail-tab is-active" : "detail-tab"}
              role="tab"
              aria-selected={activeTab === "progress"}
              aria-controls="game-detail-progress"
              onClick={() => setActiveTab("progress")}
            >
              My progress
            </button>
          </div>
          <div className="detail-play-action">
            <div className="detail-play-action__controls">
              <button className="play-button" onClick={() => onPlay(game)} disabled={isRunning}>
                {game.installPath ? <Play size={16} fill="currentColor" /> : <Download size={16} />}
                {game.installPath ? translate("play") : translate("install")}
              </button>
              <div className="game-menu-wrap" ref={menuRef}>
                <button
                  className="icon-button"
                  aria-label="More options"
                  aria-expanded={menuOpen}
                  onClick={() => { setMenuOpen(!menuOpen); setInstallationMenuOpen(false); }}
                >
                  <SlidersHorizontal size={17} />
                </button>
                {menuOpen && (
                  <div className="game-menu" role="menu">
                    <button role="menuitem" onClick={() => openEditor()}>
                      Edit…
                    </button>
                    <div className="game-menu__submenu-wrap">
                      <button
                        className="game-menu__submenu-trigger"
                        role="menuitem"
                        aria-haspopup="menu"
                        aria-expanded={installationMenuOpen}
                        onClick={() => setInstallationMenuOpen((open) => !open)}
                      >
                        <span>Manage installation</span><ChevronRight size={14} />
                      </button>
                      {installationMenuOpen && (
                        <div className="game-menu game-menu--submenu" role="menu">
                          <button role="menuitem" disabled={!game.installPath} onClick={() => { onOpenFolder(game); setMenuOpen(false); setInstallationMenuOpen(false); }}>Open install folder</button>
                          <button role="menuitem" disabled={!game.installPath} onClick={() => { onCopyPath(game); setMenuOpen(false); setInstallationMenuOpen(false); }}>Copy install location</button>
                          {game.installPath && (game.platform === "Steam" || game.platform === "Epic Games") && (
                            <>
                              <div className="game-card__menu-divider" />
                              <button
                                className="game-card__menu-uninstall"
                                role="menuitem"
                                disabled={isRunning}
                                onClick={() => {
                                  setMenuOpen(false);
                                  setInstallationMenuOpen(false);
                                  void onUninstall(game);
                                }}
                              >
                                Uninstall
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="detail-view__content">
        <section className="detail-hero" aria-label={`${game.title} overview`}>
          <div className="game-hero-media" aria-hidden="true">
            {image && <img src={image} alt="" decoding="async" />}
            <span />
          </div>
          <div className="detail-heading">
            <h1>{game.title}</h1>
            <div className="detail-heading__meta">
              <RatingStars
                className="detail-heading__rating"
                label={criticScore === null ? "Rate this game" : `Rate this game; critics score ${criticScore} out of 100`}
                value={ratingValue}
                onChange={openEditor}
              />
              <span className="detail-source">
                <span className={`detail-source__mark detail-source__mark--${game.platform.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>
                  {game.platform === "Steam"
                    ? <SteamMark />
                    : game.platform === "Epic Games"
                      ? <EpicMark />
                      : game.platform.slice(0, 1)}
                </span>
                {game.platform}
              </span>
            </div>
          </div>
        </section>

        {activeTab === "overview" ? (
          <div className="detail-overview" id="game-detail-overview" role="tabpanel">
            <div className="detail-columns">
              <section className="detail-panel">
                <h2>Activity</h2>
                {recentActivity.length || hasPlaytime || hasLastPlayedActivity ? (
                  <div className="detail-activity-list" id="game-achievement-activity">
                    {(hasPlaytime || hasLastPlayedActivity) && (
                      <article className="detail-activity detail-activity--playtime">
                        <span className="detail-activity__avatar">
                          {(accountName?.trim().slice(0, 1) || "U").toLocaleUpperCase()}
                        </span>
                        <div>
                          <strong>
                            {accountName ?? "You"} <span className={`detail-activity__platform-mark ${game.platform === "Steam" ? "is-steam" : "is-epic"}`}>
                              {game.platform === "Steam" ? <SteamMark /> : game.platform.slice(0, 1)}
                            </span>{" "}
                            <span className="detail-activity__playtime">
                              {hasPlaytime ? `played for ${playtime}` : "last played"}
                            </span>
                          </strong>
                          <p>
                            {lastPlayedAgo
                              ? `· ${lastPlayedAgo}`
                              : hasPlaytime && game.platform === "Steam"
                                ? "Total playtime from Steam"
                                : "Launched through AOG"}
                          </p>
                        </div>
                        <span className="detail-activity__icon"><Clock3 size={16} /></span>
                      </article>
                    )}
                    {visibleActivity.map((activity) => {
                      const count = activity.achievements.length;
                      const rarities = [...new Set(
                        activity.achievements
                          .map((achievement) => achievementRarityLabel(achievement.playerPercentUnlocked))
                          .filter((rarity): rarity is string => rarity !== null),
                      )];
                      return (
                        <article className="detail-activity detail-activity--achievement" key={activity.day}>
                          <span className="detail-activity__avatar">
                            {(accountName?.trim().slice(0, 1) || "U").toLocaleUpperCase()}
                          </span>
                          <div>
                            <strong>
                              {accountName ?? "You"} <span className="detail-activity__platform-mark is-steam"><SteamMark /></span> earned{" "}
                              <span className="detail-activity__achievement-name">
                                {count === 1 && rarities.length ? `${rarities[0]} achievement` : `${count} achievement${count === 1 ? "" : "s"}`}
                                {count > 1 && rarities.length > 0 ? ` · ${rarities.join(" · ")}` : ""}
                              </span>
                            </strong>
                            <p>· {activity.timestamp ? relativeTimestamp(activity.timestamp) : "Unlocked"}</p>
                          </div>
                          <span className="detail-activity__icons">
                            {activity.achievements.map((achievement) => {
                              const hidden = achievement.hidden && !achievement.unlocked;
                              const name = hidden ? "Hidden achievement" : achievement.name;
                              const achievementRarity = achievementRarityLabel(achievement.playerPercentUnlocked);
                              const description = hidden
                                ? "Unlock this achievement to reveal its details."
                                : achievement.description || "No description provided.";
                              return (
                                <span
                                  className="detail-activity__icon"
                                  key={achievement.id}
                                  tabIndex={0}
                                  aria-label={`${name}${achievementRarity ? ` · ${achievementRarity} achievement` : ""}${achievement.playerPercentUnlocked !== null ? ` · ${achievement.playerPercentUnlocked.toFixed(1)}% globally unlocked` : ""}: ${description}`}
                                >
                                  <AchievementImage
                                    sources={achievementImage(achievement, game)}
                                    size={24}
                                    name={name}
                                    description={description}
                                    rarity={achievementRarity}
                                    playerPercentUnlocked={achievement.playerPercentUnlocked}
                                  />
                                </span>
                              );
                            })}
                          </span>
                        </article>
                      );
                    })}
                    {recentActivity.length > visibleActivityCount && (
                      <button
                        className="detail-activity__show-more"
                        type="button"
                        onClick={() => setVisibleActivityCount((count) => count + 5)}
                        aria-controls="game-achievement-activity"
                      >
                        Show more
                      </button>
                    )}
                  </div>
                ) : (
                  steamDetailsLoading ? (
                    <div className="detail-empty detail-empty--loading" role="status" aria-label="Loading Steam activity">
                      <LoaderCircle size={20} className="detail-loading" aria-hidden="true" />
                    </div>
                  ) : (
                    <div className="detail-empty">
                      <span className="detail-empty__icon"><Clock3 size={17} /></span>
                      <div>
                        <strong>{readableSteamError ? "Steam activity unavailable" : "No achievement activity"}</strong>
                        <p>
                          {readableSteamError
                            ?? (steamDetails && achievements.length === 0
                              ? "Steam hasn't published achievement details for this game. It may not support Steam achievements yet."
                              : steamDetails
                                ? "No achievements have been unlocked for this game yet."
                                : !supportsSteamAchievements
                                ? "Epic achievement activity isn't available to AOG for this game yet. AOG will show this game's local launch history here."
                                  : steamConnected
                                    ? "Activity will appear when Steam provides achievement data."
                                    : "Connect Steam to see your game activity.")}
                        </p>
                      </div>
                    </div>
                  )
                )}
              </section>
              <section className="detail-panel">
                <h2>Friends</h2>
                <div className="detail-leaderboard">
                  <div className="detail-leaderboard__header">
                    <span>Player</span><span>Achievements</span><span>Game time</span><span>Last played</span>
                  </div>
                  <div className="detail-leaderboard__row">
                    <strong className="detail-leaderboard__player">
                      <span className="detail-activity__avatar">
                        {(accountName?.trim().slice(0, 1) || "U").toLocaleUpperCase()}
                      </span>
                      {accountName ?? "You"}
                    </strong>
                    <span>
                      {steamDetails && achievements.length
                        ? `${achievementPercent}%`
                        : steamDetailsLoading
                          ? (
                            <span className="detail-loading-indicator" role="status" aria-label="Loading achievements">
                              <LoaderCircle size={14} className="detail-loading" aria-hidden="true" />
                            </span>
                          )
                          : "—"}
                    </span>
                    <span>{playtime}</span>
                    <span>{lastPlayedAgo ?? "—"}</span>
                  </div>
                  {friendStats.map((friend) => (
                    <div className="detail-leaderboard__row" key={friend.steamId}>
                      <strong className="detail-leaderboard__player">{friend.name}</strong>
                      <span>{friend.achievementPercent === null ? "—" : `${friend.achievementPercent}%`}</span>
                      <span>{formatPlaytime(friend.playtimeMinutes)}</span>
                      <span>{relativeDate(friend.lastPlayed) ?? "—"}</span>
                    </div>
                  ))}
                  {friendStats.length > 0 && (
                    <div className="detail-leaderboard__row">
                      <strong>Friends average</strong>
                      <span>{averageFriendAchievementRate === null ? "—" : `${averageFriendAchievementRate.toFixed(1)}%`}</span>
                      <span>{formatPlaytime(averageFriendPlaytime === null ? null : Math.round(averageFriendPlaytime))}</span>
                      <span>—</span>
                    </div>
                  )}
                  <div className="detail-leaderboard__row">
                    <span>Average global unlock rate</span>
                    <span>{averageGlobalUnlockRate === null ? "—" : `${averageGlobalUnlockRate.toFixed(1)}%`}</span>
                    <span>—</span><span>—</span>
                  </div>
                  {steamDetailsLoading && friendStats.length === 0 && (
                    <p className="detail-leaderboard__note detail-leaderboard__note--loading" role="status" aria-label="Loading Steam friend statistics">
                      <LoaderCircle size={14} className="detail-loading" aria-hidden="true" />
                    </p>
                  )}
                  {!steamDetails && !steamDetailsLoading && !readableSteamError && (
                    <p className="detail-leaderboard__note">
                      {!supportsSteamAchievements
                        ? "AOG can't currently retrieve Epic friend, achievement, or playtime statistics for this game. Your own last-played date is shown above."
                        : steamConnected
                          ? "Steam friend statistics are unavailable."
                          : "Connect Steam to load your achievement progress."}
                    </p>
                  )}
                </div>
              </section>
            </div>
            {(supportsSteamAchievements || game.platform === "Epic Games") && (
              <section className="detail-store-overview">
                <h2>Overview</h2>
                {screenshot || videos.length > 0 ? (
                  <div className="detail-store-gallery">
                    <div className={`detail-store-gallery__main${activeVideo ? " is-video" : ""}`}>
                      {activeVideo ? (
                        failedStoreVideo === activeVideo.url ? (
                          <div className="detail-store-gallery__video-error" role="alert">
                            {(activeVideo.thumbnail || storeInfo?.headerImage) && (
                              <img
                                src={activeVideo.thumbnail || storeInfo?.headerImage || ""}
                                alt=""
                                onError={(event) => {
                                  const headerImage = storeInfo?.headerImage;
                                  if (headerImage && event.currentTarget.src !== headerImage) {
                                    event.currentTarget.src = headerImage;
                                  } else {
                                    event.currentTarget.style.display = "none";
                                  }
                                }}
                              />
                            )}
                            <div className="detail-store-gallery__video-error-copy">
                              <Play size={20} aria-hidden="true" />
                              <strong>Trailer unavailable</strong>
                              <span>Try another trailer from the gallery below.</span>
                            </div>
                          </div>
                        ) : (
                          <>
                            {isYouTubeEmbed(activeVideo.url) ? (
                              <iframe
                                key={activeVideo.url}
                                src={`${activeVideo.url}?autoplay=1&rel=0`}
                                title={`${game.title}: ${activeVideo.title}`}
                                allow="autoplay; encrypted-media; picture-in-picture"
                                referrerPolicy="strict-origin-when-cross-origin"
                                allowFullScreen
                                onLoad={() => setReadyStoreVideo(activeVideo.url)}
                              />
                            ) : (
                              <video
                                key={`${activeVideo.url}:${videoSourceIndex}`}
                                ref={storeVideoRef}
                                src={activeVideoUrl && !/\.m3u8(?:$|[?#])/i.test(activeVideoUrl) ? activeVideoUrl : undefined}
                                poster={activeVideo.thumbnail || storeInfo?.headerImage || undefined}
                                controls
                                autoPlay
                                playsInline
                                preload="metadata"
                                aria-label={`${game.title}: ${activeVideo.title}`}
                                onLoadedData={() => setReadyStoreVideo(activeVideo.url)}
                                onError={failActiveVideoSource}
                              />
                            )}
                            {readyStoreVideo !== activeVideo.url && (
                              <div className="detail-store-gallery__media-loading" role="status" aria-label={`Loading ${activeVideo.title}`}>
                                <LoaderCircle size={24} className="detail-loading" aria-hidden="true" />
                              </div>
                            )}
                          </>
                        )
                      ) : screenshot ? (
                        <>
                          <img
                            src={screenshot}
                            alt={screenshots.length ? `${game.title} screenshot ${activeScreenshot + 1}` : `${game.title} store artwork`}
                            onError={() => setFailedStoreImage(screenshot)}
                          />
                          {shouldShowFullScreenshot && fullScreenshot && (
                            <>
                              {loadedFullScreenshot !== fullScreenshot && (
                                <div className="detail-store-gallery__media-loading" role="status" aria-label="Loading full-size screenshot">
                                  <LoaderCircle size={24} className="detail-loading" aria-hidden="true" />
                                </div>
                              )}
                              <img
                                key={fullScreenshot}
                                className={`detail-store-gallery__full-image${loadedFullScreenshot === fullScreenshot ? " is-loaded" : ""}`}
                                src={fullScreenshot}
                                alt=""
                                aria-hidden="true"
                                onLoad={() => setLoadedFullScreenshot(fullScreenshot)}
                                onError={() => setFailedStoreImage(fullScreenshot)}
                              />
                            </>
                          )}
                        </>
                      ) : (
                        <div className="detail-store-gallery__video-error">Select a trailer to play it.</div>
                      )}
                    </div>
                    {(screenshots.length > 0 || videos.length > 0) && (
                      <div className="detail-store-gallery__thumbnails" aria-label="Game media">
                        {videos.map((video, index) => (
                          <button
                            key={`${index}-${video.url}`}
                            className={`detail-store-gallery__thumbnail detail-store-gallery__video-thumbnail${activeVideoIndex === index ? " is-active" : ""}`}
                            type="button"
                            aria-label={`Play video: ${video.title}`}
                            aria-pressed={activeVideoIndex === index}
                            onClick={() => {
                              setActiveVideoIndex(index);
                              setVideoSourceIndex(0);
                              failedVideoSourcesRef.current.clear();
                              setReadyStoreVideo(null);
                              setFailedStoreVideo(null);
                            }}
                          >
                            {video.thumbnail && (
                              <img
                                src={video.thumbnail}
                                alt=""
                                loading="lazy"
                                onError={(event) => {
                                  const headerImage = storeInfo?.headerImage;
                                  if (headerImage && event.currentTarget.src !== headerImage) {
                                    event.currentTarget.src = headerImage;
                                  } else {
                                    event.currentTarget.style.display = "none";
                                  }
                                }}
                              />
                            )}
                            <span className="detail-store-gallery__video-play" aria-hidden="true">
                              <Play size={16} fill="currentColor" />
                            </span>
                          </button>
                        ))}
                        {screenshots.map((src, index) => (
                          <button
                            key={`${index}-${src.full}`}
                            className={`detail-store-gallery__thumbnail${activeVideoIndex === null && index === activeScreenshot ? " is-active" : ""}`}
                            type="button"
                            aria-label={`Show screenshot ${index + 1}`}
                            aria-pressed={activeVideoIndex === null && index === activeScreenshot}
                            onClick={() => {
                              setActiveScreenshot(index);
                              setActiveVideoIndex(null);
                              setRequestedFullScreenshot(src.full);
                              setLoadedFullScreenshot(null);
                              setFailedStoreImage(null);
                            }}
                          >
                            <img
                              src={src.thumbnail || src.full}
                              alt=""
                              loading="lazy"
                              onError={(event) => {
                                if (src.full !== src.thumbnail && event.currentTarget.dataset.fallback !== "full") {
                                  event.currentTarget.dataset.fallback = "full";
                                  event.currentTarget.src = src.full;
                                } else {
                                  event.currentTarget.style.display = "none";
                                }
                              }}
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="detail-store-gallery__empty">
                    {storeDetailsLoading
                      ? (
                        <div className="detail-store-gallery__loading" role="status" aria-label="Loading game media">
                          <LoaderCircle size={22} className="detail-loading" aria-hidden="true" />
                        </div>
                      )
                      : readableStoreError
                        ?? (readableSteamError
                          ? "The Store overview couldn't load because Steam didn't provide this game's details."
                          : game.platform === "Epic Games"
                            ? "No Epic store media is available for this game."
                            : "Screenshots are not available for this game.")}
                  </div>
                )}
                {storeInfo?.description && <p className="detail-store-description">{storeInfo.description}</p>}
                <dl className="detail-store-metadata">
                  {game.platform === "Steam" && (
                    <div><dt>Critics score</dt><dd>{storeInfo?.criticScore != null ? `${storeInfo.criticScore}/100` : "–"}</dd></div>
                  )}
                  <div><dt>Genre</dt><dd>{genres.length ? genres.join(", ") : "–"}</dd></div>
                  <div><dt>Style</dt><dd>{styles.length ? styles.join(", ") : "–"}</dd></div>
                  <div><dt>Release date</dt><dd>{releaseDate || "–"}</dd></div>
                  <div><dt>Developer</dt><dd>{developers.length ? developers.join(", ") : "–"}</dd></div>
                  {game.platform === "Epic Games" && (
                    <div><dt>Publisher</dt><dd>{publishers.length ? publishers.join(", ") : "–"}</dd></div>
                  )}
                </dl>
              </section>
            )}
          </div>
        ) : (
          <section className="detail-progress" id="game-detail-progress" role="tabpanel">
            <section className="detail-progress__metrics" aria-label="Game statistics">
              <div className="detail-progress__metric detail-progress__metric--achievements"><Trophy size={20} /><span>Achievements</span><strong>{steamDetails ? `${achievementPercent}%` : steamDetailsLoading ? <span className="detail-loading-indicator" role="status" aria-label="Loading achievements"><LoaderCircle size={16} className="detail-loading" aria-hidden="true" /></span> : "—"}</strong></div>
              <div className="detail-progress__metric detail-progress__metric--rank"><span>Friends rank</span><strong>{friendsRank === null ? "–" : `#${friendsRank} of ${friendAchievementRates.length + 1}`}</strong></div>
              <div className="detail-progress__metric detail-progress__metric--playtime"><Clock3 size={20} /><span>Game time</span><strong>{playtime}</strong></div>
              <div className="detail-progress__metric detail-progress__metric--last-played"><CalendarDays size={20} /><span>Last played</span><strong>{lastPlayed}</strong></div>
            </section>
            <div className="detail-progress__details-heading">
              <h2>Details</h2>
              {accountName && (
                <span className="detail-progress__account">
                  <span className="detail-activity__avatar">
                    {(accountName.trim().slice(0, 1) || "U").toLocaleUpperCase()}
                  </span>
                  {accountName}
                </span>
              )}
            </div>
            {steamDetails && achievements.length > 0 && (
                <div className="detail-achievements">
                  {achievements.map((achievement) => {
                    const hidden = achievement.hidden && !achievement.unlocked;
                    const title = hidden ? "Hidden achievement" : achievement.name;
                    const description = hidden
                      ? "Unlock this achievement to reveal its details."
                      : achievement.description || "No description provided.";
                    const icon = achievementImage(achievement, game);
                    const rarity = achievementRarityLabel(achievement.playerPercentUnlocked);
                    return (
                      <article
                        className={`detail-achievement${achievement.unlocked ? " is-unlocked" : ""}`}
                        key={achievement.id}
                      >
                        <span
                          className="detail-achievement__icon"
                          tabIndex={0}
                          aria-label={`${title}${rarity ? ` · ${rarity} achievement` : ""}${achievement.playerPercentUnlocked !== null ? ` · ${achievement.playerPercentUnlocked.toFixed(1)}% globally unlocked` : ""}: ${description}`}
                        >
                          <AchievementImage
                            sources={icon}
                            size={32}
                            name={title}
                            description={description}
                            rarity={rarity}
                            playerPercentUnlocked={achievement.playerPercentUnlocked}
                          />
                        </span>
                        <div className="detail-achievement__body">
                          <strong>{title}</strong>
                          <p>{description}</p>
                          <small className={rarity ? "detail-achievement__tier" : ""}>
                            {rarity ? `${rarity} · ` : ""}
                            {achievement.unlocked && achievement.unlockedAt
                              ? `Unlocked ${achievementDate(achievement.unlockedAt)}`
                              : achievement.unlocked ? "Unlocked" : ""}
                          </small>
                        </div>
                        <span
                          className="detail-achievement__rarity"
                          aria-label={achievement.playerPercentUnlocked !== null
                            ? `${achievement.playerPercentUnlocked.toFixed(1)} percent global unlock rate`
                            : "Global unlock rate unavailable"}
                        >
                          <Trophy size={12} />
                          {achievement.playerPercentUnlocked !== null
                            ? `${achievement.playerPercentUnlocked.toFixed(1)}%`
                            : "—"}
                        </span>
                      </article>
                    );
                  })}
                </div>
            )}
            {steamDetailsLoading && !steamDetails && (
              <div className="detail-progress__empty" role="status" aria-label="Loading Steam achievements">
                <LoaderCircle size={28} className="detail-loading" aria-hidden="true" />
              </div>
            )}
            {readableSteamError && (
              <div className="detail-progress__empty" role="alert">
                <Trophy size={28} />
                <h2>Steam achievements unavailable</h2>
                <p>{readableSteamError}</p>
              </div>
            )}
            {!steamDetails && !steamDetailsLoading && !readableSteamError && (
              <div className="detail-progress__empty">
                <Trophy size={28} />
                <h2>No achievement data</h2>
                <p>
                  {!supportsSteamAchievements
                    ? "Epic achievement progress isn't available to AOG for this game yet. The Overview tab still shows its store details, screenshots and trailers."
                    : steamConnected
                      ? "Steam has not provided achievement data for this game."
                      : "Connect Steam to load your achievement progress."}
                </p>
              </div>
            )}
            {steamDetails && achievements.length === 0 && (
              <div className="detail-progress__empty">
                <Trophy size={28} />
                <h2>No achievements available</h2>
                <p>Steam hasn't published achievement details for this game. It may not support Steam achievements yet.</p>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
    <div className="detail-scrollbar" aria-hidden="true">
      <div
        className="detail-scrollbar__thumb"
        ref={detailScrollbarThumbRef}
        role="scrollbar"
        aria-label="Game page"
        aria-controls="game-detail-scroll"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={0}
        aria-valuenow={0}
        tabIndex={-1}
        onKeyDown={handleScrollbarKeyDown}
        onPointerDown={handleScrollbarPointerDown}
        onPointerMove={handleScrollbarPointerMove}
        onPointerUp={handleScrollbarPointerEnd}
        onPointerCancel={handleScrollbarPointerEnd}
      />
    </div>
    {editOpen && (
      <GameEditDialog
        game={game}
        isHidden={isHidden}
        defaults={editDefaults}
        mediaDefaults={mediaDefaults}
        initialRating={editRatingOverride}
        onClose={() => setEditOpen(false)}
        onSave={onSaveEdits}
      />
    )}
    </>
  );
}

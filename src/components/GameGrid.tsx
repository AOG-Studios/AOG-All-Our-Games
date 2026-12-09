import { ChevronDown, Clock3, Download, Gamepad2, Monitor, Play, Tag, Trophy } from "../icons";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { EpicMark } from "./Sidebar";
import { RatingStars } from "./RatingStars";
import { SteamMark } from "./SteamMark";
import { getCachedGameArtwork, getGameArtwork, isDesktop } from "../lib/desktop";
import type { Game } from "../types";

interface GameGridProps {
  games: Game[];
  density: number;
  layout: "grid" | "list";
  artworkEnabled: boolean;
  cardFields: GameCardFields;
  listFields: ListViewFields;
  listRowHeight: number;
  groupBy: GameGrouping;
  metricsByGame: Record<string, GameSortMetrics>;
  runningIds: string[];
  onSelect: (game: Game) => void;
  onLaunch: (game: Game) => void | Promise<void>;
  onRate: (game: Game, rating: number | null) => void | Promise<void>;
  onError: (message: string) => void;
}

export interface GameCardFields {
  title: boolean;
  rating: boolean;
  status: boolean;
  additionalData: boolean;
}

export interface ListViewFields {
  achievements: boolean;
  criticsRating: boolean;
  gameIcon: boolean;
  gameTime: boolean;
  genres: boolean;
  lastPlayed: boolean;
  platformIcon: boolean;
  platformName: boolean;
  rating: boolean;
  releaseDate: boolean;
  sizeOnDisk: boolean;
  status: boolean;
  tags: boolean;
}

export type GameGrouping =
  | "none"
  | "criticsRating"
  | "dateAdded"
  | "genre"
  | "installed"
  | "platform"
  | "rating"
  | "releaseDate"
  | "subscription"
  | "tags";

export interface GameSortMetrics {
  achievementPercent: number | null;
  criticScore: number | null;
  playtimeMinutes: number | null;
}

interface ArtworkSource {
  url: string;
  isIcon?: boolean;
}

function artworkSourcesFor(game: Game): ArtworkSource[] {
  const sources: ArtworkSource[] = [];
  const coverImage = game.coverImage?.trim();
  if (coverImage) sources.push({ url: coverImage });

  if (game.platform === "Steam" && game.appId?.trim()) {
    const appId = encodeURIComponent(game.appId.trim());
    const steamApp = `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}`;
    const steamLegacyApp = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}`;
    const steamCdn = `https://cdn.akamai.steamstatic.com/steam/apps/${appId}`;
    sources.push(
      { url: `${steamApp}/library_600x900.jpg` },
      { url: `${steamLegacyApp}/library_600x900.jpg` },
      { url: `${steamCdn}/library_600x900.jpg` },
    );
  }

  const seen = new Set<string>();
  return sources.filter((source) => {
    if (seen.has(source.url)) return false;
    seen.add(source.url);
    return true;
  });
}

function artworkFallbacksFor(game: Game): ArtworkSource[] {
  const fallbacks: ArtworkSource[] = [];
  const iconImage = game.iconImage?.trim();
  if (iconImage) fallbacks.push({ url: iconImage, isIcon: true });

  if (game.platform === "Steam" && game.appId?.trim()) {
    const appId = encodeURIComponent(game.appId.trim());
    fallbacks.push({
      url: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
    });
    fallbacks.push({
      url: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
    });
  }

  return fallbacks;
}

function GameListIcon({ game, artworkEnabled }: { game: Game; artworkEnabled: boolean }) {
  const sources = [
    ...(game.iconImage?.trim() ? [{ url: game.iconImage.trim(), isIcon: true }] : []),
    ...(game.coverImage?.trim() ? [{ url: game.coverImage.trim() }] : []),
    ...artworkSourcesFor(game),
  ].filter((source, index, candidates) =>
    candidates.findIndex((candidate) => candidate.url === source.url) === index,
  );
  const [sourceIndex, setSourceIndex] = useState(0);
  const [gameDbArtwork, setGameDbArtwork] = useState<string | null>(null);
  const [gameDbResolved, setGameDbResolved] = useState(false);
  const source = artworkEnabled ? sources[sourceIndex] : undefined;

  useEffect(() => {
    setSourceIndex(0);
    setGameDbArtwork(null);
    setGameDbResolved(false);
  }, [game.id, game.iconImage, game.coverImage, game.appId, game.platform]);

  useEffect(() => {
    if (!artworkEnabled || source || gameDbResolved) return;
    if (!isDesktop || !game.appId?.trim() || !["Steam", "Epic Games"].includes(game.platform)) {
      setGameDbResolved(true);
      return;
    }

    let cancelled = false;
    void getGameArtwork(game.platform, game.appId)
      .then((url) => {
        if (cancelled) return;
        setGameDbArtwork(url);
        setGameDbResolved(true);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.warn(`Could not load list artwork for ${game.title}.`, error);
        setGameDbResolved(true);
      });

    return () => {
      cancelled = true;
    };
  }, [artworkEnabled, game.appId, game.platform, game.title, gameDbResolved, source?.url]);

  const displayedSource = source ?? (gameDbResolved && gameDbArtwork ? { url: gameDbArtwork } : undefined);
  return (
    <span className="game-list__game-icon" aria-hidden="true">
      {displayedSource
        ? <img src={displayedSource.url} className={displayedSource.isIcon ? "game-list__game-icon-image--icon" : undefined} alt="" loading="lazy" decoding="async" onError={() => {
            if (source) {
              setSourceIndex((index) => Math.min(index + 1, sources.length));
            } else {
              setGameDbArtwork(null);
            }
          }} />
        : <Gamepad2 size={12} strokeWidth={1.8} />}
    </span>
  );
}

function GameArtwork({
  game,
  artworkEnabled,
  onError,
  eager,
}: {
  game: Game;
  artworkEnabled: boolean;
  onError: (message: string) => void;
  eager: boolean;
}) {
  const sources = artworkSourcesFor(game);
  const fallbacks = artworkFallbacksFor(game);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [gameDbArtwork, setGameDbArtwork] = useState<string | null>(() =>
    getCachedGameArtwork(game.platform, game.appId),
  );
  const [gameDbResolved, setGameDbResolved] = useState(false);
  const [gameDbImageFailed, setGameDbImageFailed] = useState(false);
  const [fallbackIndex, setFallbackIndex] = useState(0);
  const [loadedArtworkSource, setLoadedArtworkSource] = useState<ArtworkSource | null>(null);
  const [artworkNearViewport, setArtworkNearViewport] = useState(false);
  const artworkImageRef = useRef<HTMLImageElement>(null);
  const artworkContainerId = `game-art-${game.id}`;

  useEffect(() => {
    setSourceIndex(0);
    setGameDbArtwork(getCachedGameArtwork(game.platform, game.appId));
    setGameDbResolved(false);
    setGameDbImageFailed(false);
    setFallbackIndex(0);
    setLoadedArtworkSource(null);
  }, [game.id, game.appId, game.coverImage, game.iconImage, game.metadataEdited, game.platform]);

  const source = sources[sourceIndex];
  const hasImmediateFallback = Boolean(source || fallbacks[0]);
  useEffect(() => {
    if (!artworkEnabled) {
      setArtworkNearViewport(false);
      return;
    }

    const artworkContainer = document.getElementById(artworkContainerId);
    if (!artworkContainer || typeof IntersectionObserver === "undefined") {
      setArtworkNearViewport(true);
      return;
    }

    const observer = new IntersectionObserver(([entry]) => {
      setArtworkNearViewport(entry.isIntersecting);
    }, { rootMargin: "250px 0px" });
    observer.observe(artworkContainer);
    return () => observer.disconnect();
  }, [artworkContainerId, artworkEnabled]);

  useEffect(() => {
    if (!artworkEnabled || !artworkNearViewport || gameDbResolved) return;
    if (!isDesktop || !game.appId?.trim() || !["Steam", "Epic Games"].includes(game.platform)) {
      setGameDbResolved(true);
      return;
    }

    let cancelled = false;
    getGameArtwork(game.platform, game.appId)
      .then((url) => {
        if (cancelled) return;
        if (url) {
          setGameDbArtwork(url);
          setGameDbImageFailed(false);
        }
        setGameDbResolved(true);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.warn(`Could not load artwork for ${game.title} from GOG GamesDB.`, error);
        if (!hasImmediateFallback) {
          onError(`Could not load artwork for ${game.title}: ${error instanceof Error ? error.message : String(error)}`);
        }
        setGameDbResolved(true);
      });

    return () => {
      cancelled = true;
    };
  }, [artworkEnabled, artworkNearViewport, game.appId, game.platform, game.title, gameDbResolved, hasImmediateFallback, onError]);

  const fallback = fallbacks[fallbackIndex];
  const customCoverIsActive = Boolean(
    game.metadataEdited
      && game.coverImage?.trim()
      && source?.url === game.coverImage.trim(),
  );
  const displayedSource = (customCoverIsActive ? source : undefined)
    ?? (gameDbArtwork && !gameDbImageFailed ? { url: gameDbArtwork } : undefined)
    ?? source
    ?? fallback;
  useEffect(() => {
    const image = artworkImageRef.current;
    if (displayedSource && image?.complete && image.naturalWidth > 0) {
      setLoadedArtworkSource(displayedSource);
    }
  }, [displayedSource?.url]);
  const previousArtworkSource = loadedArtworkSource?.url !== displayedSource?.url
    ? loadedArtworkSource
    : null;
  const artworkLoading = Boolean(
    artworkEnabled && displayedSource && loadedArtworkSource?.url !== displayedSource.url,
  );
  const renderArtworkImage = artworkEnabled && (eager || artworkNearViewport);

  return (
    <>
      {renderArtworkImage && artworkLoading && (
        <span className="game-card__art-loading is-visible" aria-hidden="true" />
      )}
      {renderArtworkImage && previousArtworkSource && (
        <img
          src={previousArtworkSource.url}
          className={[
            "game-card__art-image",
            previousArtworkSource.isIcon ? "game-card__art-image--icon" : "",
            "is-loaded",
          ].filter(Boolean).join(" ")}
          alt=""
          loading="eager"
          decoding="async"
          onError={() => setLoadedArtworkSource(null)}
        />
      )}
      {renderArtworkImage && displayedSource && (
        <img
          ref={artworkImageRef}
          key={displayedSource.url}
          src={displayedSource.url}
          className={[
            "game-card__art-image",
            displayedSource.isIcon ? "game-card__art-image--icon" : "",
            loadedArtworkSource?.url === displayedSource.url ? "is-loaded" : "",
          ].filter(Boolean).join(" ")}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onLoad={() => setLoadedArtworkSource(displayedSource)}
          onError={() => {
            if (
              !customCoverIsActive
              && gameDbArtwork
              && !gameDbImageFailed
              && displayedSource.url === gameDbArtwork
            ) {
              setGameDbImageFailed(true);
            } else if (source) {
              setSourceIndex((index) => Math.min(index + 1, sources.length));
            } else {
              setFallbackIndex((index) => Math.min(index + 1, fallbacks.length));
            }
          }}
        />
      )}
      {(!artworkEnabled || !displayedSource) && (
        <span className="game-card__fallback" aria-hidden="true">
          <Gamepad2 size={28} strokeWidth={1.7} />
          <span>Artwork unavailable</span>
        </span>
      )}
    </>
  );
}

function GamePlatformMark({ platform }: { platform: string }) {
  const normalizedPlatform = platform.trim().toLowerCase();
  if (normalizedPlatform === "steam") return <SteamMark />;
  if (normalizedPlatform === "epic games" || normalizedPlatform === "epic") return <EpicMark />;
  return <Gamepad2 size={17} strokeWidth={2} aria-hidden="true" />;
}

function GamePlatformBadge({ platform }: { platform: string }) {
  const normalizedPlatform = platform.trim().toLowerCase();
  const platformClass = normalizedPlatform === "steam"
    ? "steam"
    : normalizedPlatform === "epic games" || normalizedPlatform === "epic"
      ? "epic"
      : null;
  if (!platformClass) return null;

  return (
    <span className={`game-card__platform-badge game-card__platform-badge--${platformClass}`} aria-hidden="true">
      <GamePlatformMark platform={platform} />
    </span>
  );
}

function groupLabelFor(game: Game, groupBy: GameGrouping, metrics: GameSortMetrics): string {
  switch (groupBy) {
    case "criticsRating":
      return metrics.criticScore === null ? "Not rated" : `${metrics.criticScore}/100`;
    case "dateAdded": {
      if (!game.addedAt) return "Unknown date";
      const date = new Date(game.addedAt);
      return Number.isNaN(date.getTime())
        ? "Unknown date"
        : date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    }
    case "genre":
      return game.genres[0] ?? "Uncategorized";
    case "installed":
      return game.installPath ? "Installed" : "Not installed";
    case "platform":
      return game.platform || "Unknown platform";
    case "rating":
      return game.rating == null ? "Unrated" : `${game.rating}/5`;
    case "releaseDate":
      return game.releaseDate?.match(/\b\d{4}\b/)?.[0] ?? "Unknown release date";
    case "subscription":
      return game.isSubscription ? "Subscription" : "Owned";
    case "tags":
      return game.tags.length ? [...game.tags].sort((left, right) => left.localeCompare(right)).join(", ") : "No tags";
    case "none":
      return "";
  }
}

function formatListPlaytime(minutes: number | null): string {
  if (minutes === null || minutes <= 0) return "";
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function formatListDate(value: string | null | undefined): string {
  if (!value) return "";
  const parsed = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString();
}

const emptyGameSortMetrics: GameSortMetrics = {
  achievementPercent: null,
  criticScore: null,
  playtimeMinutes: null,
};

export function GameGrid({
  games,
  density,
  layout,
  artworkEnabled,
  cardFields,
  listFields,
  listRowHeight,
  groupBy,
  metricsByGame,
  runningIds,
  onSelect,
  onLaunch,
  onRate,
  onError,
}: GameGridProps) {
  const groupedGames = groupBy === "none"
    ? null
    : games.reduce<Array<{ label: string; games: Game[] }>>((groups, game) => {
      const label = groupLabelFor(game, groupBy, metricsByGame[game.id] ?? {
        ...emptyGameSortMetrics,
      });
      const group = groups.find((candidate) => candidate.label === label);
      if (group) group.games.push(game);
      else groups.push({ label, games: [game] });
      return groups;
    }, []).sort((left, right) => left.label.localeCompare(right.label));
  const eagerArtworkGameIds = new Set(games.slice(0, 8).map((game) => game.id));

  const renderGame = (game: Game) => {
    const metrics = metricsByGame[game.id];
    return (
      <article className="game-card" key={game.id}>
        <button className="game-card__open" onClick={() => onSelect(game)} aria-label={`View ${game.title}`}>
          <span className="game-card__art" id={`game-art-${game.id}`}>
            <GameArtwork
              game={game}
              artworkEnabled={artworkEnabled}
              onError={onError}
              eager={eagerArtworkGameIds.has(game.id)}
            />
            <GamePlatformBadge platform={game.platform} />
          </span>
          <span className="game-card__title">{game.title}</span>
          <span className="game-card__platform">
            {game.platform}{cardFields.additionalData && game.genres[0] ? ` · ${game.genres[0]}` : ""}
          </span>
          {cardFields.rating && (
            <span className="game-card__extra">{game.rating == null ? "Not rated" : `Rating: ${game.rating}/5`}</span>
          )}
          {cardFields.status && (
            <span className="game-card__extra">{game.installPath ? "Installed" : "Not installed"}</span>
          )}
          {cardFields.additionalData && metrics?.criticScore != null && (
            <span className="game-card__extra">Critics: {metrics.criticScore}/100</span>
          )}
        </button>
      </article>
    );
  };

  const listColumns: Array<{
    key: string;
    label: string;
    width: string;
    enabled: boolean;
    heading: ReactNode;
  }> = [
    { key: "title", label: "Title", width: "minmax(0, 3.2fr)", enabled: true, heading: <>Title<ChevronDown size={10} /></> },
    { key: "achievements", label: "Achievements %", width: "minmax(0, .7fr)", enabled: listFields.achievements, heading: <Trophy size={12} /> },
    { key: "criticsRating", label: "Critics rating", width: "minmax(0, .8fr)", enabled: listFields.criticsRating, heading: "Critics rating" },
    { key: "gameTime", label: "Game time", width: "minmax(0, .8fr)", enabled: listFields.gameTime, heading: <Clock3 size={12} /> },
    { key: "genres", label: "Genres", width: "minmax(0, 1fr)", enabled: listFields.genres, heading: "Genres" },
    { key: "lastPlayed", label: "Last played", width: "minmax(0, 1fr)", enabled: listFields.lastPlayed, heading: "Last played" },
    { key: "rating", label: "Rating", width: "minmax(0, 1fr)", enabled: listFields.rating, heading: "Rating" },
    { key: "releaseDate", label: "Release date", width: "minmax(0, 1fr)", enabled: listFields.releaseDate, heading: "Release date" },
    { key: "tags", label: "Tags", width: "minmax(0, 1.5fr)", enabled: listFields.tags, heading: "Tags" },
    { key: "platform", label: "Platform", width: "minmax(0, .8fr)", enabled: listFields.platformIcon || listFields.platformName, heading: "Platform" },
  ];
  const visibleListColumns = listColumns.filter((column) => column.enabled);
  const listGridTemplate = visibleListColumns.map((column) => column.width).join(" ");

  const renderListGame = (game: Game) => {
    const metrics = metricsByGame[game.id] ?? emptyGameSortMetrics;
    const installed = Boolean(game.installPath);
    const isRunning = runningIds.includes(game.id);
    return (
      <div
        className="game-list__row"
        key={game.id}
        style={{ gridTemplateColumns: listGridTemplate }}
      >
        {visibleListColumns.map((column) => {
          if (column.key === "title") {
            return (
              <div className="game-list__title-cell" key={column.key}>
                <button className="game-list__title-open" onClick={() => onSelect(game)} aria-label={`View ${game.title}`}>
                  {listFields.gameIcon && <GameListIcon game={game} artworkEnabled={artworkEnabled} />}
                  <span className="game-list__title">{game.title}</span>
                </button>
                {listFields.status && (
                  <span className={`game-list__status-control${installed && isRunning ? " game-list__status-control--running" : ""}`}>
                    {installed ? (
                      <>
                        <span className="game-list__installed-icon" aria-label="Installed">
                          <Monitor size={12} />
                        </span>
                        {!isRunning && (
                          <button
                            className="game-list__play"
                            aria-label={`Play ${game.title}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              void onLaunch(game);
                            }}
                          >
                            <Play size={14} fill="currentColor" />
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        className="game-list__play game-list__install"
                        aria-label={`Install ${game.title}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void onLaunch(game);
                        }}
                      >
                        <Download size={14} />
                      </button>
                    )}
                  </span>
                )}
              </div>
            );
          }
          if (column.key === "achievements") {
            return <div className="game-list__cell" key={column.key}>{metrics.achievementPercent === null ? "" : `${Math.round(metrics.achievementPercent)}%`}</div>;
          }
          if (column.key === "criticsRating") {
            return <div className="game-list__cell" key={column.key}>{metrics.criticScore === null ? "" : `${metrics.criticScore}%`}</div>;
          }
          if (column.key === "gameTime") {
            return <div className="game-list__cell" key={column.key}>{formatListPlaytime(game.playtimeMinutes ?? metrics.playtimeMinutes)}</div>;
          }
          if (column.key === "genres") {
            return <div className="game-list__cell" key={column.key}>{game.genres.join(", ")}</div>;
          }
          if (column.key === "lastPlayed") {
            return <div className="game-list__cell" key={column.key}>{formatListDate(game.lastPlayed)}</div>;
          }
          if (column.key === "rating") {
            return (
              <RatingStars
                className={`game-list__rating${game.rating != null ? " game-list__rating--rated" : ""}`}
                key={column.key}
                label={`Rate ${game.title}`}
                value={game.rating ?? 0}
                size={15}
                onChange={(rating) => {
                  void onRate(game, game.rating === rating ? null : rating);
                }}
              />
            );
          }
          if (column.key === "releaseDate") {
            return <div className="game-list__cell" key={column.key}>{formatListDate(game.releaseDate)}</div>;
          }
          if (column.key === "tags") {
            const tags = [
              ...(game.isFavorite ? ["Bookmarks"] : []),
              ...(isRunning ? ["Now playing"] : []),
              ...game.tags,
            ];
            return (
              <div className="game-list__tags" key={column.key}>
                {tags.map((tag, index) => (
                  <span className="game-list__tag" key={`${tag}-${index}`}>
                    <Tag size={10} fill="currentColor" />{tag}
                  </span>
                ))}
              </div>
            );
          }
          return (
            <div className="game-list__platform" key={column.key}>
              {listFields.platformIcon && <GamePlatformMark platform={game.platform} />}
              {listFields.platformName && <span>{game.platform}</span>}
            </div>
          );
        })}
      </div>
    );
  };

  const classNames = [
    "game-grid",
    layout === "list" ? "game-grid--list" : "",
    cardFields.title ? "game-grid--show-title" : "",
    cardFields.rating ? "game-grid--show-rating" : "",
    cardFields.status ? "game-grid--show-status" : "",
    cardFields.additionalData ? "game-grid--show-additional-data" : "",
    groupedGames ? "game-grid--grouped" : "",
  ].filter(Boolean).join(" ");

  if (layout === "list") {
    return (
      <div
        className={classNames}
        style={{
          "--card-width": `${density}px`,
          "--list-row-height": `${listRowHeight}px`,
        } as CSSProperties & { "--card-width": string; "--list-row-height": string }}
      >
        <div
          className="game-list__header"
          style={{ gridTemplateColumns: listGridTemplate }}
        >
          {visibleListColumns.map((column) => (
            <div className={`game-list__heading game-list__heading--${column.key}`} key={column.key} aria-label={column.label}>
              {column.heading}
            </div>
          ))}
        </div>
        {groupedGames
          ? groupedGames.flatMap((group) => group.games.map(renderListGame))
          : games.map(renderListGame)}
      </div>
    );
  }

  return (
    <div
      className={classNames}
      style={{ "--card-width": `${density}px` } as CSSProperties & { "--card-width": string }}
    >
      {groupedGames
        ? groupedGames.flatMap((group) => group.games.map(renderGame))
        : games.map(renderGame)}
    </div>
  );
}

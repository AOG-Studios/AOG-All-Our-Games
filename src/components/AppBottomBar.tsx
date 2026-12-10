import { Clock3, Download, ExternalLink, Gamepad2, History, RefreshCw } from "../icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { version } from "../../package.json";
import { getCachedGameArtwork, getGameArtwork, isDesktop } from "../lib/desktop";
import { useLocalization } from "../lib/localization";
import type { Game } from "../types";

interface AppBottomBarProps {
  games: Game[];
  artworkEnabled: boolean;
  artworkSourceForGame: (game: Game) => string | null;
  onOpenGame: (game: Game) => void;
  onOpenChangelog: () => void;
  onOpenFeedback: () => void;
  updateAvailable: boolean;
  updateError: string | null;
}

function RecentGameArtwork({
  game,
  source,
  artworkEnabled,
}: {
  game: Game;
  source: string | null;
  artworkEnabled: boolean;
}) {
  const [gameDbArtwork, setGameDbArtwork] = useState<{ gameId: string; url: string | null } | null>(null);
  const [failedSource, setFailedSource] = useState<string | null>(null);

  useEffect(() => {
    setFailedSource(null);
    setGameDbArtwork(null);
    if (
      source ||
      !artworkEnabled ||
      !isDesktop ||
      game.platform !== "Epic Games" ||
      !game.appId?.trim()
    ) return;

    const cached = getCachedGameArtwork(game.platform, game.appId);
    if (cached) {
      setGameDbArtwork({ gameId: game.id, url: cached });
      return;
    }

    let active = true;
    void getGameArtwork(game.platform, game.appId)
      .then((url) => {
        if (active) setGameDbArtwork({ gameId: game.id, url });
      })
      .catch((error: unknown) => {
        if (active) console.warn(`Could not load recent artwork for ${game.title}.`, error);
      });
    return () => {
      active = false;
    };
  }, [artworkEnabled, game.appId, game.id, game.platform, game.title, source]);

  const artworkSource = artworkEnabled
    ? source ?? (gameDbArtwork?.gameId === game.id ? gameDbArtwork.url : null) ?? game.iconImage?.trim() ?? null
    : null;
  if (!artworkSource || failedSource === artworkSource) {
    return <Gamepad2 size={17} />;
  }

  return (
    <img
      src={artworkSource}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailedSource(artworkSource)}
    />
  );
}

function formatPlaytime(minutes: number | null, translate: (key: "playTimeUnavailable") => string): string {
  if (minutes === null || minutes <= 0) return translate("playTimeUnavailable");
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return hours ? `${hours}h ${remainingMinutes}m played` : `${remainingMinutes}m played`;
}

function formatLastPlayed(value: string, language: string): string {
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(language, { month: "short", day: "numeric", year: "numeric" });
}

export function AppBottomBar({
  games,
  artworkEnabled,
  artworkSourceForGame,
  onOpenGame,
  onOpenChangelog,
  onOpenFeedback,
  updateAvailable,
  updateError,
}: AppBottomBarProps) {
  const { language, translate } = useLocalization();
  const [recentOpen, setRecentOpen] = useState(false);
  const recentRef = useRef<HTMLDivElement>(null);
  const recentGames = useMemo(() => games
    .filter((game) => game.lastPlayed)
    .sort((left, right) => new Date(right.lastPlayed ?? "").getTime() - new Date(left.lastPlayed ?? "").getTime())
    .slice(0, 8), [games]);

  useEffect(() => {
    if (!recentOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !recentRef.current?.contains(event.target)) setRecentOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRecentOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [recentOpen]);

  return (
    <footer className="app-bottom-bar">
      <div className="app-bottom-bar__recent" ref={recentRef}>
        <button
          className="bottom-bar-control"
          type="button"
          aria-expanded={recentOpen}
          aria-haspopup="dialog"
          onClick={() => setRecentOpen((open) => !open)}
        >
          <History size={16} /><span>{translate("recentlyPlayed")}</span>
        </button>
        {recentOpen && (
          <section className="recent-popover" role="dialog" aria-label={translate("recentlyPlayed")}>
            <header><strong>{translate("recentlyPlayed")}</strong><span>{recentGames.length}</span></header>
            {recentGames.length ? (
              <div className="recent-popover__list">
                {recentGames.map((game) => (
                  <button
                    className="recent-popover__item"
                    key={game.id}
                    type="button"
                    onClick={() => { setRecentOpen(false); onOpenGame(game); }}
                  >
                    <span className="recent-popover__art">
                      <RecentGameArtwork
                        game={game}
                        source={artworkSourceForGame(game)}
                        artworkEnabled={artworkEnabled}
                      />
                    </span>
                    <span className="recent-popover__copy">
                      <strong title={game.title}>{game.title}</strong>
                      <span><Clock3 size={12} />{formatPlaytime(game.playtimeMinutes, translate)}</span>
                    </span>
                    <time>{formatLastPlayed(game.lastPlayed ?? "", language)}</time>
                  </button>
                ))}
              </div>
            ) : (
              <p className="recent-popover__empty">Games you play will appear here.</p>
            )}
          </section>
        )}
      </div>
      <button
        className="bottom-bar-control bottom-bar-control--downloads"
        type="button"
        disabled
        title={`${translate("downloads")} unavailable`}
        aria-label={`${translate("downloads")} unavailable`}
      >
        <Download size={16} /><span>{translate("downloads")}</span>
      </button>
      <div className="app-bottom-bar__right">
        <div className="app-bottom-bar__version-wrap">
          <button
            className="bottom-bar-control bottom-bar-control--version"
            type="button"
            onClick={onOpenChangelog}
            aria-describedby="aog-version-tooltip"
            aria-label={`AOG version ${version}. Click to view what's new.`}
          >
            <RefreshCw size={14} />
            <span>v{version}</span>
            {(updateAvailable || updateError) && (
              <span
                className={`app-bottom-bar__update-dot${updateError ? " app-bottom-bar__update-dot--error" : ""}`}
                aria-label={updateError ? "Update check failed" : "Update available"}
              />
            )}
          </button>
          <div className="app-bottom-bar__version-tooltip" id="aog-version-tooltip" role="tooltip">
            <p>You&apos;re using a preview version of AOG. You can report issues or send suggestions using the Feedback button.</p>
            <div className="app-bottom-bar__version-tooltip-divider" />
            <p>Click to view what&apos;s changed in each version.</p>
            {updateAvailable && <p className="app-bottom-bar__version-tooltip-status">An AOG update is available.</p>}
            {updateError && <p className="app-bottom-bar__version-tooltip-status app-bottom-bar__version-tooltip-status--error">{updateError}</p>}
          </div>
        </div>
        <button
          className="bottom-bar-control bottom-bar-control--feedback"
          type="button"
          onClick={onOpenFeedback}
          title={translate("shareFeedback")}
        >
          <span>{translate("shareFeedback")}</span>
          <ExternalLink size={14} />
        </button>
      </div>
    </footer>
  );
}

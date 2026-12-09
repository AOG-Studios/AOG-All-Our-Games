import { Clock3, Download, ExternalLink, Gamepad2, History, RefreshCw } from "../icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { version } from "../../package.json";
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

function RecentGameArtwork({ source }: { source: string | null }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);

  useEffect(() => {
    setFailedSource(null);
  }, [source]);

  if (!source || failedSource === source) {
    return <Gamepad2 size={17} />;
  }

  return (
    <img
      src={source}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailedSource(source)}
    />
  );
}

function formatPlaytime(minutes: number | null): string {
  if (minutes === null || minutes <= 0) return "Play time unavailable";
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return hours ? `${hours}h ${remainingMinutes}m played` : `${remainingMinutes}m played`;
}

function formatLastPlayed(value: string): string {
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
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
          <History size={16} /><span>Recent</span>
        </button>
        {recentOpen && (
          <section className="recent-popover" role="dialog" aria-label="Recently played games">
            <header><strong>Recently played</strong><span>{recentGames.length}</span></header>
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
                        source={artworkEnabled ? artworkSourceForGame(game) : null}
                      />
                    </span>
                    <span className="recent-popover__copy">
                      <strong title={game.title}>{game.title}</strong>
                      <span><Clock3 size={12} />{formatPlaytime(game.playtimeMinutes)}</span>
                    </span>
                    <time>{formatLastPlayed(game.lastPlayed ?? "")}</time>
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
        title="AOG does not currently manage game downloads."
        aria-label="Downloads unavailable"
      >
        <Download size={16} /><span>Downloads</span>
      </button>
      <div className="app-bottom-bar__right">
        <button
          className="bottom-bar-control bottom-bar-control--version"
          type="button"
          onClick={onOpenChangelog}
          title={updateError ?? (updateAvailable ? "An AOG update is available" : "What's new in AOG")}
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
        <button
          className="bottom-bar-control bottom-bar-control--feedback"
          type="button"
          onClick={onOpenFeedback}
          title="Send feedback"
        >
          <span>Feedback</span>
          <ExternalLink size={14} />
        </button>
      </div>
    </footer>
  );
}

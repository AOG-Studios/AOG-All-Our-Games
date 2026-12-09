import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import type { Game } from "../types";
import { listGames, saveGameMetadata } from "../lib/desktop";
import { GameEditDialog, type GameEditDefaults, type GameMediaDefaults } from "./GameEditDialog";

interface GameEditWindowOptions {
  isHidden: boolean;
  defaults: GameEditDefaults;
  mediaDefaults: GameMediaDefaults;
  initialRating?: number;
}

interface EditWindowRoute {
  gameId: string | null;
  options: GameEditWindowOptions | null;
  error: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isEditDefaults(value: unknown): value is GameEditDefaults {
  if (!isRecord(value)) return false;
  return (
    (typeof value.sortingTitle === "string" || value.sortingTitle === null) &&
    isStringArray(value.genres) &&
    isStringArray(value.developers) &&
    isStringArray(value.publishers) &&
    (typeof value.releaseDate === "string" || value.releaseDate === null)
  );
}

function isMediaDefaults(value: unknown): value is GameMediaDefaults {
  return isRecord(value) &&
    isStringArray(value.coverImage) &&
    isStringArray(value.backgroundImage) &&
    isStringArray(value.iconImage);
}

function readRoute(): EditWindowRoute {
  const params = new URLSearchParams(window.location.search);
  const gameId = params.get("gameId");
  const rawOptions = params.get("options");
  if (!gameId || !rawOptions) {
    return { gameId, options: null, error: "The game editor window is missing its game information." };
  }

  try {
    const parsed: unknown = JSON.parse(rawOptions);
    if (
      !isRecord(parsed) ||
      typeof parsed.isHidden !== "boolean" ||
      !isEditDefaults(parsed.defaults) ||
      !isMediaDefaults(parsed.mediaDefaults) ||
      (parsed.initialRating !== undefined &&
        (typeof parsed.initialRating !== "number" ||
          !Number.isInteger(parsed.initialRating) ||
          parsed.initialRating < 0 ||
          parsed.initialRating > 5))
    ) {
      return { gameId, options: null, error: "The game editor received invalid game information." };
    }
    return {
      gameId,
      options: {
        isHidden: parsed.isHidden,
        defaults: parsed.defaults,
        mediaDefaults: parsed.mediaDefaults,
        initialRating: typeof parsed.initialRating === "number" ? parsed.initialRating : undefined,
      },
      error: null,
    };
  } catch (reason) {
    return {
      gameId,
      options: null,
      error: `The game editor information could not be read: ${reason instanceof Error ? reason.message : String(reason)}`,
    };
  }
}

function updatedHiddenIds(gameId: string, isHidden: boolean): string[] {
  const raw = localStorage.getItem("aog-hidden-games");
  const parsed: unknown = raw ? JSON.parse(raw) : [];
  if (!isStringArray(parsed)) {
    throw new Error("The saved hidden-game list is invalid and could not be updated.");
  }
  return isHidden
    ? [...new Set([...parsed, gameId])]
    : parsed.filter((id) => id !== gameId);
}

export function GameEditWindow() {
  const [route] = useState(readRoute);
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState(route.error);

  useEffect(() => {
    document.body.classList.add("game-edit-window");
    let active = true;
    if (!route.gameId || !route.options || route.error) {
      return () => document.body.classList.remove("game-edit-window");
    }

    void listGames().then((games) => {
      if (!active) return;
      const current = games.find((item) => item.id === route.gameId);
      if (!current) {
        setError("This game is no longer in your library.");
      } else {
        setGame(current);
      }
    }).catch((reason: unknown) => {
      if (active) setError(`The game could not be loaded: ${reason instanceof Error ? reason.message : String(reason)}`);
    });

    return () => {
      active = false;
      document.body.classList.remove("game-edit-window");
    };
  }, [route.gameId, route.options, route.error]);

  const close = () => {
    void getCurrentWindow().close().catch((reason: unknown) => {
      setError(`The editor window could not be closed: ${reason instanceof Error ? reason.message : String(reason)}`);
    });
  };

  const save = async (metadata: Parameters<typeof saveGameMetadata>[0], isHidden: boolean) => {
    await saveGameMetadata(metadata);
    const hiddenIds = updatedHiddenIds(metadata.id, isHidden);
    localStorage.setItem("aog-hidden-games", JSON.stringify(hiddenIds));
    await emit("aog-game-edit-saved", { gameId: metadata.id, isHidden });
    await getCurrentWindow().close();
  };

  if (error || !route.options) {
    return (
      <main className="game-edit-window-error" role="alert">
        <p>{error ?? "The game editor could not be initialized."}</p>
        <button className="secondary-button" onClick={close}>Close</button>
      </main>
    );
  }
  if (!game) {
    return <main className="game-edit-window-loading">Loading game details…</main>;
  }

  return (
    <GameEditDialog
      game={game}
      isHidden={route.options.isHidden}
      defaults={route.options.defaults}
      mediaDefaults={route.options.mediaDefaults}
      initialRating={route.options.initialRating}
      dragHandle
      onClose={close}
      onSave={save}
    />
  );
}

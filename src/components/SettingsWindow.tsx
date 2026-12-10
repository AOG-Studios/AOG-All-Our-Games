import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { X } from "../icons";
import { useCallback, useEffect, useState } from "react";
import { SettingsDialog, type SettingsSection } from "./SettingsDialog";
import { getErrorCode, safeErrorMessage } from "../lib/errorCodes";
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
  importSteamMetadata,
  isDesktop,
  listGames,
  setAutoStart as setAutoStartInSystem,
  syncSteam,
  toggleFavorite,
} from "../lib/desktop";
import {
  applyScrollSpeed,
  readGameLaunchBehavior,
  readInterfaceNumber,
  readWindowCloseBehavior,
  readWindowMinimizeBehavior,
  type GameLaunchBehavior,
  type WindowCloseBehavior,
  type WindowMinimizeBehavior,
} from "../lib/interfaceSettings";
import { readStartingPage, type StartingPage } from "../lib/startingPage";

function storedBoolean(key: string, fallback: boolean): boolean {
  const value = localStorage.getItem(key);
  return value === null ? fallback : value === "true";
}

function initialSection(): SettingsSection {
  const value = new URLSearchParams(window.location.search).get("section");
  return value === "integrations" || value === "features" || value === "interface" ? value : "general";
}

export function SettingsWindow() {
  const [section] = useState(initialSection);
  const [scanOnStartup, setScanOnStartup] = useState(() => storedBoolean("aog-scan-startup", true));
  const [autoStart, setAutoStart] = useState(() => storedBoolean("aog-auto-start", false));
  const [startingPage, setStartingPage] = useState<StartingPage>(readStartingPage);
  const [closeEpicOnGameClose, setCloseEpicOnGameClose] = useState(() => storedBoolean("aog-close-epic-on-game-close", false));
  const [closeSteamOnGameClose, setCloseSteamOnGameClose] = useState(() => storedBoolean("aog-close-steam-on-game-close", false));
  const [showSteamSubscriptions, setShowSteamSubscriptions] = useState(() => storedBoolean("aog-show-steam-subscriptions", true));
  const [showFriendsSidebar, setShowFriendsSidebar] = useState(() => storedBoolean("aog-show-friends-sidebar", true));
  const [scrollSpeed, setScrollSpeed] = useState(() => readInterfaceNumber("aog-scroll-speed", 1.5, 0.5, 3));
  const [uiZoom, setUiZoom] = useState(() => readInterfaceNumber("aog-ui-zoom", 100, 80, 120));
  const [windowMinimizeBehavior, setWindowMinimizeBehavior] = useState<WindowMinimizeBehavior>(readWindowMinimizeBehavior);
  const [windowCloseBehavior, setWindowCloseBehavior] = useState<WindowCloseBehavior>(readWindowCloseBehavior);
  const [gameLaunchBehavior, setGameLaunchBehavior] = useState<GameLaunchBehavior>(readGameLaunchBehavior);
  const [favoriteGameIds, setFavoriteGameIds] = useState<string[]>([]);
  const [steamAccountId, setSteamAccountId] = useState<string | null>(null);
  const [steamAccountName, setSteamAccountName] = useState<string | null>(null);
  const [epicAccountId, setEpicAccountId] = useState<string | null>(null);
  const [epicAccountName, setEpicAccountName] = useState<string | null>(null);
  const [epicLegendaryAvailable, setEpicLegendaryAvailable] = useState(false);
  const [errorMessage, setErrorMessageValue] = useState("");
  const setErrorMessage = (message: string) => {
    const detail = safeErrorMessage(message);
    setErrorMessageValue(detail ? `Error ${getErrorCode(detail)}: ${detail}` : "");
  };

  const refreshIntegrationState = useCallback(async () => {
    const [accountId, accountName, epicId, epicName, legendaryAvailable] = await Promise.all([
      getSteamAccountId(),
      getSteamAccountName(),
      getEpicAccountId(),
      getEpicAccountName(),
      isEpicAccountConfigured(),
    ]);
    setSteamAccountId(accountId);
    setSteamAccountName(accountName);
    setEpicAccountId(epicId);
    setEpicAccountName(epicName);
    setEpicLegendaryAvailable(legendaryAvailable);
  }, []);

  useEffect(() => {
    let active = true;
    void refreshIntegrationState().catch((error: unknown) => {
      if (active) setErrorMessage(error instanceof Error ? error.message : String(error));
    });
    return () => {
      active = false;
    };
  }, [refreshIntegrationState]);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen("steam-account-connected", () => {
      void refreshIntegrationState().catch((error: unknown) => {
        if (active) setErrorMessage(error instanceof Error ? error.message : String(error));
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
  }, [refreshIntegrationState]);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    void listGames().then((games) => {
      if (active) setFavoriteGameIds(games.filter((game) => game.isFavorite).map((game) => game.id));
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Bookmarks could not be read: ${error instanceof Error ? error.message : String(error)}`);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => applyScrollSpeed(scrollSpeed), [scrollSpeed]);

  useEffect(() => {
    let active = true;
    void getAutoStart().then((enabled) => {
      if (!active) return;
      setAutoStart(enabled);
      localStorage.setItem("aog-auto-start", String(enabled));
    }).catch((error: unknown) => {
      if (active) setErrorMessage(`Auto-start setting could not be read: ${String(error)}`);
    });
    return () => {
      active = false;
    };
  }, []);

  const persist = async (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
      await emit("aog-settings-changed", { key, value });
    } catch (error) {
      setErrorMessage(`Could not save setting: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const importBookmarks = async (bookmarkIds: string[]) => {
    const games = await listGames();
    const wanted = new Set(bookmarkIds);
    try {
      for (const game of games) {
        const favorite = wanted.has(game.id);
        if (game.isFavorite !== favorite) await toggleFavorite(game.id, favorite);
      }
    } catch (error) {
      const refreshed = await listGames();
      setFavoriteGameIds(refreshed.filter((game) => game.isFavorite).map((game) => game.id));
      await persist("aog-bookmarks-imported", String(Date.now()));
      throw error;
    }

    const importedIds = games.filter((game) => wanted.has(game.id)).map((game) => game.id);
    setFavoriteGameIds(importedIds);
    await persist("aog-bookmarks-imported", String(Date.now()));
    return importedIds.length;
  };

  const close = () => {
    void getCurrentWindow().close().catch((error: unknown) => {
      setErrorMessage(`Could not close settings: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  const connect = async () => {
    try {
      const count = await connectSteam();
      await refreshIntegrationState();
      return count;
    } catch (error) {
      await refreshIntegrationState().catch((refreshError: unknown) => {
        setErrorMessage(`Steam account status could not be refreshed: ${safeErrorMessage(refreshError)}`);
      });
      throw error;
    }
  };

  const disconnect = async () => {
    await disconnectSteam();
    await refreshIntegrationState();
  };

  const connectEpicAccount = async () => {
    try {
      const count = await connectEpic();
      await refreshIntegrationState();
      return count;
    } catch (error) {
      await refreshIntegrationState().catch((refreshError: unknown) => {
        setErrorMessage(`Epic account status could not be refreshed: ${refreshError instanceof Error ? refreshError.message : String(refreshError)}`);
      });
      throw error;
    }
  };

  const disconnectEpicAccount = async () => {
    await disconnectEpic();
    await refreshIntegrationState();
  };

  const importMetadata = async () => {
    const result = await importSteamMetadata();
    let hiddenIds: string[] = [];
    const saved = localStorage.getItem("aog-hidden-games");
    if (saved) {
      try {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.every((id) => typeof id === "string")) hiddenIds = parsed;
        else throw new Error("The saved hidden-game list has an invalid format.");
      } catch (error) {
        throw new Error(`Could not read the saved hidden-game list: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const nextHiddenIds = [...new Set([...hiddenIds, ...result.hiddenGameIds])];
    const value = JSON.stringify(nextHiddenIds);
    localStorage.setItem("aog-hidden-games", value);
    await emit("aog-settings-changed", { key: "aog-hidden-games", value });
    return `Imported metadata for ${result.gamesUpdated} games: ${result.tagsImported} tags, ${result.favoritesImported} bookmarks, and ${result.hiddenGameIds.length} hidden games.`;
  };

  const refreshSubscriptions = async (value: boolean) => {
    setShowSteamSubscriptions(value);
    await persist("aog-show-steam-subscriptions", String(value));
    if (value && steamAccountId) {
      try {
        await syncSteam();
      } catch (error) {
        setErrorMessage(`Steam subscriptions could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  const changeAutoStart = async (value: boolean) => {
    try {
      await setAutoStartInSystem(value);
      setAutoStart(value);
      await persist("aog-auto-start", String(value));
    } catch (error) {
      setErrorMessage(`Could not update Windows startup behavior: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <div className="settings-window-shell">
      {errorMessage && (
        <div className="settings-error-notification" role="alert">
          <strong>{errorMessage}</strong>
          <button onClick={() => setErrorMessage("")} aria-label="Dismiss message"><X size={14} /></button>
        </div>
      )}
      <SettingsDialog
        initialSection={section}
        standalone
        onError={setErrorMessage}
        onStartDragging={() => {
          void getCurrentWindow().startDragging().catch((error: unknown) => setErrorMessage(error instanceof Error ? error.message : String(error)));
        }}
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
        favoriteGameIds={favoriteGameIds}
        onScanOnStartupChange={(value) => { setScanOnStartup(value); void persist("aog-scan-startup", String(value)); }}
        onAutoStartChange={changeAutoStart}
        onStartingPageChange={(value) => { setStartingPage(value); void persist("aog-starting-page", value); }}
        onCloseEpicOnGameCloseChange={(value) => { setCloseEpicOnGameClose(value); void persist("aog-close-epic-on-game-close", String(value)); }}
        onCloseSteamOnGameCloseChange={(value) => { setCloseSteamOnGameClose(value); void persist("aog-close-steam-on-game-close", String(value)); }}
        onShowSteamSubscriptionsChange={(value) => { void refreshSubscriptions(value); }}
        onShowFriendsSidebarChange={(value) => { setShowFriendsSidebar(value); void persist("aog-show-friends-sidebar", String(value)); }}
        onScrollSpeedChange={(value) => { setScrollSpeed(value); void persist("aog-scroll-speed", String(value)); }}
        onUiZoomChange={(value) => { setUiZoom(value); void persist("aog-ui-zoom", String(value)); }}
        onWindowMinimizeBehaviorChange={(value) => { setWindowMinimizeBehavior(value); void persist("aog-window-minimize-behavior", value); }}
        onWindowCloseBehaviorChange={(value) => { setWindowCloseBehavior(value); void persist("aog-window-close-behavior", value); }}
        onGameLaunchBehaviorChange={(value) => { setGameLaunchBehavior(value); void persist("aog-game-launch-behavior", value); }}
        onImportBookmarks={importBookmarks}
        onImportSteamMetadata={importMetadata}
        onClose={close}
        onSteamConnect={connect}
        onSteamDisconnect={disconnect}
        onEpicConnect={connectEpicAccount}
        onEpicDisconnect={disconnectEpicAccount}
      />
    </div>
  );
}

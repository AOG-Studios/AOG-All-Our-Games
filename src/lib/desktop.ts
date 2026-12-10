import { invoke, isTauri } from "@tauri-apps/api/core";
import type { EpicGameDetails, Game, GameMetadata, ScanSummary, SteamFriendPresence, SteamGameDetails, SteamMetadataImportSummary, UpdateInfo } from "../types";

export const isDesktop = isTauri();

const gameArtworkRequests = new Map<string, Promise<string | null>>();
const gameArtworkStoragePrefix = "aog-game-artwork:";

export async function listGames(): Promise<Game[]> {
  return invoke<Game[]>("list_games");
}

export function getCachedGameArtwork(platform: string, appId: string | null): string | null {
  const normalizedAppId = appId?.trim();
  if (!normalizedAppId) return null;

  const key = `${gameArtworkStoragePrefix}${JSON.stringify([platform, normalizedAppId])}`;
  try {
    const url = localStorage.getItem(key);
    return url?.startsWith("https://images.gog.com/") ? url : null;
  } catch (error) {
    console.warn("Could not read the cached GOG artwork URL.", error);
    return null;
  }
}

export function getGameArtwork(platform: string, appId: string): Promise<string | null> {
  const normalizedAppId = appId.trim();
  if (!normalizedAppId) return Promise.resolve(null);

  const key = JSON.stringify([platform, normalizedAppId]);
  const existing = gameArtworkRequests.get(key);
  if (existing) return existing;

  const request = invoke<string | null>("game_artwork", { platform, appId: normalizedAppId })
    .then((url) => {
      if (url) {
        const storageKey = `${gameArtworkStoragePrefix}${key}`;
        try {
          localStorage.setItem(storageKey, url);
        } catch (error) {
          console.warn("Could not persist the GOG artwork URL cache.", error);
        }
      }
      return url;
    })
    .catch((error: unknown) => {
      gameArtworkRequests.delete(key);
      throw error;
    });
  gameArtworkRequests.set(key, request);
  return request;
}

export async function scanLibrary(): Promise<ScanSummary> {
  return invoke<ScanSummary>("scan_library");
}

export async function toggleFavorite(id: string, favorite: boolean): Promise<void> {
  await invoke("set_favorite", { id, favorite });
}

export async function saveGameMetadata(metadata: GameMetadata): Promise<void> {
  await invoke("update_game_metadata", { metadata });
}

export async function launchGame(id: string, closeClientOnExit: boolean): Promise<void> {
  await invoke("launch_game", { id, closeClientOnExit });
}

export async function uninstallGame(id: string): Promise<void> {
  await invoke("uninstall_game", { id });
}

export async function isGameRunning(id: string): Promise<boolean> {
  return invoke<boolean>("is_game_running", { id });
}

export async function openGameFolder(id: string): Promise<void> {
  await invoke("open_game_folder", { id });
}

export async function openLibraryFolder(): Promise<void> {
  await invoke("open_library_folder");
}

export async function openAogWebsite(): Promise<void> {
  await invoke("open_aog_website");
}

export async function openAogFeedback(): Promise<void> {
  await invoke("open_aog_feedback");
}

export async function checkForAogUpdates(): Promise<UpdateInfo> {
  return invoke<UpdateInfo>("check_for_updates");
}

export async function installAogUpdate(version: string): Promise<void> {
  await invoke("install_update", { version });
}

export async function openStoreInBrowser(store: "epic" | "gog" | "amazon"): Promise<void> {
  await invoke("open_store_in_browser", { store });
}

export async function openSteamStorePage(appId: string): Promise<void> {
  await invoke("open_steam_store_page", { appId });
}

export async function openPrivacyPolicy(): Promise<void> {
  await invoke("open_privacy_policy");
}

export async function getAutoStart(): Promise<boolean> {
  return invoke<boolean>("get_auto_start");
}

export async function setAutoStart(enabled: boolean): Promise<void> {
  await invoke("set_auto_start", { enabled });
}

export async function getDetectedLaunchers(): Promise<string[]> {
  return invoke<string[]>("detected_launchers");
}

export async function getSteamAccountId(): Promise<string | null> {
  return invoke<string | null>("steam_account_status");
}

export async function getSteamAccountName(): Promise<string | null> {
  return invoke<string | null>("steam_account_name");
}

export async function isEpicAccountConfigured(): Promise<boolean> {
  return invoke<boolean>("epic_account_configured");
}

export async function getEpicAccountId(): Promise<string | null> {
  return invoke<string | null>("epic_account_status");
}

export async function getEpicAccountName(): Promise<string | null> {
  return invoke<string | null>("epic_account_name");
}

export async function getSteamGameDetails(id: string): Promise<SteamGameDetails> {
  return invoke<SteamGameDetails>("steam_game_details", { id });
}

export async function getEpicGameDetails(id: string): Promise<EpicGameDetails | null> {
  return invoke<EpicGameDetails | null>("epic_game_details", { id });
}

export async function getSteamFriends(): Promise<SteamFriendPresence[]> {
  return invoke<SteamFriendPresence[]>("steam_friends");
}

export async function connectSteam(): Promise<number> {
  return invoke<number>("connect_steam");
}

export async function syncSteam(): Promise<number> {
  return invoke<number>("sync_steam");
}

export async function disconnectSteam(): Promise<void> {
  await invoke("disconnect_steam");
}

export async function connectEpic(): Promise<number> {
  return invoke<number>("connect_epic");
}

export async function syncEpic(): Promise<number> {
  return invoke<number>("sync_epic");
}

export async function disconnectEpic(): Promise<void> {
  await invoke("disconnect_epic");
}

export async function importSteamMetadata(): Promise<SteamMetadataImportSummary> {
  return invoke<SteamMetadataImportSummary>("import_steam_metadata");
}


import type { LibraryView } from "../types";

export const STARTING_PAGE_OPTIONS = [
  { value: "continue-previous", label: "Continue previous session" },
  { value: "discover", label: "Discover" },
  { value: "recent", label: "Recent" },
  { value: "owned", label: "Library" },
  { value: "bookmarks", label: "Bookmarks" },
  { value: "installed", label: "Installed" },
  { value: "epic", label: "Epic Games" },
  { value: "steam", label: "Steam" },
] as const;

export type StartingPage = (typeof STARTING_PAGE_OPTIONS)[number]["value"];

export function isStartingPage(value: string): value is StartingPage {
  return STARTING_PAGE_OPTIONS.some((option) => option.value === value);
}

export function readStartingPage(): StartingPage {
  try {
    const value = localStorage.getItem("aog-starting-page");
    return value && isStartingPage(value) ? value : "discover";
  } catch (error) {
    console.warn(`Could not read the starting page setting: ${String(error)}`);
    return "discover";
  }
}

export function initialLibraryView(startingPage: StartingPage): LibraryView {
  switch (startingPage) {
    case "continue-previous": {
      try {
        const lastView = localStorage.getItem("aog-last-view");
        if (
          lastView === "Discover" ||
          lastView === "All Games" ||
          lastView === "Recently Played" ||
          lastView === "Favorites" ||
          lastView === "Installed Games" ||
          lastView === "Epic Games" ||
          lastView === "Steam"
        ) {
          return lastView;
        }
      } catch (error) {
        console.warn(`Could not restore the previous library view: ${String(error)}`);
      }
      return "All Games";
    }
    case "recent":
      return "Recently Played";
    case "bookmarks":
      return "Favorites";
    case "installed":
      return "Installed Games";
    case "epic":
      return "Epic Games";
    case "steam":
      return "Steam";
    case "owned":
      return "All Games";
    case "discover":
      return "Discover";
  }
}

import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { GameEditWindow } from "./components/GameEditWindow";
import { SettingsWindow } from "./components/SettingsWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { LocalizationProvider } from "./lib/localization";
import "./styles.css";

const windowMode = new URLSearchParams(window.location.search).get("window");
if (windowMode === "game-edit") document.body.classList.add("game-edit-window");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LocalizationProvider>
      {windowMode === "settings"
        ? <SettingsWindow />
        : windowMode === "game-edit"
          ? <GameEditWindow />
          : windowMode === "steam-consent"
            ? <LegacySteamConsentWindow />
          : <App />}
    </LocalizationProvider>
  </React.StrictMode>,
);

function LegacySteamConsentWindow() {
  const closeStarted = React.useRef(false);

  React.useEffect(() => {
    if (closeStarted.current) return;
    closeStarted.current = true;
    void getCurrentWindow().close().catch((error: unknown) => {
      console.error("Could not close the old Steam consent window:", error);
    });
  }, []);

  return null;
}

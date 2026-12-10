import { ChevronLeft, ChevronRight, Copy, Minus, Square, X } from "../icons";
import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { WindowMinimizeBehavior } from "../lib/interfaceSettings";

interface WindowControlsProps {
  onError: (message: string) => void;
  friendsOpen: boolean;
  onToggleFriends: () => void;
  showFriendsSidebar: boolean;
  minimizeBehavior: WindowMinimizeBehavior;
}

interface SteamFriendsToggleProps {
  open: boolean;
  onToggle: () => void;
  className?: string;
}

export function SteamFriendsToggle({ open, onToggle, className }: SteamFriendsToggleProps) {
  return (
    <button
      className={`window-controls__friends${className ? ` ${className}` : ""}`}
      onClick={onToggle}
      aria-label={open ? "Close Steam friends" : "Open Steam friends"}
      aria-expanded={open}
    >
      {open ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
    </button>
  );
}

export function WindowControls({ onError, friendsOpen, onToggleFriends, showFriendsSidebar, minimizeBehavior }: WindowControlsProps) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    void getCurrentWindow().isMaximized().then((value) => {
      if (active) setMaximized(value);
    }).catch((error: unknown) => {
      if (active) onError(`Could not read the window state: ${String(error)}`);
    });
    return () => { active = false; };
  }, [onError]);

  const minimize = async () => {
    try {
      const currentWindow = getCurrentWindow();
      if (minimizeBehavior === "tray") {
        await currentWindow.hide();
      } else {
        await currentWindow.minimize();
      }
    } catch (error) {
      onError(`Could not minimize the window${minimizeBehavior === "tray" ? " to the system tray" : ""}: ${String(error)}`);
    }
  };

  const toggleMaximize = async () => {
    try {
      const currentWindow = getCurrentWindow();
      await currentWindow.toggleMaximize();
      setMaximized(await currentWindow.isMaximized());
    } catch (error) {
      onError(`Could not change the window size: ${String(error)}`);
    }
  };

  const close = async () => {
    try {
      await getCurrentWindow().close();
    } catch (error) {
      onError(`Could not close the window: ${String(error)}`);
    }
  };

  return (
    <div className="window-controls" data-tauri-drag-region={false}>
      {showFriendsSidebar && <SteamFriendsToggle open={friendsOpen} onToggle={onToggleFriends} />}
      <button onClick={() => void minimize()} aria-label="Minimize">
        <Minus size={16} strokeWidth={1} />
      </button>
      <button onClick={() => void toggleMaximize()} aria-label={maximized ? "Restore window" : "Maximize window"}>
        {maximized ? <Copy size={14} strokeWidth={1} /> : <Square size={14} strokeWidth={1} />}
      </button>
      <button className="window-controls__close" onClick={() => void close()} aria-label="Close">
        <X size={20} strokeWidth={1} />
      </button>
    </div>
  );
}

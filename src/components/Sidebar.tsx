import {
  Bell,
  Bookmark,
  CalendarDays,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  EpicLogo,
  Grid2X2,
  PanelsTopLeft,
  ShoppingBag,
  Search,
  SteamLogo,
  X,
} from "../icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { ErrorNotification, Game, LibraryView } from "../types";
import { useLocalization } from "../lib/localization";

const aogLogo = new URL("../../src-tauri/icons/aog.svg", import.meta.url).href;

interface SidebarProps {
  onWindowDrag: (event: MouseEvent<HTMLElement>) => void;
  activeView: LibraryView;
  selectedGameId: string | null;
  favoriteGames: Game[];
  notifications: ErrorNotification[];
  onNavigate: (view: LibraryView) => void;
  onOpenGame: (game: Game) => void;
  onDeleteBookmark: (game: Game) => Promise<boolean>;
  onError: (message: string) => void;
  onSearch: () => void;
  onOpenSettings: () => void;
  onSyncIntegrations: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onCheckUpdates: () => void;
  onOpenChangelog: () => void;
  onOpenFeedback: () => void;
  onOpenExternal: () => void;
  onExit: () => void;
  onOverlayOpenChange: (open: boolean) => void;
  onDismissNotification: (id: string) => void;
  onDismissAllNotifications: () => void;
  ownedCount: number;
  installedCount: number;
  showFriendsSidebar: boolean;
}

interface BookmarkPreferences {
  names: Record<string, string>;
  order: string[];
}

interface BookmarkPreferencesRead {
  preferences: BookmarkPreferences;
  error: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readBookmarkPreferences(): BookmarkPreferencesRead {
  try {
    const stored = localStorage.getItem("aog-bookmark-preferences");
    if (!stored) return { preferences: { names: {}, order: [] }, error: null };
    const value: unknown = JSON.parse(stored);
    if (!isRecord(value)) throw new Error("Saved bookmark preferences are invalid.");

    const names: Record<string, string> = {};
    if (isRecord(value.names)) {
      for (const [id, name] of Object.entries(value.names)) {
        if (typeof name === "string" && name.trim()) names[id] = name;
      }
    }

    const order = Array.isArray(value.order)
      ? value.order.filter((id): id is string => typeof id === "string")
      : [];
    return { preferences: { names, order }, error: null };
  } catch (error) {
    return {
      preferences: { names: {}, order: [] },
      error: `Could not read bookmark preferences: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export function Sidebar({
  onWindowDrag,
  activeView,
  selectedGameId,
  favoriteGames,
  notifications,
  onNavigate,
  onOpenGame,
  onDeleteBookmark,
  onError,
  onSearch,
  onOpenSettings,
  onSyncIntegrations,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onCheckUpdates,
  onOpenChangelog,
  onOpenFeedback,
  onOpenExternal,
  onExit,
  onOverlayOpenChange,
  onDismissNotification,
  onDismissAllNotifications,
  ownedCount,
  installedCount,
  showFriendsSidebar,
}: SidebarProps) {
  const { translate } = useLocalization();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [bookmarkPreferencesRead] = useState(readBookmarkPreferences);
  const [bookmarkPreferences, setBookmarkPreferences] = useState(bookmarkPreferencesRead.preferences);
  const [bookmarkContextMenu, setBookmarkContextMenu] = useState<{ gameId: string; x: number; y: number } | null>(null);
  const [renamingBookmarkId, setRenamingBookmarkId] = useState<string | null>(null);
  const [bookmarkNameDraft, setBookmarkNameDraft] = useState("");
  const notificationsRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const bookmarkMenuRef = useRef<HTMLDivElement>(null);
  const bookmarkNameInputRef = useRef<HTMLInputElement>(null);
  const [activePill, setActivePill] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const cancelRenameOnBlur = useRef(false);
  const primaryNav = activeView === "Discover" ? "discover" : "library";
  const orderedFavoriteGames = useMemo(() => {
    const orderById = new Map(bookmarkPreferences.order.map((id, index) => [id, index]));
    return [...favoriteGames].sort((left, right) => {
      const leftOrder = orderById.get(left.id);
      const rightOrder = orderById.get(right.id);
      if (leftOrder !== undefined && rightOrder !== undefined) return leftOrder - rightOrder;
      if (leftOrder !== undefined) return -1;
      if (rightOrder !== undefined) return 1;
      return left.title.localeCompare(right.title);
    });
  }, [favoriteGames, bookmarkPreferences.order]);
  const selectedBookmarkActive = selectedGameId !== null &&
    orderedFavoriteGames.some((game) => game.id === selectedGameId);
  const showLibraryAmbient = selectedGameId === null &&
    (activeView === "All Games" || activeView === "Installed Games");
  const contextGame = bookmarkContextMenu
    ? orderedFavoriteGames.find((game) => game.id === bookmarkContextMenu.gameId) ?? null
    : null;
  const contextGameIndex = contextGame
    ? orderedFavoriteGames.findIndex((game) => game.id === contextGame.id)
    : -1;

  useLayoutEffect(() => {
    const scroll = sidebarScrollRef.current;
    if (!scroll) {
      setActivePill(null);
      return;
    }

    const updatePosition = () => {
      const primaryTab = scroll.querySelector<HTMLButtonElement>(`[data-primary-nav="${primaryNav}"]`);
      const primaryTabRect = primaryTab?.getBoundingClientRect();
      const tab = primaryTabRect?.width && primaryTabRect.height
        ? primaryTab
        : scroll.querySelector<HTMLButtonElement>('[data-primary-nav="library"]');
      if (!tab) {
        setActivePill(null);
        return;
      }
      const containerRect = scroll.getBoundingClientRect();
      const tabRect = tab.getBoundingClientRect();
      if (!tabRect.width || !tabRect.height) {
        setActivePill(null);
        return;
      }
      setActivePill({
        left: tabRect.left - containerRect.left,
        top: tabRect.top - containerRect.top,
        width: tabRect.width,
        height: tabRect.height,
      });
    };

    updatePosition();
    const observer = new ResizeObserver(updatePosition);
    observer.observe(scroll);
    const primaryTab = scroll.querySelector<HTMLButtonElement>(`[data-primary-nav="${primaryNav}"]`);
    const libraryTab = scroll.querySelector<HTMLButtonElement>('[data-primary-nav="library"]');
    if (primaryTab) observer.observe(primaryTab);
    if (libraryTab) observer.observe(libraryTab);
    window.addEventListener("resize", updatePosition);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updatePosition);
    };
  }, [ownedCount, primaryNav]);

  const saveBookmarkPreferences = (next: BookmarkPreferences) => {
    try {
      localStorage.setItem("aog-bookmark-preferences", JSON.stringify(next));
      setBookmarkPreferences(next);
    } catch (error) {
      onError(`Could not save bookmark preferences: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const startBookmarkRename = (game: Game) => {
    cancelRenameOnBlur.current = false;
    setBookmarkNameDraft(bookmarkPreferences.names[game.id] ?? game.title);
    setRenamingBookmarkId(game.id);
    setBookmarkContextMenu(null);
  };

  const finishBookmarkRename = () => {
    const game = favoriteGames.find((item) => item.id === renamingBookmarkId);
    if (!game) {
      setRenamingBookmarkId(null);
      return;
    }

    const name = bookmarkNameDraft.trim();
    const names = { ...bookmarkPreferences.names };
    if (!name || name === game.title) {
      delete names[game.id];
    } else {
      names[game.id] = name;
    }
    saveBookmarkPreferences({ ...bookmarkPreferences, names });
    setRenamingBookmarkId(null);
  };

  const deleteBookmark = async (game: Game) => {
    setBookmarkContextMenu(null);
    if (!await onDeleteBookmark(game)) return;

    const names = { ...bookmarkPreferences.names };
    delete names[game.id];
    saveBookmarkPreferences({
      names,
      order: bookmarkPreferences.order.filter((id) => id !== game.id),
    });
  };

  const moveBookmark = (gameId: string, offset: -1 | 1) => {
    const order = orderedFavoriteGames.map((game) => game.id);
    const index = order.indexOf(gameId);
    const targetIndex = index + offset;
    if (index < 0 || targetIndex < 0 || targetIndex >= order.length) return;
    [order[index], order[targetIndex]] = [order[targetIndex], order[index]];
    saveBookmarkPreferences({ ...bookmarkPreferences, order });
    setBookmarkContextMenu(null);
  };

  useEffect(() => {
    if (bookmarkPreferencesRead.error) onError(bookmarkPreferencesRead.error);
  }, [bookmarkPreferencesRead.error, onError]);

  useEffect(() => {
    if (!notificationsOpen && !settingsMenuOpen && !bookmarkContextMenu) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!notificationsRef.current?.contains(event.target)) {
        setNotificationsOpen(false);
      }
      if (!settingsRef.current?.contains(event.target)) setSettingsMenuOpen(false);
      if (!bookmarkMenuRef.current?.contains(event.target)) setBookmarkContextMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setNotificationsOpen(false);
        setSettingsMenuOpen(false);
        setBookmarkContextMenu(null);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [notificationsOpen, settingsMenuOpen, bookmarkContextMenu]);

  useEffect(() => {
    if (!renamingBookmarkId) return;
    bookmarkNameInputRef.current?.focus();
    bookmarkNameInputRef.current?.select();
  }, [renamingBookmarkId]);

  useEffect(() => {
    onOverlayOpenChange(
      notificationsOpen ||
      settingsMenuOpen ||
      bookmarkContextMenu !== null ||
      renamingBookmarkId !== null,
    );
  }, [
    bookmarkContextMenu,
    notificationsOpen,
    onOverlayOpenChange,
    renamingBookmarkId,
    settingsMenuOpen,
  ]);

  return (
    <aside
      className={`sidebar${showLibraryAmbient ? " sidebar--library-ambient" : ""}${showFriendsSidebar ? "" : " sidebar--friends-hidden"}`}
      onMouseDown={onWindowDrag}
    >
      <div className="sidebar__brand-row">
        <div className="sidebar__settings-wrap" ref={settingsRef}>
          <button
            className="sidebar__brand"
            onClick={() => { setSettingsMenuOpen((open) => !open); setNotificationsOpen(false); }}
            aria-label="AOG menu"
            aria-haspopup="menu"
            aria-expanded={settingsMenuOpen}
            title="AOG menu"
          >
            <img className="sidebar__brand-logo" src={aogLogo} alt="" draggable={false} />
          </button>
          {settingsMenuOpen && (
            <div className="sidebar__settings-menu" role="menu" aria-label={translate("settings")}>
              <button role="menuitem" onClick={() => { onSyncIntegrations(); setSettingsMenuOpen(false); }}>Sync integrations</button>
              <div className="sidebar__menu-divider" />
              <button role="menuitem" onClick={() => { onOpenSettings(); setSettingsMenuOpen(false); }}>{translate("settings")}</button>
              <button role="menuitem" onClick={() => { onOpenFeedback(); setSettingsMenuOpen(false); }}>{translate("shareFeedback")} <ExternalLink size={13} className="sidebar__external" /></button>
              <button role="menuitem" onClick={() => { onOpenExternal(); setSettingsMenuOpen(false); }}>Get support <ExternalLink size={13} className="sidebar__external" /></button>
              <div className="sidebar__menu-divider" />
              <button role="menuitem" onClick={() => { onOpenChangelog(); setSettingsMenuOpen(false); }}>{translate("whatsNew")}</button>
              <div className="sidebar__menu-divider" />
              <button role="menuitem" onClick={() => { onCheckUpdates(); setSettingsMenuOpen(false); }}>Check for updates</button>
              <div className="sidebar__menu-divider" />
              <button role="menuitem" onClick={() => { onOpenExternal(); setSettingsMenuOpen(false); }}>Legal &amp; privacy <ExternalLink size={13} className="sidebar__external" /></button>
              <button role="menuitem" onClick={() => { onExit(); setSettingsMenuOpen(false); }}>Exit</button>
            </div>
          )}
        </div>
        <div className="sidebar__history" role="group" aria-label="Page history">
          <button type="button" aria-label="Back" title="Back" disabled={!canGoBack} onClick={onBack}>
            <ArrowLeft size={18} />
          </button>
          <button type="button" aria-label="Forward" title="Forward" disabled={!canGoForward} onClick={onForward}>
            <ArrowRight size={18} />
          </button>
        </div>
        <div className="sidebar__header-actions">
          <div className="sidebar__notification-wrap" ref={notificationsRef}>
            <button
              className="sidebar__notification"
              onClick={() => setNotificationsOpen((open) => !open)}
              aria-label={translate("notifications")}
              aria-expanded={notificationsOpen}
            >
              <Bell size={17} strokeWidth={1.8} />
              {notifications.length > 0 && <span className="sidebar__notification-dot" />}
            </button>
            {notificationsOpen && (
              <div className="sidebar__notification-panel" role="status">
                <div className="sidebar__notification-heading">
                  <strong>{translate("notifications")}</strong>
                  <button disabled={!notifications.length} onClick={() => { onDismissAllNotifications(); setNotificationsOpen(false); }}>Clear all</button>
                </div>
                {notifications.length ? (
                  <div className="sidebar__notification-list" role="list">
                    {notifications.map((notification) => (
                      <article className="sidebar__notification-item" key={notification.id} role="listitem">
                        <div className="sidebar__notification-item-content">
                          <strong>Error {notification.code}</strong>
                          <time dateTime={new Date(notification.createdAt).toISOString()}>
                            {new Date(notification.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </time>
                          <span className="sidebar__notification-detail">{notification.message}</span>
                        </div>
                        <button
                          className="sidebar__notification-dismiss"
                          aria-label={`Dismiss Error ${notification.code}`}
                          onClick={() => onDismissNotification(notification.id)}
                        >
                          <X size={14} />
                        </button>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="sidebar__notification-empty">
                    <Bell size={22} strokeWidth={1.5} />
                    <strong>Your notification center</strong>
                    <p>New notifications will appear here.</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="sidebar__scroll" ref={sidebarScrollRef}>
        <div className="sidebar__section">
          <div className="sidebar__caption">AOG</div>
          <nav className="sidebar__nav" aria-label="AOG">
            <button
              className={`nav-item${activeView === "Discover" ? " nav-item--active" : ""}`}
              data-primary-nav="discover"
              aria-current={activeView === "Discover" ? "page" : undefined}
              onClick={() => onNavigate("Discover")}
            >
              <ShoppingBag size={16} strokeWidth={2} fill="currentColor" />
              <span>{translate("store")}</span>
            </button>
            <button className="nav-item" onClick={onSearch}>
              <Search size={17} strokeWidth={2} />
              <span>{translate("search")}</span>
            </button>
            <button className={`nav-item${!selectedBookmarkActive && activeView === "Recently Played" ? " nav-item--active" : ""}`} onClick={() => onNavigate("Recently Played")}>
              <CalendarDays size={17} strokeWidth={1.8} /><span>{translate("recentlyPlayed")}</span>
            </button>
          </nav>
        </div>

        <div className="sidebar__section">
          <div className="sidebar__caption">GAMES</div>
          <nav className="sidebar__nav" aria-label={translate("games")}>
            <button
              className={`nav-item${activeView !== "Discover" ? " nav-item--active" : ""}`}
              data-primary-nav="library"
              aria-label={`${translate("library")}, ${ownedCount} ${translate("games").toLocaleLowerCase()}`}
              aria-current={activeView !== "Discover" ? "page" : undefined}
              onClick={() => onNavigate("All Games")}
            >
              <Grid2X2 size={17} />
              <span>{translate("library")}</span><span className="nav-item__count" aria-hidden="true">{ownedCount}</span>
            </button>
            <button className={`nav-item${!selectedBookmarkActive && activeView === "Installed Games" ? " nav-item--active" : ""}`} onClick={() => onNavigate("Installed Games")}>
              <PanelsTopLeft size={17} strokeWidth={1.8} /><span>{translate("installed")}</span><span className="nav-item__count">{installedCount}</span>
            </button>
            {["Epic Games", "Steam"].map((platform) => (
              <button
                key={platform}
                className={`nav-item nav-item--platform${!selectedBookmarkActive && activeView === platform ? " nav-item--active" : ""}`}
                onClick={() => onNavigate(platform)}
              >
                <span className={`platform-mark platform-mark--${platform.toLowerCase().replace(/[^a-z]/g, "")}`}>
                  {platform === "Steam" ? <SteamMark /> : <EpicMark />}
                </span>
                <span>{platform === "Epic Games" ? "Epic" : platform}</span>
              </button>
            ))}
            {orderedFavoriteGames.map((game) => {
              const bookmarkName = bookmarkPreferences.names[game.id] ?? game.title;
              if (renamingBookmarkId === game.id) {
                return (
                  <div className="nav-item nav-item--bookmark-rename" key={game.id}>
                    <Bookmark size={20} strokeWidth={2.2} />
                    <input
                      ref={bookmarkNameInputRef}
                      aria-label="Bookmark name"
                      value={bookmarkNameDraft}
                      onChange={(event) => setBookmarkNameDraft(event.target.value)}
                      onBlur={() => {
                        if (cancelRenameOnBlur.current) {
                          cancelRenameOnBlur.current = false;
                          return;
                        }
                        finishBookmarkRename();
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          bookmarkNameInputRef.current?.blur();
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          cancelRenameOnBlur.current = true;
                          setRenamingBookmarkId(null);
                        }
                      }}
                    />
                  </div>
                );
              }

              return (
                <button
                  className={`nav-item nav-item--bookmark${selectedGameId === game.id ? " nav-item--active" : ""}`}
                  key={game.id}
                  onClick={() => onOpenGame(game)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    const menuWidth = 170;
                    const menuHeight = 145;
                    setBookmarkContextMenu({
                      gameId: game.id,
                      x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
                      y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
                    });
                    setNotificationsOpen(false);
                    setSettingsMenuOpen(false);
                  }}
                  aria-current={selectedGameId === game.id ? "page" : undefined}
                >
                  <Bookmark size={20} strokeWidth={2.2} fill={selectedGameId === game.id ? "currentColor" : "none"} />
                  <span>{bookmarkName}</span>
                </button>
              );
            })}
          </nav>
        </div>
        <div
          className="sidebar__selection-pill"
          aria-hidden="true"
          style={activePill ? {
            opacity: 1,
            transform: `translate3d(${activePill.left}px, ${activePill.top}px, 0)`,
            width: activePill.width,
            height: activePill.height,
          } : undefined}
        />
      </div>
      {bookmarkContextMenu && contextGame && (
        <div
          className="sidebar__bookmark-menu"
          ref={bookmarkMenuRef}
          role="menu"
          style={{ left: bookmarkContextMenu.x, top: bookmarkContextMenu.y }}
        >
          <button role="menuitem" onClick={() => startBookmarkRename(contextGame)}>Rename bookmark</button>
          <button role="menuitem" onClick={() => deleteBookmark(contextGame)}>Delete bookmark</button>
          <div className="sidebar__bookmark-menu-divider" />
          <button
            role="menuitem"
            disabled={contextGameIndex <= 0}
            onClick={() => moveBookmark(contextGame.id, -1)}
          >
            Move up
          </button>
          <button
            role="menuitem"
            disabled={contextGameIndex < 0 || contextGameIndex >= orderedFavoriteGames.length - 1}
            onClick={() => moveBookmark(contextGame.id, 1)}
          >
            Move down
          </button>
        </div>
      )}
    </aside>
  );
}

function SteamMark() {
  return <SteamLogo />;
}

export function EpicMark() {
  return <EpicLogo />;
}

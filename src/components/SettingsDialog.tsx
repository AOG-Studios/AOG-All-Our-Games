import {
  Check,
  ChevronDown,
  LayoutGrid,
  LoaderCircle,
  Link2,
  PanelsTopLeft,
  Search,
  Settings2,
  X,
} from "../icons";
import { listen } from "@tauri-apps/api/event";
import { createPortal } from "react-dom";
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import packageInfo from "../../package.json";
import { isDesktop, openPrivacyPolicy } from "../lib/desktop";
import { getErrorCode, safeErrorMessage } from "../lib/errorCodes";
import { supportedLanguages, useLocalization } from "../lib/localization";
import type { GameLaunchBehavior, WindowCloseBehavior, WindowMinimizeBehavior } from "../lib/interfaceSettings";
import { STARTING_PAGE_OPTIONS, type StartingPage } from "../lib/startingPage";
import { EpicMark } from "./Sidebar";
import { SteamMark } from "./SteamMark";

export type SettingsSection = "general" | "integrations" | "features" | "interface";

const settingsNavGroups = [
  {
    caption: "PLATFORMS",
    items: [
      { section: "integrations", label: "Integrations", icon: Link2 },
      { section: "features", label: "Features", icon: LayoutGrid },
    ],
  },
  {
    caption: "AOG CLIENT",
    items: [
      { section: "general", label: "General", icon: Settings2 },
      { section: "interface", label: "Interface", icon: PanelsTopLeft },
    ],
  },
] as const;

interface SettingsDialogProps {
  initialSection?: SettingsSection;
  standalone?: boolean;
  onStartDragging?: () => void;
  onError: (message: string) => void;
  scanOnStartup: boolean;
  autoStart: boolean;
  startingPage: StartingPage;
  steamAccountId: string | null;
  steamAccountName: string | null;
  epicAccountId: string | null;
  epicAccountName: string | null;
  epicLegendaryAvailable: boolean;
  closeEpicOnGameClose: boolean;
  closeSteamOnGameClose: boolean;
  showSteamSubscriptions: boolean;
  showFriendsSidebar: boolean;
  scrollSpeed: number;
  uiZoom: number;
  windowMinimizeBehavior: WindowMinimizeBehavior;
  windowCloseBehavior: WindowCloseBehavior;
  gameLaunchBehavior: GameLaunchBehavior;
  favoriteGameIds: string[];
  onScanOnStartupChange: (value: boolean) => void;
  onAutoStartChange: (value: boolean) => void | Promise<void>;
  onStartingPageChange: (value: StartingPage) => void;
  onCloseEpicOnGameCloseChange: (value: boolean) => void;
  onCloseSteamOnGameCloseChange: (value: boolean) => void;
  onShowSteamSubscriptionsChange: (value: boolean) => void;
  onShowFriendsSidebarChange: (value: boolean) => void;
  onScrollSpeedChange: (value: number) => void;
  onUiZoomChange: (value: number) => void;
  onWindowMinimizeBehaviorChange: (value: WindowMinimizeBehavior) => void;
  onWindowCloseBehaviorChange: (value: WindowCloseBehavior) => void;
  onGameLaunchBehaviorChange: (value: GameLaunchBehavior) => void;
  onImportBookmarks: (bookmarkIds: string[]) => Promise<number>;
  onImportSteamMetadata: () => Promise<string>;
  onClose: () => void;
  onSteamConnect: () => Promise<number>;
  onSteamDisconnect: () => Promise<void>;
  onEpicConnect: () => Promise<number>;
  onEpicDisconnect: () => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseBookmarkIds(value: unknown): string[] {
  if (!isRecord(value)) {
    throw new Error("The bookmark file has an invalid format.");
  }
  const bookmarkIds = value.bookmarkIds;
  if (
    value.version !== 1 ||
    !Array.isArray(bookmarkIds) ||
    !bookmarkIds.every((id): id is string => typeof id === "string" && id.length > 0)
  ) {
    throw new Error("The bookmark file has an invalid format.");
  }
  return [...new Set(bookmarkIds)];
}

export function SettingsDialog({
  initialSection = "general",
  standalone = false,
  onStartDragging,
  onError,
  scanOnStartup,
  autoStart,
  startingPage,
  steamAccountId,
  steamAccountName,
  epicAccountId,
  epicAccountName,
  epicLegendaryAvailable,
  closeEpicOnGameClose,
  closeSteamOnGameClose,
  showSteamSubscriptions,
  showFriendsSidebar,
  scrollSpeed,
  uiZoom,
  windowMinimizeBehavior,
  windowCloseBehavior,
  gameLaunchBehavior,
  favoriteGameIds,
  onScanOnStartupChange,
  onAutoStartChange,
  onStartingPageChange,
  onCloseEpicOnGameCloseChange,
  onCloseSteamOnGameCloseChange,
  onShowSteamSubscriptionsChange,
  onShowFriendsSidebarChange,
  onScrollSpeedChange,
  onUiZoomChange,
  onWindowMinimizeBehaviorChange,
  onWindowCloseBehaviorChange,
  onGameLaunchBehaviorChange,
  onImportBookmarks,
  onImportSteamMetadata,
  onClose,
  onSteamConnect,
  onSteamDisconnect,
  onEpicConnect,
  onEpicDisconnect,
}: SettingsDialogProps) {
  const { language, setLanguage, translate } = useLocalization();
  const sectionLabels: Record<SettingsSection, string> = {
    general: translate("general"),
    integrations: translate("integrations"),
    features: translate("features"),
    interface: translate("interface"),
  };
  const languageOptions = supportedLanguages.map(({ value, label }) => ({ value, label }));
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [settingsSearch, setSettingsSearch] = useState("");
  const [steamAction, setSteamAction] = useState<"connect" | "sync" | "disconnect" | null>(null);
  const [steamMessage, setSteamMessage] = useState("");
  const [steamStatus, setSteamStatus] = useState("");
  const [steamConsentOpen, setSteamConsentOpen] = useState(false);
  const [disconnectConfirmation, setDisconnectConfirmation] = useState<"steam" | "epic" | null>(null);
  const [epicAction, setEpicAction] = useState<"connect" | "disconnect" | null>(null);
  const [epicMessage, setEpicMessage] = useState("");
  const [epicStatus, setEpicStatus] = useState("");
  const [epicConsentOpen, setEpicConsentOpen] = useState(false);
  const [metadataImporting, setMetadataImporting] = useState(false);
  const [featureMessage, setFeatureMessage] = useState("");
  const [featureMessageIsError, setFeatureMessageIsError] = useState(false);
  const [interfaceMessage, setInterfaceMessage] = useState("");
  const [interfaceMessageIsError, setInterfaceMessageIsError] = useState(false);
  const [draftUiZoom, setDraftUiZoom] = useState(uiZoom);
  const [bookmarksImporting, setBookmarksImporting] = useState(false);
  const bookmarkFileInput = useRef<HTMLInputElement>(null);
  const steamListenersReady = useRef<Promise<void>>(Promise.resolve());
  const epicListenersReady = useRef<Promise<void>>(Promise.resolve());
  const normalizedSettingsSearch = settingsSearch.trim().toLocaleLowerCase();
  const filteredSettingsNavGroups = useMemo(
    () => settingsNavGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          `${group.caption} ${translate(item.section)}`.toLocaleLowerCase().includes(normalizedSettingsSearch),
        ),
      }))
      .filter((group) => group.items.length > 0),
    [normalizedSettingsSearch, language],
  );
  const formatError = (error: unknown) => {
    const message = safeErrorMessage(error);
    if (/cancel(?:led|ed)/i.test(message)) return "Sign-in cancelled.";
    onError(message);
    return `Error ${getErrorCode(message)}: ${message}`;
  };

  useEffect(() => {
    setDraftUiZoom(uiZoom);
  }, [uiZoom]);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    steamListenersReady.current = listen<string>("steam-auth-status", (event) => {
      if (/warning|error/i.test(event.payload)) {
        setSteamStatus("");
        const message = safeErrorMessage(event.payload);
        const cancelled = /cancel(?:led|ed)/i.test(message);
        if (standalone && !cancelled) onError(message);
        setSteamMessage(cancelled ? "Sign-in cancelled." : `Error ${getErrorCode(message)}: ${message}`);
      } else {
        setSteamStatus(event.payload === "Approve in Steam Mobile." ? "Approve in app" : event.payload);
      }
    }).then((stopStatus) => {
      if (active) {
        unlisten = stopStatus;
      } else {
        stopStatus();
      }
    });
    void steamListenersReady.current.catch((error: unknown) => {
      setSteamMessage(formatError(error));
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    epicListenersReady.current = listen<string>("epic-auth-status", (event) => {
      if (/warning|error/i.test(event.payload)) {
        const message = safeErrorMessage(event.payload);
        const cancelled = /cancel(?:led|ed)/i.test(message);
        if (standalone && !cancelled) onError(message);
        setEpicMessage(cancelled ? "Sign-in cancelled." : `Error ${getErrorCode(message)}: ${message}`);
      } else {
        setEpicStatus(event.payload);
      }
    }).then((stopStatus) => {
      if (active) {
        unlisten = stopStatus;
      } else {
        stopStatus();
      }
    });
    void epicListenersReady.current.catch((error: unknown) => {
      setEpicMessage(formatError(error));
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    void listen<SettingsSection>("aog-settings-section", (event) => {
      setSection(event.payload);
    }).then((stop) => {
      unlisten = stop;
    }).catch((error: unknown) => {
      setSteamMessage(formatError(error));
    });
    return () => unlisten?.();
  }, []);

  const steamConnecting = steamAction === "connect";
  const epicConnecting = epicAction === "connect";
  const interfaceZoom = uiZoom / 100;
  const commitUiZoom = (value: number) => {
    if (value !== uiZoom) onUiZoomChange(value);
  };

  const performSteamAction = async (
    action: "connect" | "disconnect",
    operation: () => Promise<number | void>,
  ) => {
    setSteamAction(action);
    setSteamMessage("");
    setSteamStatus("");
    try {
      await operation();
    } catch (error) {
      setSteamMessage(formatError(error));
    } finally {
      setSteamAction(null);
    }
  };

  const startSteamConnect = async () => {
    setSteamMessage("");
    setSteamStatus("Connecting to Steam…");
    try {
      await steamListenersReady.current;
      await performSteamAction("connect", onSteamConnect);
    } catch (error) {
      setSteamMessage(formatError(error));
    }
  };

  const openSteamConsent = () => {
    setSteamMessage("");
    setSteamStatus("");
    setSteamConsentOpen(true);
  };

  const confirmSteamConnect = () => {
    setSteamConsentOpen(false);
    void startSteamConnect();
  };

  const performEpicAction = async (
    action: "connect" | "disconnect",
    operation: () => Promise<number | void>,
  ) => {
    setEpicAction(action);
    setEpicMessage("");
    setEpicStatus(action === "connect" ? "Opening Epic sign-in…" : "");
    try {
      await operation();
      setEpicStatus("");
    } catch (error) {
      setEpicStatus("");
      setEpicMessage(formatError(error));
    } finally {
      setEpicAction(null);
    }
  };

  const confirmDisconnect = () => {
    const platform = disconnectConfirmation;
    setDisconnectConfirmation(null);
    if (platform === "steam") {
      void performSteamAction("disconnect", onSteamDisconnect);
    } else if (platform === "epic") {
      void performEpicAction("disconnect", onEpicDisconnect);
    }
  };

  const startEpicConnect = async () => {
    setEpicMessage("");
    try {
      await epicListenersReady.current;
      await performEpicAction("connect", onEpicConnect);
    } catch (error) {
      setEpicMessage(formatError(error));
    }
  };

  const openEpicConsent = () => {
    setEpicMessage("");
    setEpicConsentOpen(true);
  };

  const confirmEpicConnect = () => {
    setEpicConsentOpen(false);
    void startEpicConnect();
  };

  const importMetadata = async () => {
    setMetadataImporting(true);
    setFeatureMessage("");
    setFeatureMessageIsError(false);
    try {
      setFeatureMessage(await onImportSteamMetadata());
    } catch (error) {
      setFeatureMessage(formatError(error));
      setFeatureMessageIsError(true);
    } finally {
      setMetadataImporting(false);
    }
  };

  const exportBookmarks = () => {
    try {
      const contents = JSON.stringify({ version: 1, bookmarkIds: favoriteGameIds }, null, 2);
      const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "aog-bookmarks.json";
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setInterfaceMessage(`Exported ${favoriteGameIds.length} bookmarks.`);
      setInterfaceMessageIsError(false);
    } catch (error) {
      setInterfaceMessage(formatError(error));
      setInterfaceMessageIsError(true);
    }
  };

  const importBookmarks = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setBookmarksImporting(true);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const count = await onImportBookmarks(parseBookmarkIds(parsed));
      setInterfaceMessage(`Imported ${count} bookmarks.`);
      setInterfaceMessageIsError(false);
    } catch (error) {
      setInterfaceMessage(formatError(error));
      setInterfaceMessageIsError(true);
    } finally {
      input.value = "";
      setBookmarksImporting(false);
    }
  };

  const content = (
    <section
      className={`settings-dialog${standalone ? " settings-dialog--standalone" : ""}`}
      style={standalone
        ? {
          zoom: interfaceZoom,
          height: `${100 / interfaceZoom}vh`,
          minHeight: `${100 / interfaceZoom}vh`,
          maxHeight: `${100 / interfaceZoom}vh`,
        }
        : undefined}
      role={standalone ? undefined : "dialog"}
      aria-modal={standalone ? undefined : true}
      aria-labelledby="settings-title"
    >
      <header
        className={`settings-dialog__header${standalone ? " settings-dialog__header--custom" : ""}`}
        onMouseDown={(event) => {
          if (!standalone || event.button !== 0 || !onStartDragging) return;
          if (event.target instanceof Element && event.target.closest("button")) return;
          onStartDragging();
        }}
      >
        <div>
          {!standalone && <span className="eyebrow">PREFERENCES</span>}
          <h2 id="settings-title">{translate("settings")}</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label={translate("closeSettings")} disabled={steamAction === "connect" || epicAction === "connect"}>
          <X size={18} />
        </button>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <label className="settings-nav__search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label={translate("searchSettings")}
              placeholder={translate("searchSettings")}
              value={settingsSearch}
              onChange={(event) => setSettingsSearch(event.currentTarget.value)}
            />
            {settingsSearch && (
              <button
                type="button"
                aria-label="Clear settings search"
                onClick={() => setSettingsSearch("")}
              >
                <X size={14} />
              </button>
            )}
          </label>
          {filteredSettingsNavGroups.length > 0 ? (
            filteredSettingsNavGroups.map((group) => (
              <div className="settings-nav__group" key={group.caption}>
                <span className="settings-nav__caption">{group.caption}</span>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      type="button"
                      key={item.section}
                      className={section === item.section ? "settings-nav__item is-active" : "settings-nav__item"}
                      aria-current={section === item.section ? "page" : undefined}
                      onClick={() => setSection(item.section)}
                    >
                      <Icon size={17} />
                      <span>{translate(item.section)}</span>
                    </button>
                  );
                })}
              </div>
            ))
          ) : (
            <p className="settings-nav__empty">{translate("noMatchingSections")}</p>
          )}
          <div className="settings-nav__version" aria-label={`AOG version ${packageInfo.version}`}>
            {packageInfo.version}
          </div>
        </nav>

        <main className={`settings-content settings-content--${section}`} key={section}>
          <div className="settings-content__heading">
            <span className="eyebrow">
              {section === "integrations"
                ? "OFFICIAL INTEGRATIONS"
                : section === "features"
                  ? "PLATFORM FEATURES"
                  : section === "interface"
                    ? "CUSTOMIZATIONS"
                  : "GENERAL"}
            </span>
            <h3>{sectionLabels[section]}</h3>
          </div>
          {section === "integrations" && (
            <div className="integration-list">
              <div className={`integration-row integration-row--steam${steamAccountId ? " integration-row--steam-connected" : ""}`}>
                <span className="integration-row__mark integration-row__mark--steam" aria-hidden="true"><SteamMark /></span>
                <div className="integration-row__copy">
                  <strong>Steam</strong>
                </div>
                <span className="integration-row__version">3.5.0</span>
                {steamAccountId ? (
                  <>
                    <span className="integration-status integration-status--connected">
                      {translate("connected")}{steamAccountName ? ` (${steamAccountName})` : ""}
                    </span>
                    <button
                      className="secondary-button secondary-button--outlined integration-row__disconnect"
                      disabled={steamAction !== null}
                      aria-label={`${translate("disconnect")} Steam account`}
                      onClick={() => setDisconnectConfirmation("steam")}
                    >
                      {steamAction === "disconnect" ? translate("disconnecting") : translate("disconnect")}
                    </button>
                  </>
                ) : (
                  <div className="integration-actions">
                    <span className="integration-status" role={steamConnecting ? "status" : undefined}>
                      {steamConnecting ? steamStatus || "Connecting…" : translate("notConnected")}
                    </span>
                    <button
                      className={`steam-consent__connect integration-connect-button${steamConnecting ? " integration-connect-button--loading" : ""}`}
                      disabled={!isDesktop || steamAction !== null}
                      aria-label={steamConnecting ? "Connecting to Steam" : undefined}
                      onClick={openSteamConsent}
                    >
                      {steamConnecting ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : translate("connect")}
                    </button>
                  </div>
                )}
              </div>
              <div className={`integration-row integration-row--epic${epicAccountId ? " integration-row--epic-connected" : ""}`}>
                <span className="integration-row__mark integration-row__mark--epic" aria-hidden="true"><EpicMark /></span>
                <div className="integration-row__copy">
                  <strong>Epic Games Store</strong>
                </div>
                <span className="integration-row__version" title={`AOG version ${packageInfo.version}`}>{packageInfo.version}</span>
                {epicAccountId ? (
                  <>
                    <span className="integration-status integration-status--connected">
                      {translate("connected")}{epicAccountName ? ` (${epicAccountName})` : ""}
                    </span>
                    <button
                      className="secondary-button secondary-button--outlined integration-row__disconnect"
                      disabled={epicAction !== null || steamAction !== null}
                      aria-label={`${translate("disconnect")} Epic account`}
                      onClick={() => setDisconnectConfirmation("epic")}
                    >
                      {epicAction === "disconnect" ? translate("disconnecting") : translate("disconnect")}
                    </button>
                  </>
                ) : (
                  <div className="integration-actions">
                    <span className="integration-status" role={epicConnecting ? "status" : undefined}>
                      {epicConnecting ? epicStatus || "Opening sign-in…" : translate("notConnected")}
                    </span>
                    <button
                      className={`steam-consent__connect integration-connect-button${epicConnecting ? " integration-connect-button--loading" : ""}`}
                      disabled={!isDesktop || !epicLegendaryAvailable || epicAction !== null || steamAction !== null}
                      aria-label={epicConnecting ? "Connecting to Epic" : undefined}
                      onClick={openEpicConsent}
                    >
                      {epicConnecting ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : translate("connect")}
                    </button>
                  </div>
                )}
              </div>
              {steamConnecting && steamAccountId && steamStatus && (
                <p className="integration-notice" role="status">{steamStatus}</p>
              )}
              {steamMessage && (
                <p className="integration-notice" role={steamMessage && steamAction === null ? "alert" : "status"}>
                  {steamMessage}
                </p>
              )}
              {(epicMessage || (epicAction && epicAction !== "connect" && epicStatus)) && (
                <p className="integration-notice" role={epicMessage && epicAction === null ? "alert" : "status"}>
                  {epicMessage || epicStatus}
                </p>
              )}
            </div>
          )}

          {section === "features" && (
            <div className="feature-settings">
              <section className="feature-settings__platform">
                <h4 className="feature-platform-heading">
                  EPIC GAMES STORE
                </h4>
                <div className="feature-row">
                  <span className="feature-row__label">Closing client</span>
                  <label className="feature-toggle">
                    <input
                      type="checkbox"
                      checked={closeEpicOnGameClose}
                      onChange={(event) => onCloseEpicOnGameCloseChange(event.target.checked)}
                    />
                    <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                    <span>Quit when closing Epic Games Store games</span>
                  </label>
                </div>
              </section>
              <section className="feature-settings__platform">
                <h4 className="feature-platform-heading">
                  STEAM
                </h4>
                <div className="feature-row">
                  <span className="feature-row__label">Closing client</span>
                  <label className="feature-toggle">
                    <input
                      type="checkbox"
                      checked={closeSteamOnGameClose}
                      onChange={(event) => onCloseSteamOnGameCloseChange(event.target.checked)}
                    />
                    <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                    <span>Quit when closing Steam games</span>
                  </label>
                </div>
                <div className="feature-row">
                  <span className="feature-row__label">Subscriptions</span>
                  <label className="feature-toggle">
                    <input
                      type="checkbox"
                      checked={showSteamSubscriptions}
                      onChange={(event) => onShowSteamSubscriptionsChange(event.target.checked)}
                    />
                    <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                    <span>Detect and show automatically</span>
                  </label>
                </div>
                <div className="feature-row">
                  <span className="feature-row__label">Metadata</span>
                  <div className="feature-row__action">
                    <button
                      className="secondary-button secondary-button--outlined"
                      disabled={!isDesktop || !steamAccountId || metadataImporting}
                      onClick={() => void importMetadata()}
                    >
                      {metadataImporting ? <LoaderCircle size={14} className="spin" /> : "Import"}
                    </button>
                    <span>tags, bookmarks, hidden games</span>
                  </div>
                </div>
                {featureMessage && (
                  <p className="integration-notice" role={featureMessageIsError ? "alert" : "status"}>
                    {featureMessage}
                  </p>
                )}
              </section>
            </div>
          )}

          {section === "interface" && (
            <div className="interface-settings">
              <section className="interface-settings__group" aria-label="Customizations">
                <div className="interface-settings__row">
                  <span className="interface-settings__label">Friends sidebar</span>
                  <label className="feature-toggle">
                    <input
                      type="checkbox"
                      checked={showFriendsSidebar}
                      onChange={(event) => onShowFriendsSidebarChange(event.target.checked)}
                    />
                    <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                    <span>Show online friends as a sidebar</span>
                  </label>
                </div>
                <div className="interface-settings__row interface-settings__row--slider">
                  <label className="interface-settings__label" htmlFor="interface-scroll-speed">Scroll speed</label>
                  <div className="interface-settings__control">
                    <div className="interface-settings__range">
                      <input
                        id="interface-scroll-speed"
                        type="range"
                        min="0.5"
                        max="3"
                        step="0.1"
                        value={scrollSpeed}
                        onChange={(event) => onScrollSpeedChange(Number(event.target.value))}
                      />
                      <output htmlFor="interface-scroll-speed">{scrollSpeed.toFixed(1)}x</output>
                    </div>
                    <p className="interface-settings__help">Adjust the mouse wheel scrolling speed.</p>
                  </div>
                </div>
                <div className="interface-settings__row interface-settings__row--slider">
                  <label className="interface-settings__label" htmlFor="interface-ui-zoom">UI zoom</label>
                  <div className="interface-settings__control">
                    <div className="interface-settings__range">
                      <input
                        id="interface-ui-zoom"
                        type="range"
                        min="80"
                        max="120"
                        step="5"
                        value={draftUiZoom}
                        onChange={(event) => setDraftUiZoom(Number(event.target.value))}
                        onPointerUp={(event) => commitUiZoom(Number(event.currentTarget.value))}
                        onKeyUp={(event) => commitUiZoom(Number(event.currentTarget.value))}
                      />
                      <output htmlFor="interface-ui-zoom">{draftUiZoom}%</output>
                    </div>
                    <p className="interface-settings__help">Adjust the size of the user interface.</p>
                  </div>
                </div>
                <div className="interface-settings__row interface-settings__row--bookmarks">
                  <span className="interface-settings__label">Bookmarks</span>
                  <div className="interface-settings__actions">
                    <button className="secondary-button secondary-button--outlined" onClick={exportBookmarks}>
                      Export bookmarks
                    </button>
                    <button
                      className="secondary-button secondary-button--outlined"
                      disabled={bookmarksImporting}
                      onClick={() => bookmarkFileInput.current?.click()}
                    >
                      {bookmarksImporting ? "Importing…" : "Import bookmarks"}
                    </button>
                    <input
                      ref={bookmarkFileInput}
                      hidden
                      type="file"
                      accept="application/json,.json"
                      onChange={(event) => void importBookmarks(event)}
                    />
                  </div>
                </div>
                {interfaceMessage && (
                  <p className="interface-settings__message" role={interfaceMessageIsError ? "alert" : "status"}>
                    {interfaceMessage}
                  </p>
                )}
              </section>

              <section className="interface-settings__group" aria-labelledby="interface-window-behavior">
                <h4 className="general-settings__title" id="interface-window-behavior">MAIN WINDOW BEHAVIOUR</h4>
                <div className="interface-settings__row interface-settings__row--behavior">
                  <span className="interface-settings__label">When minimizing the window</span>
                  <div className="interface-settings__choices" role="radiogroup" aria-label="When minimizing the window">
                    <label className="interface-settings__choice">
                      <input
                        type="radio"
                        name="window-minimize-behavior"
                        checked={windowMinimizeBehavior === "taskbar"}
                        onChange={() => onWindowMinimizeBehaviorChange("taskbar")}
                      />
                      <span>Minimize to taskbar</span>
                    </label>
                    <label className="interface-settings__choice">
                      <input
                        type="radio"
                        name="window-minimize-behavior"
                        checked={windowMinimizeBehavior === "tray"}
                        onChange={() => onWindowMinimizeBehaviorChange("tray")}
                      />
                      <span>Minimize to tray</span>
                    </label>
                  </div>
                </div>
                <div className="interface-settings__row interface-settings__row--behavior">
                  <span className="interface-settings__label">When closing the window</span>
                  <div className="interface-settings__choices" role="radiogroup" aria-label="When closing the window">
                    <label className="interface-settings__choice">
                      <input
                        type="radio"
                        name="window-close-behavior"
                        checked={windowCloseBehavior === "exit"}
                        onChange={() => onWindowCloseBehaviorChange("exit")}
                      />
                      <span>Exit AOG</span>
                    </label>
                    <label className="interface-settings__choice">
                      <input
                        type="radio"
                        name="window-close-behavior"
                        checked={windowCloseBehavior === "tray"}
                        onChange={() => onWindowCloseBehaviorChange("tray")}
                      />
                      <span>Minimize to tray</span>
                    </label>
                  </div>
                </div>
                <div className="interface-settings__row interface-settings__row--behavior">
                  <span className="interface-settings__label">When launching a game</span>
                  <div className="interface-settings__choices" role="radiogroup" aria-label="When launching a game">
                    <label className="interface-settings__choice">
                      <input
                        type="radio"
                        name="game-launch-behavior"
                        checked={gameLaunchBehavior === "none"}
                        onChange={() => onGameLaunchBehaviorChange("none")}
                      />
                      <span>Do nothing</span>
                    </label>
                    <label className="interface-settings__choice">
                      <input
                        type="radio"
                        name="game-launch-behavior"
                        checked={gameLaunchBehavior === "minimize"}
                        onChange={() => onGameLaunchBehaviorChange("minimize")}
                      />
                      <span>Minimize to taskbar</span>
                    </label>
                    <label className="interface-settings__choice">
                      <input
                        type="radio"
                        name="game-launch-behavior"
                        checked={gameLaunchBehavior === "tray"}
                        onChange={() => onGameLaunchBehaviorChange("tray")}
                      />
                      <span>Minimize to tray</span>
                    </label>
                  </div>
                </div>
              </section>
            </div>
          )}

          {section === "general" && (
            <div className="general-settings">
              <div className="general-settings__group">
                <div className="general-settings__row">
                  <span className="general-settings__label">{translate("language")}</span>
                  <SettingsDropdown
                    label={translate("language")}
                    id="language-options"
                    value={language}
                    options={languageOptions}
                    placement="below"
                    onChange={setLanguage}
                  />
                </div>
                <div className="general-settings__row">
                  <span className="general-settings__label">Bug reports</span>
                  <label className="feature-toggle feature-toggle--disabled">
                    <input type="checkbox" disabled />
                    <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                    <span>Submit bug reports to help improve AOG</span>
                  </label>
                </div>
                <div className="general-settings__row">
                  <span className="general-settings__label">Gamepad navigation</span>
                  <label className="feature-toggle feature-toggle--disabled">
                    <input type="checkbox" disabled />
                    <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                    <span>Enable gamepad navigation</span>
                  </label>
                </div>
                <div className="general-settings__row general-settings__row--description">
                  <span className="general-settings__label">Experimental features and updates</span>
                  <div className="general-settings__control">
                    <label className="feature-toggle feature-toggle--disabled">
                      <input type="checkbox" disabled />
                      <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                      <span>Try new features and help improve AOG</span>
                    </label>
                    <p>These features are not available yet.</p>
                  </div>
                </div>
              </div>

              <div className="general-settings__group">
                <h4 className="general-settings__title">CONVENIENCE</h4>
                <div className="general-settings__row">
                  <span className="general-settings__label">Auto start</span>
                  <label className={`feature-toggle${isDesktop ? "" : " feature-toggle--disabled"}`}>
                    <input
                      type="checkbox"
                      checked={autoStart}
                      disabled={!isDesktop}
                      onChange={(event) => void onAutoStartChange(event.target.checked)}
                    />
                    <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                    <span>Launch AOG at system startup</span>
                  </label>
                </div>
                <div className="general-settings__row general-settings__row--starting-page">
                  <span className="general-settings__label">Starting page</span>
                  <SettingsDropdown
                    label="Starting page"
                    id="starting-page-options"
                    value={startingPage}
                    options={STARTING_PAGE_OPTIONS}
                    onChange={onStartingPageChange}
                  />
                </div>
                <div className="general-settings__row">
                  <span className="general-settings__label">Startup scan</span>
                  <label className="feature-toggle">
                    <input
                      type="checkbox"
                      checked={scanOnStartup}
                      onChange={(event) => onScanOnStartupChange(event.target.checked)}
                    />
                    <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                    <span>Refresh your library when AOG opens</span>
                  </label>
                </div>
              </div>
            </div>
          )}

        </main>
      </div>
    </section>
  );

  return (
    <>
      {standalone ? (
        <div className="settings-window-page" style={{ minHeight: `${100 / interfaceZoom}vh` }}>
          {content}
        </div>
      ) : (
        <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
          {content}
        </div>
      )}
      {createPortal(
        <>
          {epicConsentOpen && (
            <div
              className="steam-consent-scrim"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setEpicConsentOpen(false);
              }}
            >
              <section className="steam-consent" role="dialog" aria-modal="true" aria-labelledby="epic-consent-title">
                <header className="steam-consent__header">
                  <span className="steam-consent__epic-mark" aria-hidden="true"><EpicMark /></span>
                  <div>
                    <h3 id="epic-consent-title">Connect your Epic Games account</h3>
                    <p>Sign in securely in a separate Epic Games window.</p>
                  </div>
                </header>
                <div className="steam-consent__body">
                  <p>AOG reads your Epic account name, ID, and owned games for your library and game pages:</p>
                  <strong>Games</strong>
                  <ul>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Owned games and Epic app IDs</li>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Install and launch games</li>
                    <li><X className="steam-consent__permission steam-consent__permission--no" size={15} />Achievements and playtime are not accessed</li>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Local tags, bookmarks, and hidden games stay in AOG</li>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Game artwork is loaded separately by AOG</li>
                  </ul>
                  <strong>Friends</strong>
                  <ul>
                    <li><X className="steam-consent__permission steam-consent__permission--no" size={15} />Friends and display names are not accessed</li>
                    <li><X className="steam-consent__permission steam-consent__permission--no" size={15} />Public game stats are not accessed</li>
                    <li><X className="steam-consent__permission steam-consent__permission--no" size={15} />Private chats and messages are not accessed</li>
                  </ul>
                  <p className="steam-consent__privacy">
                    Disconnect anytime. Epic verifies sign-in; AOG never stores your password. Your token is saved in Windows Credential Manager and deleted on disconnect.{" "}
                    <a href="https://nexi499.de/aog/privacy" target="_blank" rel="noreferrer" onClick={(event) => {
                      if (!isDesktop) return;
                      event.preventDefault();
                      void openPrivacyPolicy().catch(formatError);
                    }}>check our privacy</a>.
                  </p>
                  <p className="steam-consent__legal">Epic Games belongs to Epic Games, Inc.; AOG displays its assets to identify your library.</p>
                </div>
                <footer className="steam-consent__footer">
                  <button className="secondary-button secondary-button--outlined" onClick={() => setEpicConsentOpen(false)}>
                    Cancel
                  </button>
                  <button className="steam-consent__connect" onClick={confirmEpicConnect}>Connect</button>
                </footer>
              </section>
            </div>
          )}
          {steamConsentOpen && (
            <div className="steam-consent-scrim">
              <section className="steam-consent" role="dialog" aria-modal="true" aria-labelledby="steam-consent-title">
                <header className="steam-consent__header">
                  <span className="steam-consent__steam-mark" aria-hidden="true"><SteamMark /></span>
                  <div>
                    <h3 id="steam-consent-title">Connect your Steam account</h3>
                    <p>Sign in securely in a separate Steam window.</p>
                  </div>
                </header>
                <div className="steam-consent__body">
                  <p>AOG uses this access for your library and game pages:</p>
                  <strong>Games</strong>
                  <ul>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Owned games</li>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Install and launch games</li>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Achievements and playtime</li>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Local tags, bookmarks, and hidden games</li>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Store info and artwork</li>
                  </ul>
                  <strong>Friends</strong>
                  <ul>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Friends and display names</li>
                    <li><Check className="steam-consent__permission steam-consent__permission--yes" size={15} />Public stats for up to 8 friends on one game</li>
                    <li><X className="steam-consent__permission steam-consent__permission--no" size={15} />Private chats and messages</li>
                  </ul>
                  <p className="steam-consent__privacy">
                    Disconnect anytime. Steam verifies sign-in; AOG never stores your password. Your token is saved in Windows Credential Manager and deleted on disconnect.{" "}
                    <a href="https://nexi499.de/aog/privacy" target="_blank" rel="noreferrer" onClick={(event) => {
                      if (!isDesktop) return;
                      event.preventDefault();
                      void openPrivacyPolicy().catch(formatError);
                    }}>check our privacy</a>.
                  </p>
                  <p className="steam-consent__legal">Steam belongs to Valve; AOG displays its assets to identify your library.</p>
                </div>
                <footer className="steam-consent__footer">
                  <button className="secondary-button secondary-button--outlined" onClick={() => setSteamConsentOpen(false)}>Cancel</button>
                  <button className="steam-consent__connect" onClick={confirmSteamConnect}>Connect</button>
                </footer>
              </section>
            </div>
          )}
          {disconnectConfirmation && (
            <div
              className="disconnect-confirmation-scrim"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setDisconnectConfirmation(null);
              }}
            >
              <section
                className="disconnect-confirmation"
                role="dialog"
                aria-modal="true"
                aria-labelledby="disconnect-confirmation-title"
                aria-describedby="disconnect-confirmation-message"
                onKeyDown={(event) => {
                  if (event.key === "Escape") setDisconnectConfirmation(null);
                }}
              >
                <header className="disconnect-confirmation__header">
                  <h3 id="disconnect-confirmation-title">
                    Disconnect {disconnectConfirmation === "steam" ? "Steam" : "Epic Games Store"}
                  </h3>
                </header>
                <div className="disconnect-confirmation__body" id="disconnect-confirmation-message">
                  {disconnectConfirmation === "steam"
                    ? "Disconnect Steam? Your account and synced data will be removed. Installed games stay in your library."
                    : "Are you sure you want to disconnect Epic Games Store? This removes the linked account and imported Epic games that are not installed. Installed Epic games remain in your library."}
                </div>
                <footer className="disconnect-confirmation__footer">
                  <button className="secondary-button secondary-button--outlined" autoFocus onClick={() => setDisconnectConfirmation(null)}>
                    Cancel
                  </button>
                  <button className="steam-consent__connect disconnect-confirmation__confirm" onClick={confirmDisconnect}>
                    Confirm
                  </button>
                </footer>
              </section>
            </div>
          )}
        </>,
        document.body,
      )}
    </>
  );
}

interface SettingsDropdownOption<T extends string> {
  value: T;
  label: string;
}

interface SettingsDropdownProps<T extends string> {
  label: string;
  id: string;
  value: T;
  options: readonly SettingsDropdownOption<T>[];
  placement?: "above" | "below";
  onChange?: (value: T) => void;
}

function SettingsDropdown<T extends string>({
  label,
  id,
  value,
  options,
  placement = "above",
  onChange,
}: SettingsDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    pickerRef.current
      ?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')
      ?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="settings-dropdown" ref={pickerRef}>
      <button
        ref={triggerRef}
        className="settings-dropdown__trigger"
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((isOpen) => !isOpen)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span>{options.find((option) => option.value === value)?.label ?? value}</span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div
          className={`settings-dropdown__menu${placement === "below" ? " settings-dropdown__menu--below" : ""}`}
          id={id}
          role="listbox"
          aria-label={`${label} options`}
          onKeyDown={(event) => {
            const optionButtons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
            const currentIndex = optionButtons.findIndex((optionButton) => optionButton === document.activeElement);
            let nextIndex: number | null = null;
            if (event.key === "ArrowDown") nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % optionButtons.length;
            if (event.key === "ArrowUp") nextIndex = currentIndex < 0 ? optionButtons.length - 1 : (currentIndex - 1 + optionButtons.length) % optionButtons.length;
            if (event.key === "Home") nextIndex = 0;
            if (event.key === "End") nextIndex = optionButtons.length - 1;
            if (nextIndex !== null) {
              event.preventDefault();
              optionButtons[nextIndex]?.focus();
            }
          }}
        >
          {options.map((option) => (
            <button
              key={option.value}
              className="settings-dropdown__option"
              type="button"
              role="option"
              aria-selected={value === option.value}
              onClick={() => {
                onChange?.(option.value);
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

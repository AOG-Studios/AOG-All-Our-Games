import { getCurrentWindow } from "@tauri-apps/api/window";
import { Webview } from "@tauri-apps/api/webview";
import { LogicalPosition, LogicalSize } from "@tauri-apps/api/dpi";
import { ExternalLink, LoaderCircle } from "../icons";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { isDesktop, openStoreInBrowser } from "../lib/desktop";

const stores = [
  { id: "epic", label: "Epic Games", url: "https://store.epicgames.com/de/" },
  { id: "gog", label: "GOG.com", url: "https://www.gog.com/" },
  { id: "amazon", label: "Amazon Games", url: "https://gaming.amazon.com/" },
] as const;

async function setStoreViewVisibility(
  webview: Webview,
  viewport: HTMLDivElement,
  visible: boolean,
  storeLabel: string,
): Promise<string | null> {
  if (visible) {
    const bounds = viewport.getBoundingClientRect();
    await Promise.all([
      webview.setPosition(new LogicalPosition(bounds.x, bounds.y)),
      webview.setSize(new LogicalSize(bounds.width, bounds.height)),
    ]);
    await webview.show();
    return null;
  }

  try {
    await webview.hide();
    return null;
  } catch (hideError) {
    await Promise.all([
      webview.setPosition(new LogicalPosition(-10000, -10000)),
      webview.setSize(new LogicalSize(1, 1)),
    ]);
    return `Could not hide ${storeLabel}; moved its view out of sight instead: ${String(hideError)}`;
  }
}

interface DiscoverStoresProps {
  active: boolean;
  suspended: boolean;
  onWindowDrag: (event: MouseEvent<HTMLElement>) => void;
}

export function DiscoverStores({
  active,
  suspended,
  onWindowDrag,
}: DiscoverStoresProps) {
  const [activeStoreId, setActiveStoreId] = useState<(typeof stores)[number]["id"]>("epic");
  const [webviewReady, setWebviewReady] = useState(false);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [showEmbeddedStore, setShowEmbeddedStore] = useState(true);
  const viewportRef = useRef<HTMLDivElement>(null);
  const childRef = useRef<Webview | null>(null);
  const activeRef = useRef(active);
  const suspendedRef = useRef(suspended);
  const activeStore = stores.find((store) => store.id === activeStoreId) ?? stores[0];
  activeRef.current = active;
  suspendedRef.current = suspended;

  const handleOpenInBrowser = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isDesktop) return;
    event.preventDefault();
    setStoreError(null);
    void openStoreInBrowser(activeStore.id).then(() => {
      setWebviewReady(false);
      setShowEmbeddedStore(false);
    }).catch((error: unknown) => {
      setStoreError(`Could not open ${activeStore.label} in your browser: ${String(error)}`);
    });
  };

  useEffect(() => {
    setWebviewReady(false);
    setStoreError(null);
    if (!isDesktop || !active || !showEmbeddedStore) return;

    const viewport = viewportRef.current;
    if (!viewport) return;

    let child: Webview | null = null;
    let disposed = false;
    let created = false;
    let resizeObserver: ResizeObserver | null = null;
    let updateBounds: (() => void) | null = null;
    const bounds = viewport.getBoundingClientRect();
    const label = `discover-store-${activeStore.id}-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;

    if (bounds.width <= 0 || bounds.height <= 0) return;

    try {
      const storeWebview = new Webview(getCurrentWindow(), label, {
        url: activeStore.url,
        x: -10000,
        y: -10000,
        width: 1,
        height: 1,
        focus: false,
        dragDropEnabled: false,
      });
      child = storeWebview;
      childRef.current = child;

      void storeWebview.once("tauri://created", () => {
        if (disposed) return;
        created = true;
        setWebviewReady(true);
        void setStoreViewVisibility(
          storeWebview,
          viewport,
          activeRef.current && !suspendedRef.current,
          activeStore.label,
        ).then((message) => {
          if (!disposed && message) setStoreError(message);
        }).catch((error: unknown) => {
          setStoreError(`Could not set the ${activeStore.label} store view visibility: ${String(error)}`);
        });
      }).catch((error: unknown) => {
        if (!disposed) setStoreError(`Could not open ${activeStore.label}: ${String(error)}`);
      });
      void storeWebview.once("tauri://error", (event) => {
        if (!disposed) setStoreError(`Could not load ${activeStore.label}: ${String(event.payload)}`);
      }).catch((error: unknown) => {
        if (!disposed) setStoreError(`Could not monitor ${activeStore.label}: ${String(error)}`);
      });

      const handleBoundsChange = () => {
        if (!child || disposed || !created || !activeRef.current || suspendedRef.current) return;
        const nextBounds = viewport.getBoundingClientRect();
        if (nextBounds.width <= 0 || nextBounds.height <= 0) return;
        void Promise.all([
          storeWebview.setPosition(new LogicalPosition(nextBounds.x, nextBounds.y)),
          storeWebview.setSize(new LogicalSize(nextBounds.width, nextBounds.height)),
        ]).catch((error: unknown) => {
          if (!disposed) setStoreError(`Could not resize the ${activeStore.label} store view: ${String(error)}`);
        });
      };
      updateBounds = handleBoundsChange;

      resizeObserver = new ResizeObserver(handleBoundsChange);
      resizeObserver.observe(viewport);
      window.addEventListener("resize", handleBoundsChange);
    } catch (error) {
      setStoreError(`Could not open ${activeStore.label}: ${String(error)}`);
    }

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      if (updateBounds) window.removeEventListener("resize", updateBounds);
      if (childRef.current === child) childRef.current = null;
      if (child) {
        void setStoreViewVisibility(child, viewport, false, activeStore.label)
          .then((message) => {
            if (!disposed && message) setStoreError(message);
            return child?.close();
          })
          .catch((error: unknown) => {
            if (!disposed) setStoreError(`Could not close the ${activeStore.label} store view: ${String(error)}`);
          });
      }
    };
  }, [active, activeStore.id, activeStore.label, activeStore.url, showEmbeddedStore]);

  useEffect(() => {
    const child = childRef.current;
    const viewport = viewportRef.current;
    if (!isDesktop || !showEmbeddedStore || !child || !viewport || !webviewReady) return;

    void setStoreViewVisibility(child, viewport, active && !suspended, activeStore.label)
      .then((message) => {
        if (message) setStoreError(message);
      })
      .catch((error: unknown) => {
        setStoreError(`Could not ${active && !suspended ? "show" : "hide"} the ${activeStore.label} store view: ${String(error)}`);
      });
  }, [active, activeStore.id, activeStore.label, showEmbeddedStore, suspended, webviewReady]);

  if (!active) return null;

  return (
    <main className="library-view discover-view">
      <div className="library-toolbar discover-toolbar" onMouseDown={onWindowDrag}>
        <div className="discover-toolbar__actions">
          <nav className="discover-stores" aria-label="Game stores">
            {stores.map((store) => (
              <button
                className={`toolbar-action discover-stores__tab${activeStoreId === store.id ? " toolbar-action--active" : ""}`}
                key={store.id}
                type="button"
                aria-pressed={activeStoreId === store.id}
                onClick={() => {
                  if (store.id !== activeStoreId) {
                    setWebviewReady(false);
                    setActiveStoreId(store.id);
                  }
                  setShowEmbeddedStore(true);
                }}
              >
                <span className={`discover-stores__mark discover-stores__mark--${store.id}`} aria-hidden="true">
                  {store.id === "epic" ? "E" : store.id === "gog" ? "GOG" : "a"}
                </span>
                <span>{store.label}</span>
              </button>
            ))}
          </nav>
          <a
            className="play-button discover-view__external"
            href={activeStore.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${activeStore.label} in your browser`}
            onClick={handleOpenInBrowser}
          >
            <ExternalLink size={15} />
            <span>Open in browser</span>
          </a>
        </div>
      </div>

      <div className="discover-view__viewport" ref={viewportRef}>
        {!isDesktop && (
          <div className="discover-view__browser-fallback">
            <ExternalLink size={20} aria-hidden="true" />
            <span>Store websites cannot be embedded in a regular browser window.</span>
            <a href={activeStore.url} target="_blank" rel="noreferrer">
              Open {activeStore.label}
            </a>
          </div>
        )}
        {isDesktop && !showEmbeddedStore && (
          <div className="discover-view__browser-fallback">
            <ExternalLink size={20} aria-hidden="true" />
            <span>{activeStore.label} is open in your browser. Select a store tab to load it here again.</span>
          </div>
        )}
        {isDesktop && showEmbeddedStore && !webviewReady && (
          <div className="discover-view__loading" role="status">
            <LoaderCircle size={20} className="detail-loading" aria-hidden="true" />
            <span>Opening {activeStore.label}…</span>
          </div>
        )}
        {storeError && <p className="discover-view__error" role="status">{storeError}</p>}
      </div>

      <p className="discover-view__privacy">
        Store pages are loaded directly from their official websites. AOG does not receive your store password.
      </p>
    </main>
  );
}

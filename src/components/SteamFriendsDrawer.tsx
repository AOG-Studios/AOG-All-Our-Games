import { LoaderCircle } from "../icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSteamFriends } from "../lib/desktop";
import type { SteamFriendPresence } from "../types";

const friendsCacheDurationMs = 30_000;

interface SteamFriendsDrawerProps {
  open: boolean;
  isConnected: boolean;
  onClose: () => void;
}

function isOnline(status: string): boolean {
  return !["offline", "invisible", "unknown"].includes(status.toLowerCase());
}

function statusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case "lookingtoplay": return "Looking to play";
    case "lookingtotrade": return "Looking to trade";
    case "snooze": return "Away";
    case "invisible": return "Offline";
    default: return status;
  }
}

function statusTone(status: string): string {
  switch (status.toLowerCase()) {
    case "busy": return "busy";
    case "away":
    case "snooze": return "away";
    case "offline":
    case "invisible": return "offline";
    default: return "online";
  }
}

function FriendRow({ friend }: { friend: SteamFriendPresence }) {
  const tone = statusTone(friend.status);
  const isPlaying = Boolean(friend.currentGame);
  return (
    <div className="steam-friends__friend">
      <div className="steam-friends__avatar">
        <span>{friend.name.trim().charAt(0).toUpperCase() || "?"}</span>
        {friend.avatarUrl && (
          <img
            src={friend.avatarUrl}
            alt=""
            decoding="async"
            onError={(event) => { event.currentTarget.style.display = "none"; }}
          />
        )}
        <i className={`steam-friends__presence steam-friends__presence--${tone}`} />
      </div>
      <div className="steam-friends__friend-copy">
        <strong title={friend.name}>{friend.name}</strong>
        <span className={`steam-friends__friend-status${isPlaying ? " steam-friends__friend-status--playing" : ""}`} title={friend.currentGame ?? statusLabel(friend.status)}>
          {friend.currentGame ? `Playing - ${friend.currentGame}` : statusLabel(friend.status)}
        </span>
      </div>
    </div>
  );
}

export function SteamFriendsDrawer({
  open,
  isConnected,
  onClose,
}: SteamFriendsDrawerProps) {
  const [friends, setFriends] = useState<SteamFriendPresence[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const friendsRequest = useRef<Promise<void> | null>(null);
  const lastLoadedAt = useRef(0);
  const connectionGeneration = useRef(0);
  const previousIsConnected = useRef(isConnected);

  const loadFriends = useCallback((): Promise<void> => {
    if (!isConnected) return Promise.resolve();
    if (friendsRequest.current) return friendsRequest.current;

    const requestGeneration = connectionGeneration.current;
    setError(null);
    setLoading(true);
    const request = getSteamFriends()
      .then((nextFriends) => {
        if (requestGeneration !== connectionGeneration.current) return;
        setFriends(nextFriends);
        lastLoadedAt.current = Date.now();
      })
      .catch((loadError: unknown) => {
        if (requestGeneration !== connectionGeneration.current) return;
        setError(loadError instanceof Error ? loadError.message : String(loadError));
      })
      .finally(() => {
        if (requestGeneration !== connectionGeneration.current) return;
        friendsRequest.current = null;
        setLoading(false);
      });
    friendsRequest.current = request;
    return request;
  }, [isConnected]);

  useEffect(() => {
    if (previousIsConnected.current !== isConnected) {
      previousIsConnected.current = isConnected;
      connectionGeneration.current += 1;
    }

    if (!isConnected) {
      friendsRequest.current = null;
      setFriends([]);
      setError(null);
      lastLoadedAt.current = 0;
      setLoading(false);
      return;
    }

    if (open && (!lastLoadedAt.current || Date.now() - lastLoadedAt.current >= friendsCacheDurationMs)) {
      void loadFriends();
    }
  }, [open, isConnected, loadFriends]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const onlineFriends = useMemo(
    () => friends.filter((friend) => isOnline(friend.status))
      .sort((left, right) =>
        Number(Boolean(right.currentGame)) - Number(Boolean(left.currentGame)) ||
        left.name.localeCompare(right.name),
      ),
    [friends],
  );
  return (
    <aside
      className={`steam-friends${open ? " steam-friends--open" : ""}`}
      aria-hidden={!open}
      aria-label="Steam friends"
    >
      <header className="steam-friends__header">
        <span>Steam friends</span>
        {loading && onlineFriends.length > 0 && (
          <span className="steam-friends__spinner--header" role="status" aria-label="Refreshing Steam friends">
            <LoaderCircle size={13} className="detail-loading" aria-hidden="true" />
          </span>
        )}
      </header>
      <div className="steam-friends__list">
        {loading && onlineFriends.length === 0 && (
          <div className="steam-friends__loading" role="status" aria-label="Loading Steam friends">
            <LoaderCircle size={22} className="detail-loading" aria-hidden="true" />
          </div>
        )}
        {error && <p className="steam-friends__error">{error}</p>}
        {isConnected && onlineFriends.map((friend) => (
          <FriendRow friend={friend} key={friend.steamId} />
        ))}
      </div>
    </aside>
  );
}

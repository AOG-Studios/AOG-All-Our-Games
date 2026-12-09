import { Check, ImagePlus } from "../icons";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Game, GameMetadata } from "../types";
import { RatingStars } from "./RatingStars";

type EditTab = "info" | "media";
export type GameImageField = "coverImage" | "backgroundImage" | "iconImage";
export type GameEditDefaults = Pick<GameMetadata, "sortingTitle" | "genres" | "developers" | "publishers" | "releaseDate">;
export type GameMediaDefaults = Record<GameImageField, string[]>;
type ImageField = GameImageField;

interface GameEditDialogProps {
  game: Game;
  isHidden: boolean;
  defaults: GameEditDefaults;
  mediaDefaults: GameMediaDefaults;
  initialRating?: number;
  dragHandle?: boolean;
  onClose: () => void;
  onSave: (metadata: GameMetadata, isHidden: boolean) => Promise<void>;
}

interface GameDraft {
  title: string;
  sortingTitle: string;
  genres: string;
  developers: string;
  publishers: string;
  releaseDate: string;
  rating: number;
  tags: string;
  coverImage: string | null;
  backgroundImage: string | null;
  iconImage: string | null;
}

const imageFields: Array<{ key: ImageField; label: string; size: string }> = [
  { key: "coverImage", label: "Tile", size: "660 × 930" },
  { key: "backgroundImage", label: "Background", size: "1600 × 650" },
  { key: "iconImage", label: "Icon", size: "112 × 112" },
];

function readImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    return Promise.reject(new Error("Choose an image file."));
  }
  if (file.size > 8 * 1024 * 1024) {
    return Promise.reject(new Error("Images must be 8 MB or smaller."));
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("The selected image could not be read."));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("The selected image could not be read."));
    reader.readAsDataURL(file);
  });
}

function parseList(value: string): string[] {
  return value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function GameEditDialog({ game, isHidden, defaults, mediaDefaults, initialRating, dragHandle = false, onClose, onSave }: GameEditDialogProps) {
  const [activeTab, setActiveTab] = useState<EditTab>("info");
  const [hidden, setHidden] = useState(isHidden);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [defaultImageIndexes, setDefaultImageIndexes] = useState<Partial<Record<ImageField, number>>>({});
  const [avatarDefaultIndex, setAvatarDefaultIndex] = useState(0);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const inputRefs = useRef<Partial<Record<ImageField, HTMLInputElement>>>({});
  const [draft, setDraft] = useState<GameDraft>(() => ({
    title: game.title,
    sortingTitle: defaults.sortingTitle ?? "",
    genres: defaults.genres.join(", "),
    developers: defaults.developers.join(", "),
    publishers: defaults.publishers.join(", "),
    releaseDate: defaults.releaseDate ?? "",
    rating: initialRating ?? game.rating ?? 0,
    tags: game.tags.join(", "),
    coverImage: game.coverImage ?? null,
    backgroundImage: game.backgroundImage ?? null,
    iconImage: game.iconImage ?? null,
  }));

  const updateText = (key: keyof Pick<GameDraft, "title" | "sortingTitle" | "genres" | "releaseDate" | "tags">, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const avatarDefaults = [...mediaDefaults.iconImage, ...mediaDefaults.coverImage];
  const avatarImage = draft.iconImage ?? avatarDefaults[avatarDefaultIndex];

  const updateImage = async (field: ImageField, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setError(null);
    try {
      const image = await readImage(file);
      setDraft((current) => ({ ...current, [field]: image }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const chooseImage = (field: ImageField) => inputRefs.current[field]?.click();
  const startDragging = () => {
    if (!dragHandle) return;
    void getCurrentWindow().startDragging().catch((reason: unknown) => {
      setError(`The editor window could not be moved: ${reason instanceof Error ? reason.message : String(reason)}`);
    });
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSaving(true);
    const metadata: GameMetadata = {
      id: game.id,
      title: draft.title.trim() || game.title,
      sortingTitle: draft.sortingTitle.trim() || null,
      genres: parseList(draft.genres),
      developers: parseList(draft.developers),
      publishers: parseList(draft.publishers),
      releaseDate: draft.releaseDate.trim() || null,
      rating: draft.rating || null,
      tags: parseList(draft.tags),
      coverImage: draft.coverImage,
      backgroundImage: draft.backgroundImage,
      iconImage: draft.iconImage,
    };
    try {
      await onSave(metadata, hidden);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="game-edit-scrim" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose();
    }}>
      <form className="game-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="game-edit-title" onSubmit={(event) => void save(event)}>
        <header
          className={`game-edit-dialog__header${dragHandle ? " game-edit-dialog__header--drag" : ""}`}
          onMouseDown={(event) => {
            if (event.button === 0) startDragging();
          }}
        >
          <div className="game-edit-dialog__identity">
            <span className="game-edit-dialog__avatar">
              {avatarImage && !avatarFailed
                ? <img
                    src={avatarImage}
                    alt=""
                    onError={() => {
                      if (draft.iconImage) setAvatarFailed(true);
                      else setAvatarDefaultIndex((index) => index + 1);
                    }}
                  />
                : <span>{draft.title.slice(0, 1).toUpperCase()}</span>}
            </span>
            <div>
              <h2 id="game-edit-title">Editing "{draft.title || game.title}"</h2>
              <p>{game.platform}</p>
            </div>
          </div>
        </header>

        <div className="game-edit-tabs" role="tablist" aria-label="Edit game details">
          <button type="button" role="tab" aria-selected={activeTab === "info"} className={activeTab === "info" ? "is-active" : ""} onClick={() => setActiveTab("info")}>Info</button>
          <button type="button" role="tab" aria-selected={activeTab === "media"} className={activeTab === "media" ? "is-active" : ""} onClick={() => setActiveTab("media")}>Media</button>
        </div>

        <div className="game-edit-dialog__content">
          {activeTab === "info" ? (
            <div className="game-edit-info">
              <label className="game-edit-field">
                <span>Title</span>
                <input value={draft.title} onChange={(event) => updateText("title", event.currentTarget.value)} />
              </label>
              <label className="game-edit-field">
                <span>Sorting title</span>
                <input value={draft.sortingTitle} placeholder={draft.title} onChange={(event) => updateText("sortingTitle", event.currentTarget.value)} />
              </label>
              <label className="game-edit-field">
                <span>Genres</span>
                <input value={draft.genres} placeholder="Action, Adventure" onChange={(event) => updateText("genres", event.currentTarget.value)} />
              </label>
              <label className="game-edit-field game-edit-field--readonly">
                <span>Developers</span>
                <input value={draft.developers} readOnly aria-readonly="true" tabIndex={-1} />
              </label>
              <label className="game-edit-field game-edit-field--readonly">
                <span>Publishers</span>
                <input value={draft.publishers} readOnly aria-readonly="true" tabIndex={-1} />
              </label>
              <label className="game-edit-field">
                <span>Release date</span>
                <input value={draft.releaseDate} placeholder="e.g. 2024" onChange={(event) => updateText("releaseDate", event.currentTarget.value)} />
              </label>
              <div className="game-edit-field">
                <span>Rating</span>
                <RatingStars
                  className="game-edit-rating"
                  label={draft.rating ? `${draft.rating} out of 5 stars` : "No rating"}
                  value={draft.rating}
                  onChange={(rating) => setDraft((current) => ({ ...current, rating: current.rating === rating ? 0 : rating }))}
                />
              </div>
              <label className="game-edit-field">
                <span>Tags</span>
                <input value={draft.tags} placeholder="Add a tag" onChange={(event) => updateText("tags", event.currentTarget.value)} />
              </label>
              <label className="game-edit-visibility feature-toggle">
                <input type="checkbox" checked={hidden} onChange={(event) => setHidden(event.currentTarget.checked)} />
                <span className="feature-toggle__box" aria-hidden="true"><Check size={10} /></span>
                <span>Hide this game from my library</span>
              </label>
            </div>
          ) : (
            <div className="game-edit-media">
              {imageFields.map(({ key, label, size }) => (
                <section className={`game-edit-media-card game-edit-media-card--${key}`} key={key}>
                  <div className="game-edit-media-card__copy">
                    <strong>{label}</strong>
                    <span>Suggested resolution</span>
                    <small>{size} px</small>
                  </div>
                  <button type="button" className="game-edit-media-card__preview" onClick={() => chooseImage(key)} aria-label={`Choose ${label.toLowerCase()} image`}>
                    {draft[key] || mediaDefaults[key][defaultImageIndexes[key] ?? 0]
                      ? (
                        <img
                          src={draft[key] ?? mediaDefaults[key][defaultImageIndexes[key] ?? 0]}
                          alt={`${label} preview`}
                          onError={() => {
                            if (!draft[key]) {
                              setDefaultImageIndexes((current) => ({
                                ...current,
                                [key]: (current[key] ?? 0) + 1,
                              }));
                            }
                          }}
                        />
                      )
                      : <ImagePlus size={22} />}
                    <span className="game-edit-media-card__overlay">Choose image</span>
                  </button>
                  <input
                    ref={(element) => { if (element) inputRefs.current[key] = element; }}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => void updateImage(key, event)}
                  />
                  {draft[key] && (
                    <div className="game-edit-media-card__actions">
                      <button type="button" className="game-edit-media-card__remove" onClick={() => setDraft((current) => ({ ...current, [key]: null }))}>Use default</button>
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
          {error && <p className="game-edit-error" role="alert">{error}</p>}
        </div>

        <footer className="game-edit-dialog__footer">
          <button type="button" className="secondary-button" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        </footer>
      </form>
    </div>
  );
}

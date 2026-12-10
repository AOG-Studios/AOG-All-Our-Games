import { useEffect, useState } from "react";
import { X } from "../icons";
import { createPortal } from "react-dom";
import type { UpdateDownloadProgress, UpdateInfo } from "../types";

interface ChangelogDialogProps {
  onClose: () => void;
  onCheckUpdates: () => void;
  onInstallUpdate: () => void;
  onFeedback: () => void;
  updateInfo: UpdateInfo | null;
  notes: string;
  checking: boolean;
  installing: boolean;
  progress: UpdateDownloadProgress | null;
  error: string | null;
  desktop: boolean;
}

interface ReleaseNote {
  version: string;
  entries: TimelineEntry[];
  publishedAt: string | null;
}

interface TimelineEntry {
  text: string;
  category: "Update" | "Bug fix" | null;
}

const versionHeading = /^##\s+\[?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)\]?(?:\s+.*)?$/i;
const versionCollator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function categoryFromHeading(heading: string): TimelineEntry["category"] {
  if (/\b(fix|fixed|bug)\b/i.test(heading)) return "Bug fix";
  if (/\b(add|added|new|update|updated|improv|change|changed)\b/i.test(heading)) return "Update";
  return null;
}

function parseReleaseNotes(markdown: string): ReleaseNote[] {
  const releases: ReleaseNote[] = [];
  let current: ReleaseNote | null = null;
  let category: TimelineEntry["category"] = null;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const heading = rawLine.match(versionHeading);
    if (heading) {
      if (current) releases.push(current);
      current = { version: heading[1], entries: [], publishedAt: null };
      category = null;
      continue;
    }

    if (!current) continue;

    const subsection = rawLine.match(/^###\s+(.+)$/);
    if (subsection) {
      category = categoryFromHeading(subsection[1]);
      continue;
    }

    const entry = rawLine.match(/^\s*[-*]\s+(.+)$/);
    const text = entry?.[1] ?? rawLine.trim();
    if (text) current.entries.push({ text, category });
  }

  if (current) releases.push(current);
  return releases;
}

function formatDate(value: string | null, options: Intl.DateTimeFormatOptions): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : new Intl.DateTimeFormat("en-US", options).format(date);
}

export function ChangelogDialog({
  onClose,
  onCheckUpdates,
  onInstallUpdate,
  onFeedback,
  updateInfo,
  notes,
  checking,
  installing,
  progress,
  error,
  desktop,
}: ChangelogDialogProps) {
  const latestVersion = updateInfo?.latestVersion ?? updateInfo?.currentVersion ?? null;
  const [selectedVersion, setSelectedVersion] = useState<string | null>(latestVersion);
  const progressPercent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
    : 0;

  useEffect(() => {
    if (latestVersion) setSelectedVersion(latestVersion);
  }, [latestVersion]);

  const releaseMap = new Map<string, ReleaseNote>();
  for (const release of parseReleaseNotes(notes)) {
    releaseMap.set(release.version, release);
  }
  for (const release of parseReleaseNotes(updateInfo?.notes ?? "")) {
    releaseMap.set(release.version, release);
  }

  if (updateInfo && !releaseMap.has(updateInfo.latestVersion)) {
    releaseMap.set(updateInfo.latestVersion, {
      version: updateInfo.latestVersion,
      entries: [],
      publishedAt: updateInfo.publishedAt,
    });
  }
  if (updateInfo && !releaseMap.has(updateInfo.currentVersion)) {
    releaseMap.set(updateInfo.currentVersion, {
      version: updateInfo.currentVersion,
      entries: [],
      publishedAt: null,
    });
  }
  if (!releaseMap.size) {
    releaseMap.set("Current", {
      version: "Current",
      entries: [],
      publishedAt: null,
    });
  }

  const releases = [...releaseMap.values()]
    .map((release) => ({
      ...release,
      publishedAt: release.version === updateInfo?.latestVersion
        ? updateInfo.publishedAt
        : release.publishedAt,
    }))
    .sort((left, right) => versionCollator.compare(right.version, left.version));
  const selectedRelease = releases.find((release) => release.version === selectedVersion)
    ?? releases[0];
  const datedReleases = releases.filter((release) => release.publishedAt);
  const undatedReleases = releases.filter((release) => !release.publishedAt);
  const latestMonth = formatDate(updateInfo?.publishedAt ?? null, { month: "long", year: "numeric" });

  return createPortal((
    <div
      className="changelog-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="changelog-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="changelog-title"
      >
        <header className="changelog-dialog__header">
          <h2 id="changelog-title">Release notes</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close release notes">
            <X size={20} />
          </button>
        </header>

        <div className="changelog-dialog__content">
          <nav className="changelog-history" aria-label="Release history">
            {datedReleases.length > 0 && (
              <div className="changelog-history__group">
                <h3>{latestMonth ?? "Recent releases"}</h3>
                {datedReleases.map((release) => (
                  <button
                    className={`changelog-history__version${selectedRelease.version === release.version ? " is-selected" : ""}`}
                    key={release.version}
                    type="button"
                    aria-current={selectedRelease.version === release.version ? "page" : undefined}
                    onClick={() => setSelectedVersion(release.version)}
                  >
                    {release.version}
                    {release.version === updateInfo?.latestVersion && updateInfo.updateAvailable && (
                      <span>Update</span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {undatedReleases.length > 0 && (
              <div className="changelog-history__group">
                <h3>{datedReleases.length > 0 ? "Earlier releases" : "Release history"}</h3>
                {undatedReleases.map((release) => (
                  <button
                    className={`changelog-history__version${selectedRelease.version === release.version ? " is-selected" : ""}`}
                    key={release.version}
                    type="button"
                    aria-current={selectedRelease.version === release.version ? "page" : undefined}
                    onClick={() => setSelectedVersion(release.version)}
                  >
                    {release.version}
                    {release.version === updateInfo?.currentVersion && (
                      <span className="is-installed">Installed</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </nav>

          <main className="changelog-release">
            <button className="changelog-feedback" type="button" onClick={onFeedback}>
              Report a bug, request a feature, or share a thought
            </button>

            <div className="changelog-release__heading">
              <h3>Version {selectedRelease.version}</h3>
              {formatDate(selectedRelease.publishedAt, { month: "short", day: "numeric", year: "numeric" }) && (
                <time dateTime={selectedRelease.publishedAt ?? undefined}>
                  {formatDate(selectedRelease.publishedAt, { month: "short", day: "numeric", year: "numeric" })}
                </time>
              )}
            </div>

            {updateInfo && (
              <section className="changelog-update" aria-live="polite">
                <div className="changelog-update__status">
                  {checking ? (
                    <span>Checking for updates…</span>
                  ) : updateInfo.updateAvailable ? (
                    <span>AOG {updateInfo.latestVersion} is available</span>
                  ) : (
                    <span>You&apos;re up to date · {updateInfo.currentVersion}</span>
                  )}
                  <div className="changelog-update__actions">
                    <button type="button" className="secondary-button" onClick={onCheckUpdates} disabled={checking || installing}>
                      {checking ? "Checking…" : "Check again"}
                    </button>
                    {desktop && updateInfo.updateAvailable && updateInfo.installable && (
                      <button type="button" className="primary-button" onClick={onInstallUpdate} disabled={installing}>
                        {installing ? "Installing…" : "Download & install"}
                      </button>
                    )}
                  </div>
                </div>
                {error && <p className="changelog-update__error" role="alert">{error}</p>}
                {!desktop && <p>Update installation is available in the AOG desktop app.</p>}
                {updateInfo.updateAvailable && !updateInfo.installable && (
                  <p className="changelog-update__error">
                    {updateInfo.installUnavailableReason ?? "This release does not include an installable update."}
                  </p>
                )}
                {installing && progress && (
                  <div className="changelog-update__progress">
                    <div><span>Downloading update…</span><span>{progressPercent}%</span></div>
                    <progress value={progress.downloaded} max={progress.total || 1} />
                  </div>
                )}
              </section>
            )}

            {!updateInfo && checking && <p className="changelog-update__loading">Checking GitHub for release notes…</p>}
            {!updateInfo && error && <p className="changelog-update__error" role="alert">{error}</p>}

            <div className="changelog-timeline" aria-label={`Changes in version ${selectedRelease.version}`}>
              {selectedRelease.entries.length > 0 ? selectedRelease.entries.map((entry, index) => (
                <article className="changelog-timeline__entry" key={`${selectedRelease.version}-${index}`}>
                  <div className={`changelog-timeline__marker${entry.category === "Bug fix" ? " is-bug-fix" : ""}`} aria-hidden="true">
                    <span />
                  </div>
                  {entry.category ? (
                    <span className={`changelog-timeline__category${entry.category === "Bug fix" ? " is-bug-fix" : ""}`}>
                      {entry.category}
                    </span>
                  ) : <span aria-hidden="true" />}
                  <p>{entry.text}</p>
                </article>
              )) : (
                <p className="changelog-timeline__empty">No release notes are available for this version.</p>
              )}
            </div>
          </main>
        </div>
      </section>
    </div>
  ), document.body);
}

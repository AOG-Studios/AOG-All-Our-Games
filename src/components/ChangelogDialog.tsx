import { X } from "../icons";
import { createPortal } from "react-dom";
import type { UpdateDownloadProgress, UpdateInfo } from "../types";

interface ChangelogDialogProps {
  onClose: () => void;
  onCheckUpdates: () => void;
  onInstallUpdate: () => void;
  updateInfo: UpdateInfo | null;
  notes: string;
  checking: boolean;
  installing: boolean;
  progress: UpdateDownloadProgress | null;
  error: string | null;
  desktop: boolean;
}

function renderNotes(notes: string) {
  return notes.split(/\r?\n/).map((line, index) => {
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      return <h3 className="changelog-notes__heading" key={index}>{heading[2]}</h3>;
    }

    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) {
      return <p className="changelog-notes__bullet" key={index}><span aria-hidden="true">•</span>{bullet[1]}</p>;
    }

    return line.trim()
      ? <p className="changelog-notes__paragraph" key={index}>{line}</p>
      : <div className="changelog-notes__spacer" key={index} />;
  });
}

export function ChangelogDialog({
  onClose,
  onCheckUpdates,
  onInstallUpdate,
  updateInfo,
  notes,
  checking,
  installing,
  progress,
  error,
  desktop,
}: ChangelogDialogProps) {
  const releaseNotes = updateInfo?.notes.trim() ? updateInfo.notes : notes;
  const progressPercent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
    : 0;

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
          <div className="changelog-dialog__title">
            <h2 id="changelog-title">What&apos;s new</h2>
            {updateInfo && <span>{updateInfo.releaseName}</span>}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close changelog">
            <X size={18} />
          </button>
        </header>
        <div className="changelog-dialog__content">
          <section className="changelog-update" aria-live="polite">
            {checking ? (
              <p>Checking GitHub for the latest AOG release…</p>
            ) : updateInfo?.updateAvailable ? (
              <>
                <strong>AOG {updateInfo.latestVersion} is available</strong>
                <p>You are currently using version {updateInfo.currentVersion}.</p>
              </>
            ) : updateInfo ? (
              <>
                <strong>You&apos;re up to date</strong>
                <p>Current version: {updateInfo.currentVersion}</p>
              </>
            ) : (
              <strong>Release notes</strong>
            )}
            {error && <p className="changelog-update__error" role="alert">{error}</p>}
            {!desktop && <p>Update installation is available in the AOG desktop app.</p>}
            {updateInfo?.updateAvailable && !updateInfo.installable && (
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
            <div className="changelog-update__actions">
              <button type="button" className="secondary-button" onClick={onCheckUpdates} disabled={checking || installing}>
                {checking ? "Checking…" : "Check again"}
              </button>
              {desktop && updateInfo?.updateAvailable && updateInfo.installable && (
                <button type="button" className="primary-button" onClick={onInstallUpdate} disabled={installing}>
                  {installing ? "Installing…" : "Download & install"}
                </button>
              )}
            </div>
          </section>
          <section className="changelog-notes" aria-label="Release notes">
            {updateInfo && <h3>{updateInfo.releaseName}</h3>}
            {releaseNotes.trim()
              ? renderNotes(releaseNotes)
              : <p className="changelog-notes__paragraph">No release notes are available for this version.</p>}
          </section>
        </div>
      </section>
    </div>
  ), document.body);
}

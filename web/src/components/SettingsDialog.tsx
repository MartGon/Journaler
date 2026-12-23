import { useEffect, useState, type FormEvent } from "react";
import { api, type BackupStatus, type StoredImage } from "../lib/api";
import type { Archive } from "../lib/archive";
import { relativeTime } from "../lib/dates";
import { deleteImages, findUnusedImages, formatBytes, type UnusedImages } from "../lib/imageCleanup";
import { changePassword, passwordProblem } from "../lib/session";
import { LANGUAGES } from "../lib/spell/languages";
import type { SpellingOp, SpellingSettings } from "../lib/spell/settings";
import type { AppLock } from "../lib/appLock";
import { AppLockSection } from "./AppLockSection";
import { Dialog } from "./Dialog";

interface Props {
  username: string;
  onClose: () => void;
  onPasswordChanged: (dataKey: CryptoKey) => void;
  onSignOut: () => void;
  spelling: SpellingSettings | null;
  onSpellingChange: (...ops: SpellingOp[]) => void;
  dataKey: CryptoKey;
  archive: Archive;
  lock: AppLock | null;
  onLockChange: (lock: AppLock | null) => void;
}

export function SettingsDialog({ username, onClose, onPasswordChanged, onSignOut, spelling, onSpellingChange, dataKey, archive, lock, onLockChange }: Props) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "ok"; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(next, confirm);
    if (problem) return setMessage({ kind: "error", text: problem });
    setBusy(true);
    setMessage(null);
    try {
      onPasswordChanged(await changePassword(current, next));
      setCurrent("");
      setNext("");
      setConfirm("");
      setMessage({ kind: "ok", text: "Password changed. Other devices have been signed out." });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Settings" onClose={onClose}>
      <p className="muted">
        Signed in as <strong>{username}</strong>.
      </p>
      {spelling && <SpellingSection settings={spelling} onChange={onSpellingChange} />}
      <AppLockSection username={username} dataKey={dataKey} lock={lock} onChange={onLockChange} />
      <StorageSection dataKey={dataKey} archive={archive} />
      <form className="form settings-section" onSubmit={submit}>
        <h3>Change password</h3>
        <p className="muted small">Your recovery key keeps working after a password change.</p>
        <input type="hidden" name="username" autoComplete="username" value={username} />
        <label>
          Current password
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </label>
        <label>
          New password
          <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
        </label>
        <label>
          Repeat new password
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </label>
        {message && (
          <p className={message.kind === "error" ? "form-error" : "form-ok"} role="status">
            {message.text}
          </p>
        )}
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Changing…" : "Change password"}
        </button>
      </form>
      <div className="dialog-actions spread">
        <button type="button" className="button danger-text" onClick={onSignOut}>
          Sign out
        </button>
        <button type="button" className="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

function SpellingSection({ settings, onChange }: { settings: SpellingSettings; onChange: (...ops: SpellingOp[]) => void }) {
  const toggleLanguage = (id: (typeof LANGUAGES)[number]["id"], on: boolean) =>
    onChange({ type: "languages", value: LANGUAGES.map((l) => l.id).filter((l) => (l === id ? on : settings.languages.includes(l))) });

  return (
    <section className="form settings-section">
      <h3>Spelling</h3>
      <label className="check">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => onChange({ type: "enabled", value: e.target.checked })} />
        <span>
          Check spelling in several languages at once
          <span className="muted small block">A word is accepted if any selected language knows it. When off, your browser's own checker is used.</span>
        </span>
      </label>
      <fieldset className="language-list" disabled={!settings.enabled}>
        <legend className="visually-hidden">Languages</legend>
        {LANGUAGES.map((language) => (
          <label key={language.id} className="check">
            <input type="checkbox" checked={settings.languages.includes(language.id)} onChange={(e) => toggleLanguage(language.id, e.target.checked)} />
            <span>{language.label}</span>
          </label>
        ))}
      </fieldset>
      <div>
        <p className="small muted">
          Personal dictionary · {settings.words.length === 0 ? "empty. Right-click an underlined word to add it." : `${settings.words.length} ${settings.words.length === 1 ? "word" : "words"}`}
        </p>
        {settings.words.length > 0 && (
          <ul className="word-list">
            {settings.words.map((word) => (
              <li key={word}>
                <span>{word}</span>
                <button type="button" className="icon-button small-icon" aria-label={`Remove ${word}`} onClick={() => onChange({ type: "remove", word })}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

type StorageState =
  | { name: "idle" }
  | { name: "scanning"; message: string }
  | { name: "found"; result: UnusedImages }
  | { name: "deleting" }
  | { name: "done"; deleted: number; bytes: number };

/** Storage use, and removing images no entry or past version uses. */
function StorageSection({ dataKey, archive }: { dataKey: CryptoKey; archive: Archive }) {
  const [images, setImages] = useState<StoredImage[] | null>(null);
  const [backups, setBackups] = useState<BackupStatus | null>(null);
  useEffect(() => void api.backupStatus().then(setBackups, () => {}), []);
  const [state, setState] = useState<StorageState>({ name: "idle" });
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api
      .listImages()
      .then(setImages)
      .catch(() => setImages(null));
  useEffect(() => void load(), []);

  const scan = async () => {
    setError(null);
    setState({ name: "scanning", message: "Starting…" });
    try {
      const result = await findUnusedImages(dataKey, archive, (message) => setState({ name: "scanning", message }));
      setState({ name: "found", result });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState({ name: "idle" });
    }
  };

  const remove = async (unused: StoredImage[]) => {
    setState({ name: "deleting" });
    try {
      setState({ name: "done", ...(await deleteImages(unused)) });
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState({ name: "idle" });
    }
  };

  const total = images?.reduce((n, i) => n + i.size, 0) ?? 0;

  return (
    <section className="form settings-section">
      <h3>Storage</h3>
      <p className="small muted">
        {images === null
          ? "Images: unknown while offline."
          : `${images.length} ${images.length === 1 ? "image" : "images"} · ${formatBytes(total)} (encrypted, on the server)`}
      </p>
      {backups?.madeAt && (
        <p className="small muted">
          Last backup: {relativeTime(backups.madeAt)}
          {backups.pulledAt && ` · copied to another computer: ${relativeTime(backups.pulledAt)}`}
        </p>
      )}
      {state.name === "idle" && (
        <div>
          <button type="button" className="button small" disabled={images === null || images.length === 0} onClick={() => void scan()}>
            Find unused images
          </button>
          <p className="small muted">Images removed from entries stay on the server while any past version still shows them.</p>
        </div>
      )}
      {state.name === "scanning" && (
        <p className="small" role="status">
          {state.message}
        </p>
      )}
      {state.name === "found" &&
        (() => {
          const { unused, recent } = state.result;
          const bytes = unused.reduce((n, i) => n + i.size, 0);
          return (
            <div className="storage-result">
              <p className="small" role="status">
                {unused.length === 0
                  ? "Every image is used by an entry or its history."
                  : `${unused.length} ${unused.length === 1 ? "image isn't" : "images aren't"} used by any entry or past version (${formatBytes(bytes)}). Deleting can't be undone.`}
                {recent > 0 && ` ${recent} more from the last week ${recent === 1 ? "is" : "are"} kept for now, in case another device still has unsent changes.`}
              </p>
              <div className="dialog-actions start">
                {unused.length > 0 && (
                  <button type="button" className="button small danger" onClick={() => void remove(unused)}>
                    Delete {unused.length} {unused.length === 1 ? "image" : "images"}
                  </button>
                )}
                <button type="button" className="button small" onClick={() => setState({ name: "idle" })}>
                  {unused.length > 0 ? "Keep them" : "OK"}
                </button>
              </div>
            </div>
          );
        })()}
      {state.name === "deleting" && <p className="small" role="status">Deleting…</p>}
      {state.name === "done" && (
        <p className="form-ok" role="status">
          Deleted {state.deleted} {state.deleted === 1 ? "image" : "images"}, freeing {formatBytes(state.bytes)}.
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

import { useState, type FormEvent } from "react";
import { changePassword, passwordProblem } from "../lib/session";
import { LANGUAGES } from "../lib/spell/languages";
import type { SpellingOp, SpellingSettings } from "../lib/spell/settings";
import { Dialog } from "./Dialog";

interface Props {
  username: string;
  onClose: () => void;
  onPasswordChanged: (dataKey: CryptoKey) => void;
  onSignOut: () => void;
  spelling: SpellingSettings | null;
  onSpellingChange: (...ops: SpellingOp[]) => void;
}

export function SettingsDialog({ username, onClose, onPasswordChanged, onSignOut, spelling, onSpellingChange }: Props) {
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

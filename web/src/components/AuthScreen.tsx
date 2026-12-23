import { useState, type FormEvent, type ReactNode } from "react";
import type { User } from "../lib/api";
import type { NewAccount } from "../lib/crypto";
import { login, passwordProblem, prepareAccount, recover, register, unlock, type Unlocked } from "../lib/session";
import { Icon } from "./Icon";

type Mode = "login" | "register" | "recover";

interface Props {
  registrationOpen: boolean;
  /** Set when the session is valid but the key isn't in memory: only the password is needed. */
  lockedUser: User | null;
  /** Behind the app lock, which stays on: nothing to ask about staying unlocked. */
  appLocked?: boolean;
  onUsePin?: () => void;
  onUnlocked: (session: Unlocked) => void;
  onSignOut: () => void;
}

export function Shell({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <img src="/icon.svg" alt="" width={44} height={44} className="auth-logo" />
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function AuthScreen({ registrationOpen, lockedUser, appLocked, onUsePin, onUnlocked, onSignOut }: Props) {
  const [mode, setMode] = useState<Mode>(registrationOpen ? "register" : "login");
  const [username, setUsername] = useState(lockedUser?.username ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<NewAccount | null>(null);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setPassword("");
    setConfirm("");
  };

  const rememberBox = (
    <label className="check">
      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
      <span>
        Stay unlocked on this device
        <span className="muted small block">Untick on shared computers. You'll enter your password after each reload.</span>
      </span>
    </label>
  );

  const errorLine = error && (
    <p className="form-error" role="alert">
      {error}
    </p>
  );

  if (pending) {
    return <RecoveryKeyStep account={pending} busy={busy} error={errorLine} onConfirm={() => run(async () => onUnlocked(await register(pending, remember)))} onBack={() => setPending(null)} />;
  }

  if (lockedUser) {
    return (
      <Shell title="Unlock your journal" subtitle={<>Signed in as <strong>{lockedUser.username}</strong>. Your password decrypts your entries on this device.</>}>
        <form className="form" onSubmit={(e) => (e.preventDefault(), run(async () => onUnlocked(await unlock(lockedUser, password, remember))))}>
          <input type="hidden" name="username" autoComplete="username" value={lockedUser.username} />
          <label>
            Password
            <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {!appLocked && rememberBox}
          {errorLine}
          <button type="submit" className="button primary" disabled={busy}>
            <Icon name="lock" size={16} /> {busy ? "Unlocking…" : "Unlock"}
          </button>
        </form>
        <div className="auth-links">
          {onUsePin && (
            <button type="button" className="link" onClick={onUsePin}>
              Use your PIN
            </button>
          )}
          <button type="button" className="link" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </Shell>
    );
  }

  if (mode === "register") {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      const problem = passwordProblem(password, confirm);
      if (problem) return setError(problem);
      void run(async () => setPending(await prepareAccount(username.trim(), password)));
    };
    return (
      <Shell title="Create your journal" subtitle="Everything you write is encrypted on your device before it is stored. Not even the server can read it.">
        <form className="form" onSubmit={submit}>
          <label>
            Username
            <input autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} pattern="[a-zA-Z0-9._\-]{1,64}" required />
          </label>
          <label>
            Password
            <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <label>
            Repeat password
            <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </label>
          {rememberBox}
          {errorLine}
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? "Generating keys…" : "Continue"}
          </button>
        </form>
        <button type="button" className="link" onClick={() => switchMode("login")}>
          I already have an account
        </button>
      </Shell>
    );
  }

  if (mode === "recover") {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      const problem = passwordProblem(password, confirm);
      if (problem) return setError(problem);
      void run(async () => onUnlocked(await recover(username.trim(), recoveryKey, password, remember)));
    };
    return (
      <Shell title="Recover your account" subtitle="Use the recovery key you saved when you created your journal, then choose a new password.">
        <form className="form" onSubmit={submit}>
          <label>
            Username
            <input autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} required />
          </label>
          <label>
            Recovery key
            <input className="mono" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={recoveryKey} onChange={(e) => setRecoveryKey(e.target.value)} required />
          </label>
          <label>
            New password
            <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <label>
            Repeat new password
            <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </label>
          {rememberBox}
          {errorLine}
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? "Recovering…" : "Recover and set password"}
          </button>
        </form>
        <button type="button" className="link" onClick={() => switchMode("login")}>
          Back to sign in
        </button>
      </Shell>
    );
  }

  return (
    <Shell title="Journaler" subtitle="Sign in to open your journal.">
      <form className="form" onSubmit={(e) => (e.preventDefault(), run(async () => onUnlocked(await login(username.trim(), password, remember))))}>
        <label>
          Username
          <input autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label>
          Password
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {rememberBox}
        {errorLine}
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <div className="auth-links">
        <button type="button" className="link" onClick={() => switchMode("recover")}>
          Forgot your password?
        </button>
        {registrationOpen && (
          <button type="button" className="link" onClick={() => switchMode("register")}>
            Create an account
          </button>
        )}
      </div>
    </Shell>
  );
}

function RecoveryKeyStep({ account, busy, error, onConfirm, onBack }: { account: NewAccount; busy: boolean; error: ReactNode; onConfirm: () => void; onBack: () => void }) {
  const [stored, setStored] = useState(false);
  const [copied, setCopied] = useState(false);
  const { recoveryKey } = account;
  const username = account.registration.username;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const download = () => {
    const text = `Journaler recovery key\n\nUsername: ${username}\nRecovery key: ${recoveryKey}\n\nKeep this somewhere safe and private, such as a password manager or printed on paper.\nIt is the only way to regain access to your journal if you forget your password.\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "journaler-recovery-key.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Shell title="Save your recovery key" subtitle="Your journal is encrypted with your password. If you forget it, this key is the only way back in. Nobody else can reset it for you.">
      <output className="recovery-key mono">{recoveryKey}</output>
      <div className="row">
        <button type="button" className="button" onClick={copy}>
          <Icon name={copied ? "check" : "copy"} size={16} /> {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="button" onClick={download}>
          <Icon name="download" size={16} /> Download
        </button>
      </div>
      <label className="check">
        <input type="checkbox" checked={stored} onChange={(e) => setStored(e.target.checked)} />
        <span>I've stored my recovery key somewhere safe.</span>
      </label>
      {error}
      <button type="button" className="button primary" disabled={!stored || busy} onClick={onConfirm}>
        {busy ? "Creating your journal…" : "Create my journal"}
      </button>
      <button type="button" className="link" onClick={onBack} disabled={busy}>
        Back
      </button>
    </Shell>
  );
}

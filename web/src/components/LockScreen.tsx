import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "../lib/api";
import { isPin, PIN_LENGTH, triesLeft, unlockWithPin, unlockWithSecret, WrongPin, type AppLock } from "../lib/appLock";
import { passkeyName, passkeySecret, wasDismissed } from "../lib/passkey";
import type { Unlocked } from "../lib/session";
import { AuthScreen, Shell } from "./AuthScreen";
import { Icon } from "./Icon";

interface Props {
  user: User;
  lock: AppLock;
  onUnlocked: (session: Unlocked) => void;
  onSignOut: () => void;
}

/** The app lock's screen: PIN, Face ID if it's set up, or the password. */
export function LockScreen({ user, lock, onUnlocked, onSignOut }: Props) {
  const [left, setLeft] = useState(triesLeft(lock));
  const [mode, setMode] = useState<"pin" | "password">("pin");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const face = lock.passkey ? passkeyName() : null;

  const tryPin = async (value: string) => {
    setPin(value);
    if (!isPin(value)) return;
    setBusy(true);
    setError(null);
    try {
      onUnlocked({ user, dataKey: await unlockWithPin(value) });
    } catch (e) {
      if (e instanceof WrongPin) setLeft(e.left);
      setError(e instanceof Error ? e.message : String(e));
      setPin("");
      setBusy(false);
    }
  };
  // The field is disabled while checking, which drops the keyboard focus.
  useEffect(() => {
    if (!busy && error) input.current?.focus();
  }, [busy, error]);

  const tryPasskey = useCallback(async () => {
    setError(null);
    try {
      const secret = await passkeySecret(lock.passkey!);
      onUnlocked({ user, dataKey: await unlockWithSecret(lock, secret) });
    } catch (e) {
      if (!wasDismissed(e)) setError(e instanceof Error ? e.message : String(e));
    }
  }, [lock, user, onUnlocked]);

  // Ask right away when the app comes to the front. Browsers may insist on a tap first: the button is there for that.
  const asked = useRef(false);
  useEffect(() => {
    if (!lock.passkey) return;
    const ask = () => {
      if (asked.current || document.visibilityState === "hidden") return;
      asked.current = true;
      void tryPasskey();
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => document.removeEventListener("visibilitychange", ask);
  }, [lock.passkey, tryPasskey]);

  if (mode === "password") return <AuthScreen registrationOpen={false} lockedUser={user} onUsePin={left > 0 ? () => setMode("pin") : undefined} appLocked onUnlocked={onUnlocked} onSignOut={onSignOut} />;

  return (
    <Shell title="Journaler is locked" subtitle={left > 0 ? "Enter your PIN to open your journal." : undefined}>
      <div className="form">
        {left > 0 && (
          <input
            ref={input}
            className="pin-input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            aria-label="PIN"
            // With Face ID the keyboard would only be in the way.
            autoFocus={!face}
            maxLength={PIN_LENGTH}
            value={pin}
            disabled={busy}
            onChange={(e) => void tryPin(e.target.value.replace(/\D/g, ""))}
          />
        )}
        {(error || left === 0) && (
          <p className="form-error" role="alert">
            {error ?? "Too many wrong PINs. Use your password."}
          </p>
        )}
        {busy && (
          <p className="muted small" role="status">
            Unlocking…
          </p>
        )}
        {face && (
          <button type="button" className="button primary" disabled={busy} onClick={() => void tryPasskey()}>
            <Icon name="lock" size={16} /> Use {face}
          </button>
        )}
      </div>
      <button type="button" className="link" disabled={busy} onClick={() => setMode("password")}>
        Use your password
      </button>
    </Shell>
  );
}

import { useEffect, useState, type FormEvent } from "react";
import { addPasskey, createLock, DEFAULT_LOCK_MINUTES, isPin, LOCK_MINUTES, PIN_LENGTH, removeLock, setLockMinutes, type AppLock } from "../lib/appLock";
import { rememberKey } from "../lib/keystore";
import { createPasskey, passkeyName, passkeysAvailable, passkeySecret, wasDismissed, type Passkey } from "../lib/passkey";
import { extractableKey } from "../lib/session";

interface Props {
  username: string;
  dataKey: CryptoKey;
  lock: AppLock | null;
  onChange: (lock: AppLock | null) => void;
}

const minutesLabel = (minutes: number) => (minutes === 60 ? "1 hour" : `${minutes} ${minutes === 1 ? "minute" : "minutes"}`);

/** Settings: lock the app on this device with a PIN, and Face ID where there is one. */
export function AppLockSection({ username, dataKey, lock, onChange }: Props) {
  const [setup, setSetup] = useState(false);
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Right after turning the lock on, while the key can still be wrapped once more for Face ID.
  const [offer, setOffer] = useState<CryptoKey | null>(null);
  // Made, but the browser wants another tap before it gives out the secret.
  const [made, setMade] = useState<Passkey | null>(null);
  const [canPasskey, setCanPasskey] = useState(false);
  useEffect(() => void passkeysAvailable().then(setCanPasskey), []);
  const face = passkeyName();

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      if (!wasDismissed(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const closeSetup = () => {
    setSetup(false);
    setPassword("");
    setPin("");
    setRepeat("");
    setError(null);
  };

  const turnOn = (e: FormEvent) => {
    e.preventDefault();
    if (!isPin(pin)) return setError(`The PIN needs ${PIN_LENGTH} digits.`);
    if (pin !== repeat) return setError("The PINs don't match.");
    void run(async () => {
      const { extractable } = await extractableKey(password);
      onChange(await createLock(username, extractable, pin, DEFAULT_LOCK_MINUTES));
      closeSetup();
      if (canPasskey) setOffer(extractable);
    });
  };

  const turnOnPasskey = () =>
    run(async () => {
      let passkey = made;
      let secret: Uint8Array<ArrayBuffer> | null = null;
      if (!passkey) {
        ({ passkey, secret } = await createPasskey(username));
        setMade(passkey);
      }
      secret ??= await passkeySecret(passkey);
      const next = await addPasskey(offer!, passkey, secret);
      if (next) onChange(next);
      setOffer(null);
      setMade(null);
    });

  const turnOff = () =>
    run(async () => {
      await removeLock();
      await rememberKey(username, dataKey);
      setOffer(null);
      setMade(null);
      onChange(null);
    });

  return (
    <section className="form settings-section">
      <h3>App lock on this device</h3>
      {!lock && !setup && (
        <>
          <p className="small muted">Ask for a PIN{canPasskey && ` or ${face}`} when Journaler is opened, and after a few minutes in the background.</p>
          <div>
            <button type="button" className="button small" onClick={() => setSetup(true)}>
              Set up a PIN
            </button>
          </div>
        </>
      )}
      {!lock && setup && (
        <form className="form" onSubmit={turnOn}>
          <input type="hidden" name="username" autoComplete="username" value={username} />
          <label>
            Your password
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <PinField label={`New PIN (${PIN_LENGTH} digits)`} value={pin} onChange={setPin} />
          <PinField label="Repeat the PIN" value={repeat} onChange={setRepeat} />
          <div className="dialog-actions start">
            <button type="submit" className="button small primary" disabled={busy}>
              {busy ? "Turning on…" : "Turn on"}
            </button>
            <button type="button" className="button small" disabled={busy} onClick={closeSetup}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {lock && (
        <>
          <p className="small muted">
            On, with a PIN{lock.passkey && ` and ${face}`}. Journaler also locks whenever it's closed or reloaded. After 5 wrong PINs it asks for your password.
          </p>
          {offer && !lock.passkey && (
            <div className="lock-offer">
              <p className="small">{made ? "One more step: confirm it's you." : `Unlock with ${face} too? Your device will offer to save a passkey for Journaler.`}</p>
              <div className="dialog-actions start">
                <button type="button" className="button small primary" disabled={busy} onClick={() => void turnOnPasskey()}>
                  {made ? "Confirm" : `Use ${face}`}
                </button>
                <button type="button" className="button small" disabled={busy} onClick={() => setOffer(null)}>
                  Not now
                </button>
              </div>
            </div>
          )}
          {!offer && !lock.passkey && canPasskey && <p className="small muted">To add {face}, turn the lock off and on again.</p>}
          <label className="lock-minutes">
            Lock after
            <select value={lock.minutes} onChange={(e) => void setLockMinutes(Number(e.target.value)).then((next) => next && onChange(next))}>
              {LOCK_MINUTES.map((m) => (
                <option key={m} value={m}>
                  {minutesLabel(m)}
                </option>
              ))}
            </select>
            away
          </label>
          <div>
            <button type="button" className="button small" disabled={busy} onClick={() => void turnOff()}>
              Turn off
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function PinField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label>
      {label}
      <input type="password" inputMode="numeric" autoComplete="off" maxLength={PIN_LENGTH} value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))} required />
    </label>
  );
}

import { api, type User } from "./api";
import { createAccount, parseRecoveryKey, passwordKeys, recoveryKeys, rewrapForPassword, unwrapDataKey, type NewAccount } from "./crypto";
import { forgetKey, rememberKey } from "./keystore";
import { clearCachedImages } from "./pwa";

/** An unlocked journal: who is signed in and the key that decrypts their entries. */
export interface Unlocked {
  user: User;
  dataKey: CryptoKey;
}

async function finish(user: User, dataKey: CryptoKey, remember: boolean): Promise<Unlocked> {
  if (remember) await rememberKey(user.username, dataKey);
  else await forgetKey();
  return { user, dataKey };
}

export async function login(username: string, password: string, remember: boolean): Promise<Unlocked> {
  const { kdf } = await api.params(username);
  const keys = await passwordKeys(password, kdf);
  const { user, wrappedKey } = await api.login(username, keys.authKey);
  return finish(user, await unwrapDataKey(wrappedKey, keys.wrapKey), remember);
}

/** Signed in already (valid cookie) but the key is not in memory, e.g. after a reload. */
export async function unlock(user: User, password: string, remember: boolean): Promise<Unlocked> {
  const { kdf, wrappedKey } = await api.keys();
  const keys = await passwordKeys(password, kdf);
  let dataKey: CryptoKey;
  try {
    dataKey = await unwrapDataKey(wrappedKey, keys.wrapKey);
  } catch {
    throw new Error("Incorrect password.");
  }
  return finish(user, dataKey, remember);
}

export const prepareAccount = (username: string, password: string) => createAccount(username, password);

export async function register(account: NewAccount, remember: boolean): Promise<Unlocked> {
  const { user } = await api.register(account.registration);
  return finish(user, account.dataKey, remember);
}

export async function recover(username: string, recoveryKey: string, newPassword: string, remember: boolean): Promise<Unlocked> {
  const bytes = parseRecoveryKey(recoveryKey);
  if (!bytes) throw new Error("That doesn't look like a recovery key. It has 32 letters and digits in groups of four.");
  const rec = await recoveryKeys(bytes);
  const { recoveryWrappedKey } = await api.recoverStart(username, rec.authKey);
  const extractable = await unwrapDataKey(recoveryWrappedKey, rec.wrapKey, true);
  const { update, dataKey } = await rewrapForPassword(extractable, newPassword);
  const { user } = await api.recoverFinish(username, rec.authKey, update);
  return finish(user, dataKey, remember);
}

/** The data key in a form that can be wrapped again, which takes the password. */
export async function extractableKey(password: string, incorrect = "Incorrect password.") {
  const { kdf, wrappedKey } = await api.keys();
  const keys = await passwordKeys(password, kdf);
  try {
    return { keys, extractable: await unwrapDataKey(wrappedKey, keys.wrapKey, true) };
  } catch {
    throw new Error(incorrect);
  }
}

export async function changePassword(current: string, next: string): Promise<CryptoKey> {
  const { keys, extractable } = await extractableKey(current, "Your current password is incorrect.");
  const { update, dataKey } = await rewrapForPassword(extractable, next);
  await api.changePassword(keys.authKey, update);
  return dataKey;
}

export async function logout(): Promise<void> {
  await forgetKey();
  await clearCachedImages();
  await api.logout().catch(() => {});
}

export const MIN_PASSWORD = 10;

export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters. A few unrelated words work well.`;
  if (password !== confirm) return "The passwords don't match.";
  return null;
}

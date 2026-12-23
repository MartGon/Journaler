import { DEFAULT_KDF, stretchPassword, type KdfParams } from "./kdf";

/*
 * End-to-end encryption.
 *
 *   password ──Argon2id──▶ master ──HKDF──┬─▶ authKey   (sent to the server to log in)
 *                                         └─▶ wrapKey   (never leaves the browser)
 *   recovery key ─────────────────HKDF──┬─▶ recoveryAuthKey
 *                                       └─▶ recoveryWrapKey
 *
 * A random AES-256 data key encrypts every entry. The server stores it only in wrapped
 * (encrypted) form — once under wrapKey, once under recoveryWrapKey — so changing the
 * password re-wraps one small key instead of re-encrypting the whole journal.
 */

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

const random = (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length));

interface DerivedKeys {
  /** base64; proves knowledge of the secret to the server. */
  authKey: string;
  wrapKey: CryptoKey;
}

async function splitSecret(secret: Uint8Array<ArrayBuffer>, label: string): Promise<DerivedKeys> {
  const base = await subtle.importKey("raw", secret, "HKDF", false, ["deriveBits", "deriveKey"]);
  const params = (info: string) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: encoder.encode(`journaler:${label}:${info}:v1`) });
  const authBits = await subtle.deriveBits(params("auth"), base, 256);
  const wrapKey = await subtle.deriveKey(params("wrap"), base, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
  return { authKey: toBase64(new Uint8Array(authBits)), wrapKey };
}

export async function passwordKeys(password: string, kdf: KdfParams): Promise<DerivedKeys> {
  const master = await stretchPassword(password, kdf);
  return splitSecret(new Uint8Array(master), "password");
}

export function newKdfParams(): KdfParams {
  return { ...DEFAULT_KDF, salt: toBase64(random(16)) };
}

// --- Recovery keys -------------------------------------------------------------

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_BYTES = 20; // 160 bits → 32 base32 characters

/** Formats random bytes as e.g. "7XQ2-K9MD-…" (8 groups of 4, Crockford base32). */
export function formatRecoveryKey(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += CROCKFORD[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join("-");
}

/** Parses a recovery key leniently: ignores case, spaces and dashes, accepts O/I/L lookalikes. */
export function parseRecoveryKey(text: string): Uint8Array<ArrayBuffer> | null {
  const clean = text.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== Math.ceil((RECOVERY_BYTES * 8) / 5)) return null;
  const out = new Uint8Array(RECOVERY_BYTES);
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const char of clean) {
    const digit = CROCKFORD.indexOf(char);
    if (digit < 0) return null;
    value = ((value << 5) | digit) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out[index++] = (value >>> (bits - 8)) & 0xff;
      bits -= 8;
    }
  }
  return out;
}

export const recoveryKeys = (bytes: Uint8Array<ArrayBuffer>) => splitSecret(bytes, "recovery");

// --- App lock (see appLock.ts) --------------------------------------------------

/** The wrapping key for a PIN. Stretched like the password: a PIN has few possibilities. */
export async function pinWrapKey(pin: string, kdf: KdfParams): Promise<CryptoKey> {
  return (await splitSecret(new Uint8Array(await stretchPassword(pin, kdf)), "pin")).wrapKey;
}

/** The wrapping key for the secret a passkey gives out after Face ID or a fingerprint. */
export const passkeyWrapKey = async (secret: Uint8Array<ArrayBuffer>): Promise<CryptoKey> => (await splitSecret(secret, "passkey")).wrapKey;

// --- Data key -------------------------------------------------------------------

const WRAP_AAD = encoder.encode("journaler:data-key:v1");

/** Encrypts an (extractable) data key under a wrapping key. */
export async function wrapDataKey(dataKey: CryptoKey, wrapKey: CryptoKey): Promise<string> {
  const iv = random(12);
  const wrapped = await subtle.wrapKey("raw", dataKey, wrapKey, { name: "AES-GCM", iv, additionalData: WRAP_AAD });
  const out = new Uint8Array(12 + wrapped.byteLength);
  out.set(iv);
  out.set(new Uint8Array(wrapped), 12);
  return toBase64(out);
}

/**
 * Unwraps the data key. It is non-extractable unless `extractable` is set, which is
 * only needed briefly to re-wrap it under a new password.
 */
export async function unwrapDataKey(wrapped: string, wrapKey: CryptoKey, extractable = false): Promise<CryptoKey> {
  const bytes = fromBase64(wrapped);
  try {
    return await subtle.unwrapKey(
      "raw",
      bytes.subarray(12),
      wrapKey,
      { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: WRAP_AAD },
      { name: "AES-GCM", length: 256 },
      extractable,
      ["encrypt", "decrypt"],
    );
  } catch {
    throw new Error("Could not unlock the journal with this key.");
  }
}

export interface NewAccount {
  registration: {
    username: string;
    kdf: KdfParams;
    authKey: string;
    recoveryAuthKey: string;
    wrappedKey: string;
    recoveryWrappedKey: string;
  };
  recoveryKey: string;
  dataKey: CryptoKey;
}

/** Creates every key for a new account locally. Nothing is sent until the user saves the recovery key. */
export async function createAccount(username: string, password: string): Promise<NewAccount> {
  const kdf = newKdfParams();
  const recoveryBytes = random(RECOVERY_BYTES);
  const [pw, rec] = await Promise.all([passwordKeys(password, kdf), recoveryKeys(recoveryBytes)]);
  const extractable = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const [wrappedKey, recoveryWrappedKey] = await Promise.all([wrapDataKey(extractable, pw.wrapKey), wrapDataKey(extractable, rec.wrapKey)]);
  // Keep only a non-extractable copy in memory from here on.
  const dataKey = await unwrapDataKey(wrappedKey, pw.wrapKey);
  return {
    registration: { username, kdf, authKey: pw.authKey, recoveryAuthKey: rec.authKey, wrappedKey, recoveryWrappedKey },
    recoveryKey: formatRecoveryKey(recoveryBytes),
    dataKey,
  };
}

/** Wraps an (extractable) data key under a fresh password. Returns what the server needs plus a locked-down key. */
export async function rewrapForPassword(extractableKey: CryptoKey, password: string) {
  const kdf = newKdfParams();
  const keys = await passwordKeys(password, kdf);
  const wrappedKey = await wrapDataKey(extractableKey, keys.wrapKey);
  const dataKey = await unwrapDataKey(wrappedKey, keys.wrapKey);
  return { update: { kdf, authKey: keys.authKey, wrappedKey }, dataKey };
}

// --- Entry content ----------------------------------------------------------------

const FORMAT_V1 = 1;
const entryAad = (date: string) => encoder.encode(`journaler:entry:v1:${date}`);

export interface EntryContent {
  markdown: string;
}

/**
 * Encrypts an entry. The date is bound in as associated data, so the server cannot
 * swap one day's content for another's without decryption failing.
 */
export async function encryptEntry(dataKey: CryptoKey, date: string, content: EntryContent): Promise<string> {
  const iv = random(12);
  const plaintext = encoder.encode(JSON.stringify(content));
  const ciphertext = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: entryAad(date) }, dataKey, plaintext);
  const out = new Uint8Array(1 + 12 + ciphertext.byteLength);
  out[0] = FORMAT_V1;
  out.set(iv, 1);
  out.set(new Uint8Array(ciphertext), 13);
  return toBase64(out);
}

export async function decryptEntry(dataKey: CryptoKey, date: string, payload: string): Promise<EntryContent> {
  const bytes = fromBase64(payload);
  if (bytes[0] !== FORMAT_V1) throw new Error("Unknown entry format.");
  let plaintext: ArrayBuffer;
  try {
    plaintext = await subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(1, 13), additionalData: entryAad(date) }, dataKey, bytes.subarray(13));
  } catch {
    throw new Error("This entry could not be decrypted.");
  }
  const content = JSON.parse(decoder.decode(plaintext)) as EntryContent;
  return { markdown: typeof content.markdown === "string" ? content.markdown : "" };
}

// --- Images -----------------------------------------------------------------------

const imageAad = (id: string) => encoder.encode(`journaler:image:v1:${id}`);

/**
 * Encrypts image bytes, bound to the image's id. The MIME type travels inside the
 * ciphertext so the server doesn't learn even the format.
 */
export async function encryptImage(dataKey: CryptoKey, id: string, mime: string, bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const type = encoder.encode(mime);
  if (type.length > 255) throw new Error("Invalid image type.");
  const plaintext = new Uint8Array(1 + type.length + bytes.length);
  plaintext[0] = type.length;
  plaintext.set(type, 1);
  plaintext.set(bytes, 1 + type.length);
  const iv = random(12);
  const ciphertext = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: imageAad(id) }, dataKey, plaintext);
  const out = new Uint8Array(1 + 12 + ciphertext.byteLength);
  out[0] = FORMAT_V1;
  out.set(iv, 1);
  out.set(new Uint8Array(ciphertext), 13);
  return out;
}

export async function decryptImage(dataKey: CryptoKey, id: string, payload: Uint8Array<ArrayBuffer>): Promise<{ mime: string; bytes: Uint8Array<ArrayBuffer> }> {
  if (payload[0] !== FORMAT_V1) throw new Error("Unknown image format.");
  let plaintext: Uint8Array<ArrayBuffer>;
  try {
    plaintext = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: payload.subarray(1, 13), additionalData: imageAad(id) }, dataKey, payload.subarray(13)));
  } catch {
    throw new Error("This image could not be decrypted.");
  }
  const length = plaintext[0]!;
  return { mime: decoder.decode(plaintext.subarray(1, 1 + length)), bytes: plaintext.subarray(1 + length) };
}

// --- Small JSON documents (settings, personal dictionary) ---------------------------

const documentAad = (name: string) => encoder.encode(`journaler:document:v1:${name}`);

export async function encryptDocument(dataKey: CryptoKey, name: string, value: unknown): Promise<string> {
  const iv = random(12);
  const ciphertext = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: documentAad(name) }, dataKey, encoder.encode(JSON.stringify(value)));
  const out = new Uint8Array(1 + 12 + ciphertext.byteLength);
  out[0] = FORMAT_V1;
  out.set(iv, 1);
  out.set(new Uint8Array(ciphertext), 13);
  return toBase64(out);
}

export async function decryptDocument(dataKey: CryptoKey, name: string, payload: string): Promise<unknown> {
  const bytes = fromBase64(payload);
  if (bytes[0] !== FORMAT_V1) throw new Error("Unknown document format.");
  try {
    const plaintext = await subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(1, 13), additionalData: documentAad(name) }, dataKey, bytes.subarray(13));
    return JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new Error("Your settings could not be decrypted.");
  }
}

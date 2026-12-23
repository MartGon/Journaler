import { fromBase64, toBase64 } from "./crypto";

/*
 * Face ID, Touch ID and the like, through a passkey made for this purpose. The server
 * isn't involved: the passkey's PRF extension gives out the same secret every time,
 * but only after the device has recognised its owner, and that secret unwraps the key.
 */

export interface Passkey {
  /** base64 */
  id: string;
  /** base64; what the secret is derived from. */
  salt: string;
}

/** Whether this device can recognise its owner. Whether it gives out a secret shows only on trying. */
export async function passkeysAvailable(): Promise<boolean> {
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** What people call it on this device. */
export function passkeyName(platform = navigator.platform): string {
  if (/iPhone|iPad/.test(platform)) return "Face ID";
  if (/Mac/.test(platform)) return navigator.maxTouchPoints > 1 ? "Face ID" : "Touch ID";
  if (/Win/.test(platform)) return "Windows Hello";
  return "fingerprint or face";
}

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));
const NOT_SUPPORTED = "This device can't unlock Journaler this way. The PIN keeps working.";

function secretOf(credential: Credential | null): Uint8Array<ArrayBuffer> | null {
  const first = (credential as PublicKeyCredential | null)?.getClientExtensionResults().prf?.results?.first;
  if (!first) return null;
  return first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer as ArrayBuffer, first.byteOffset, first.byteLength).slice();
}

/** Makes a passkey. Some browsers give its secret right away; otherwise ask with `passkeySecret`. */
export async function createPasskey(username: string): Promise<{ passkey: Passkey; secret: Uint8Array<ArrayBuffer> | null }> {
  const salt = random(32);
  const credential = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Journaler" },
      user: { id: random(16), name: username, displayName: `${username} (app lock)` },
      challenge: random(32),
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      extensions: { prf: { eval: { first: salt } } },
    },
  })) as PublicKeyCredential | null;
  if (!credential || !credential.getClientExtensionResults().prf?.enabled) throw new Error(NOT_SUPPORTED);
  return { passkey: { id: toBase64(new Uint8Array(credential.rawId)), salt: toBase64(salt) }, secret: secretOf(credential) };
}

/** Asks the device to recognise its owner, and returns the passkey's secret. */
export async function passkeySecret({ id, salt }: Passkey): Promise<Uint8Array<ArrayBuffer>> {
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: "public-key", id: fromBase64(id), transports: ["internal"] }],
      userVerification: "required",
      extensions: { prf: { eval: { first: fromBase64(salt) } } },
    },
  });
  const secret = secretOf(credential);
  if (!secret) throw new Error(NOT_SUPPORTED);
  return secret;
}

/** Dismissed by the person, timed out, or asked without a tap: nothing to report. */
export const wasDismissed = (error: unknown) => error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "AbortError");

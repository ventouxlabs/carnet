/** Field-level encryption for offline-queue payloads at rest.
 *
 * The capture queue lives in AsyncStorage (see queue.ts), which on Android is
 * an unencrypted SQLite file inside the app sandbox. Its payloads hold raw idea
 * text, voice transcripts, and OCR'd business-card PII (names, emails, phone
 * numbers) — readable via `adb pull` on a rooted or debug device, or by a
 * privileged malicious app. This module seals those payloads so a raw storage
 * dump yields ciphertext.
 *
 * Deliberately NOT applied to the written vault files: those are the user's
 * plaintext Obsidian vault by design (issue #86 scope).
 *
 * ## Construction
 *
 * AES-256-CBC with a per-record random IV, then HMAC-SHA256 over `iv || ct`
 * (encrypt-then-MAC, the composition order that is generically secure). The
 * master key is 256 random bits held in expo-secure-store — Android Keystore
 * backed — and never touches AsyncStorage. Separate encryption and MAC keys are
 * derived from it so the same key material is never used for two purposes.
 *
 * AES-GCM would be the more usual choice and is what issue #86 proposed via
 * expo-crypto, but expo-crypto provides no cipher at all — only digests and
 * random bytes. The pure-JS cipher first used here, crypto-js, has no
 * authenticated mode, so encrypt-then-MAC is assembled explicitly. @noble/ciphers
 * does have GCM, but the construction stays: rows and drafts sealed by earlier
 * builds must keep opening, and an earlier build must be able to open these.
 *
 * ## Why @noble for the primitives but expo-crypto for the randomness
 *
 * React Native/Hermes exposes no `globalThis.crypto`, so noble's own
 * `randomBytes` throws on-device. Every random value here therefore comes from
 * expo-crypto's `getRandomBytesAsync`, which reads the platform CSPRNG. */
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { cbc } from "@noble/ciphers/aes.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes } from "./byteEncoding";

/** SecureStore entry holding the base64 master key. Versioned: a future
 * construction change ships a new alias rather than reinterpreting these bytes. */
const KEY_ALIAS = "carnet.queue.key.v1";

/** Envelope discriminator. Also the version marker — `decryptPayload` refuses
 * anything it does not recognize rather than guessing at the layout. */
const ENVELOPE_TAG = "carnet-q1";

/** Master key length in bytes (256-bit). */
const KEY_BYTES = 32;

/** AES block size in bytes — the IV is exactly one block. */
const IV_BYTES = 16;

/** Length of the base64 encoding of {@link IV_BYTES} bytes, padding included
 * (ceil(16/3)*4 = 24). Used to length-check the encoded IV field. */
const IV_B64_LENGTH = Math.ceil(IV_BYTES / 3) * 4;

/** Domain-separation labels, so the encryption key and the MAC key derived from
 * one master are independent. */
const ENC_LABEL = "carnet-queue-enc-v1";
const MAC_LABEL = "carnet-queue-mac-v1";

interface QueueKeys {
  enc: Uint8Array;
  mac: Uint8Array;
}

/** The key could not be obtained: the keystore failed, or its entry is corrupt.
 *
 * Says nothing about the sealed data, which may open fine once the key can be
 * read again, so callers must NOT treat it as an unreadable payload. A key that
 * is simply gone does not raise this: SecureStore returns null, a new key is
 * made, and data sealed under the old one fails authentication for good. */
export class QueueKeyUnavailableError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "QueueKeyUnavailableError";
  }
}

/** In-flight/settled key derivation. SecureStore reads hit the Android Keystore
 * and the queue seals every row on every write, so this is cached.
 *
 * The cached value is the PROMISE, not the resolved keys, and it is installed
 * synchronously before the first await. That is load-bearing, not a style
 * choice: saveRows seals rows via `Promise.all`, so on first run every callback
 * reaches this point before any await resolves. Caching the resolved value
 * instead would let each of them observe an empty cache, generate its own
 * master key, and persist it — rows would be sealed under different keys and
 * every one but the last writer's would become permanently unreadable. */
let keysPromise: Promise<QueueKeys> | null = null;

/** Drop the cached key material. Exported for tests, which simulate reinstall
 * and key-rotation by clearing the SecureStore stub between cases. */
export function __resetQueueKeyCache(): void {
  keysPromise = null;
}

/** HMAC-SHA256 of `message` as UTF-8. Note noble takes the key first. */
function hmacSha256(key: Uint8Array, message: string): Uint8Array {
  return hmac(sha256, key, utf8ToBytes(message));
}

/** The master key's bytes, or null when the stored entry is not one. */
function parseMasterKey(stored: string): Uint8Array | null {
  try {
    const bytes = base64ToBytes(stored);
    return bytes.length === KEY_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/** Read the master key, generating and persisting one only on genuine first use.
 *
 * A present-but-malformed entry is treated as corruption and raised, NOT
 * silently replaced. Overwriting it would mint a key that cannot open any
 * already-sealed row, and drainQueue removes rows that fail authentication, so
 * that would quietly delete every queued capture. Failing loudly (as
 * QueueKeyUnavailableError) makes drainQueue keep the rows. */
async function loadOrCreateMasterKey(): Promise<Uint8Array> {
  const existing = await SecureStore.getItemAsync(KEY_ALIAS);
  if (existing) {
    const parsed = parseMasterKey(existing);
    if (parsed) return parsed;
    throw new Error("queueCrypto: master key entry is corrupt");
  }
  const fresh = await Crypto.getRandomBytesAsync(KEY_BYTES);
  await SecureStore.setItemAsync(KEY_ALIAS, bytesToBase64(fresh));
  return fresh;
}

function getKeys(): Promise<QueueKeys> {
  if (!keysPromise) {
    keysPromise = loadOrCreateMasterKey()
      .then((master) => ({
        enc: hmacSha256(master, ENC_LABEL),
        mac: hmacSha256(master, MAC_LABEL),
      }))
      .catch((e: unknown) => {
        // Never cache a rejection: a keystore that was momentarily unavailable
        // must be retryable, not permanently poisoned for the process lifetime.
        keysPromise = null;
        throw new QueueKeyUnavailableError(e);
      });
  }
  return keysPromise;
}

/** True when `value` looks like an envelope this module produced.
 *
 * Used by the queue's migration path to tell a sealed payload from a legacy
 * plaintext one. Shape-only — it does not verify the MAC, so a `true` result
 * means "attempt decryption", not "authentic". */
export function isEncryptedEnvelope(value: string): boolean {
  if (!value.startsWith(`${ENVELOPE_TAG}:`)) return false;
  return value.split(":").length === 4;
}

/** Seal a payload string into `carnet-q1:<iv>:<ciphertext>:<mac>` (base64 parts). */
export async function encryptPayload(plaintext: string): Promise<string> {
  const { enc, mac } = await getKeys();
  const iv = await Crypto.getRandomBytesAsync(IV_BYTES);
  const ivB64 = bytesToBase64(iv);
  // PKCS#7 padding is cbc's default.
  const ctB64 = bytesToBase64(cbc(enc, iv).encrypt(utf8ToBytes(plaintext)));
  const macB64 = bytesToBase64(hmacSha256(mac, macInput(ivB64, ctB64)));
  return [ENVELOPE_TAG, ivB64, ctB64, macB64].join(":");
}

/** The exact byte string the MAC covers.
 *
 * The IV must be authenticated alongside the ciphertext — authenticating the
 * ciphertext alone leaves the IV malleable, which flips bits in the first
 * plaintext block undetected.
 *
 * The `:` separators are what make this encoding canonical, and they are not
 * decorative. A bare `ivB64 + ctB64` concatenation does not authenticate where
 * one field ends and the next begins, so an attacker can shift characters
 * across the boundary and produce a different (iv, ciphertext) pair with an
 * identical MAC input — the tag still verifies. `:` is outside the base64
 * alphabet, so including the separators pins the split unambiguously. The
 * version tag is bound in for the same reason: it stops an envelope from being
 * reinterpreted under a future format. */
function macInput(ivB64: string, ctB64: string): string {
  return `${ENVELOPE_TAG}:${ivB64}:${ctB64}`;
}

/** Length-independent comparison over the whole tag, so MAC verification does
 * not short-circuit on the first differing character.
 *
 * Not genuinely constant-time — it early-returns on a length mismatch, and JS
 * string representation and JIT behavior make real timing guarantees
 * impossible without byte arrays. That is acceptable here: the threat model is
 * a one-time offline read of the storage file, which gives an attacker no
 * repeatable timing oracle to measure. Do not reuse this where one exists. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Open an envelope produced by {@link encryptPayload}.
 *
 * Throws on a malformed envelope, a failed MAC, or undecodable plaintext, and
 * {@link QueueKeyUnavailableError} when the key itself could not be read —
 * never returns a partially-trusted value. Callers decide whether a bad row is
 * dropped or surfaced; silently returning "" would make a tampered payload look
 * like an empty capture. */
export async function decryptPayload(sealed: string): Promise<string> {
  if (!isEncryptedEnvelope(sealed)) {
    throw new Error("queueCrypto: not an encrypted payload envelope");
  }
  const [, ivB64, ctB64, macB64] = sealed.split(":");
  if (!ivB64 || !ctB64 || !macB64) {
    throw new Error("queueCrypto: malformed envelope");
  }
  const { enc, mac } = await getKeys();

  // Verify BEFORE decrypting — the whole point of encrypt-then-MAC is that
  // attacker-controlled bytes never reach the cipher or the padding check.
  const expected = bytesToBase64(hmacSha256(mac, macInput(ivB64, ctB64)));
  if (!timingSafeEqual(expected, macB64)) {
    throw new Error("queueCrypto: payload failed authentication");
  }

  // The MAC above already binds the field boundaries; this is defense in depth
  // against a future change to that encoding.
  if (ivB64.length !== IV_B64_LENGTH) {
    throw new Error("queueCrypto: bad IV length");
  }
  let plain: Uint8Array;
  try {
    plain = cbc(enc, base64ToBytes(ivB64)).decrypt(base64ToBytes(ctB64));
  } catch {
    // Behind a valid MAC, a partial block or bad padding means whoever sealed
    // this got it wrong; there is no content to recover.
    throw new Error("queueCrypto: payload did not decrypt");
  }
  try {
    return bytesToUtf8(plain);
  } catch {
    // Malformed UTF-8 after a valid MAC means the stored bytes were corrupted
    // in place rather than forged; still not safe to hand back.
    throw new Error("queueCrypto: payload did not decode as UTF-8");
  }
}

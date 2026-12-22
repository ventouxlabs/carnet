/** Both-ways compatibility between queueCrypto and crypto-js, the library that
 * shipped builds up to 0.12.2 seal with: an upgrade must read their rows, and a
 * rollback must read ours. `sealOld` and `openOld` are that build's code.
 *
 * Goes away with crypto-js in phase 3 of the crypto-js replacement plan; the
 * committed vectors in queueCrypto.vectors.test.ts stay. */
import AES from "crypto-js/aes";
import Base64 from "crypto-js/enc-base64";
import Hex from "crypto-js/enc-hex";
import Utf8 from "crypto-js/enc-utf8";
import HmacSHA256 from "crypto-js/hmac-sha256";
import SHA256 from "crypto-js/sha256";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Deterministic byte stream, so a failure reproduces from its case number. */
const stream = vi.hoisted(() => ({ next: (_n: number): Uint8Array => new Uint8Array() }));
vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: async (n: number) => stream.next(n),
}));

const secureStore = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => secureStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    secureStore.set(k, v);
  },
}));
vi.mock("./writer", () => ({}));
vi.mock("./vaultRoot", () => ({}));

import { sha256Base64Bytes } from "./mdcrmCapturePackage";
import { __resetQueueKeyCache, decryptPayload, encryptPayload } from "./queueCrypto";

const CASES = Number(process.env.CRYPTO_INTEROP_CASES ?? 100);
const TIMEOUT_MS = 60_000;
const KEY_ALIAS = "carnet.queue.key.v1";

function seed(label: string): void {
  let counter = 0;
  stream.next = (n) => {
    const parts: Buffer[] = [];
    for (let have = 0; have < n; have += 32) {
      parts.push(createHash("sha256").update(`${label}:${counter++}`).digest());
    }
    return new Uint8Array(Buffer.concat(parts).subarray(0, n));
  };
}

const randomInt = (below: number) =>
  Buffer.from(stream.next(4)).readUInt32LE(0) % below;

/** Code points from every UTF-8 length, plus the awkward ones. */
function randomText(): string {
  const length = randomInt(randomInt(10) === 0 ? 3000 : 80);
  let text = "";
  for (let i = 0; i < length; i++) {
    const range = randomInt(6);
    if (range === 0) text += String.fromCodePoint(randomInt(0x80));
    else if (range === 1) text += String.fromCodePoint(0x80 + randomInt(0x780));
    else if (range === 2) text += String.fromCodePoint(0x800 + randomInt(0xd000));
    else if (range === 3) text += String.fromCodePoint(0xe000 + randomInt(0x2000));
    else if (range === 4) text += String.fromCodePoint(0x10000 + randomInt(0x100000));
    else text += "\ufeff%\u0000\u2028é"[randomInt(5)];
  }
  return text;
}

function oldKeys(masterB64: string) {
  const master = Base64.parse(masterB64);
  return {
    enc: HmacSHA256("carnet-queue-enc-v1", master),
    mac: HmacSHA256("carnet-queue-mac-v1", master),
  };
}

function sealOld(plaintext: string, masterB64: string, iv: Uint8Array): string {
  const { enc, mac } = oldKeys(masterB64);
  const ivWords = Hex.parse(Buffer.from(iv).toString("hex"));
  const encrypted = AES.encrypt(Utf8.parse(plaintext), enc, { iv: ivWords });
  const body = `carnet-q1:${Base64.stringify(ivWords)}:${Base64.stringify(encrypted.ciphertext)}`;
  return `${body}:${Base64.stringify(HmacSHA256(body, mac))}`;
}

function openOld(sealed: string, masterB64: string): string {
  const { enc, mac } = oldKeys(masterB64);
  const [tag, iv, ct, macB64] = sealed.split(":");
  expect(Base64.stringify(HmacSHA256(`${tag}:${iv}:${ct}`, mac))).toBe(macB64);
  return Utf8.stringify(
    AES.decrypt({ ciphertext: Base64.parse(ct) } as never, enc, { iv: Base64.parse(iv) }),
  );
}

beforeEach(() => {
  secureStore.clear();
  __resetQueueKeyCache();
});

describe("queueCrypto and crypto-js", () => {
  it(`open each other's envelopes (${CASES} random texts and keys)`, async () => {
    for (let i = 0; i < CASES; i++) {
      seed(`case ${i}`);
      const plaintext = randomText();
      const master = Buffer.from(stream.next(32)).toString("base64");
      secureStore.set(KEY_ALIAS, master);
      __resetQueueKeyCache();

      const iv = stream.next(16);
      const old = sealOld(plaintext, master, iv);
      expect(await decryptPayload(old), `case ${i}: old to new`).toBe(plaintext);

      const live = stream.next;
      stream.next = () => iv;
      const sealed = await encryptPayload(plaintext);
      stream.next = live;
      expect(sealed, `case ${i}: same bytes`).toBe(old);
      expect(openOld(sealed, master), `case ${i}: new to old`).toBe(plaintext);
    }
  }, TIMEOUT_MS);

  it("a master key minted here is readable by crypto-js", async () => {
    seed("mint");
    const sealed = await encryptPayload("première note 🙂");
    expect(openOld(sealed, secureStore.get(KEY_ALIAS)!)).toBe("première note 🙂");
  });

  it("agree on package hashes", () => {
    seed("hash");
    for (let i = 0; i < CASES; i++) {
      const base64 = Buffer.from(stream.next(randomInt(400))).toString("base64");
      expect(sha256Base64Bytes(base64), `case ${i}`).toBe(
        SHA256(Base64.parse(base64)).toString(Hex),
      );
    }
  });
});

describe("an envelope has one spelling", () => {
  it("rejects every single-character change", async () => {
    seed("spelling");
    const sealed = await encryptPayload("texte à protéger");
    const candidates = new Set<string>();
    for (let i = 0; i < sealed.length; i++) {
      candidates.add(sealed.slice(0, i) + sealed.slice(i + 1));
      for (const c of "AQg9+/=: \n") {
        candidates.add(sealed.slice(0, i) + c + sealed.slice(i + 1));
        candidates.add(sealed.slice(0, i) + c + sealed.slice(i));
      }
    }
    for (const c of ["=", "A", "\n", " "]) candidates.add(sealed + c);
    candidates.delete(sealed);
    for (const candidate of candidates) {
      await expect(decryptPayload(candidate), JSON.stringify(candidate)).rejects.toThrow(
        /^queueCrypto: /,
      );
    }
  }, TIMEOUT_MS);

  it("rejects a non-canonical field even behind a valid MAC", async () => {
    seed("noncanonical");
    const master = Buffer.from(stream.next(32)).toString("base64");
    secureStore.set(KEY_ALIAS, master);
    const [tag, iv, ct] = sealOld("abc", master, stream.next(16)).split(":");
    const { mac } = oldKeys(master);
    // Same bytes to a lenient decoder: the bits before the padding are unused.
    const bump = (b64: string) => {
      const last = b64.indexOf("=") - 1;
      return b64.slice(0, last) + String.fromCharCode(b64.charCodeAt(last) + 1) + b64.slice(last + 1);
    };
    for (const body of [`${tag}:${bump(iv)}:${ct}`, `${tag}:${iv}:${bump(ct)}`, `${tag}:${iv}:${ct}\n`]) {
      const sealed = `${body}:${Base64.stringify(HmacSHA256(body, mac))}`;
      await expect(decryptPayload(sealed)).rejects.toThrow(/did not decrypt/);
    }
  });
});

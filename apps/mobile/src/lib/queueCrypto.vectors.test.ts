/** Byte-compatibility contract for the `carnet-q1:` envelope (phase 1 of the
 * crypto-js replacement plan). Everything expected here is a committed literal
 * or comes from node:crypto, and the module is driven only through its public
 * API, so these tests must pass unmodified after a library swap. */
import { createCipheriv, createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const random = vi.hoisted(() => ({ queue: [] as Uint8Array[] }));
vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: async (n: number) => {
    const next = random.queue.shift();
    if (!next || next.length !== n) {
      throw new Error(`test: unexpected request for ${n} random bytes`);
    }
    return next;
  },
}));

const secureStore = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => secureStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    secureStore.set(k, v);
  },
}));

import { CRYPTO_VECTORS } from "./cryptoVectors.fixture";
import {
  __resetQueueKeyCache,
  decryptPayload,
  encryptPayload,
  isEncryptedEnvelope,
} from "./queueCrypto";

const KEY_ALIAS = "carnet.queue.key.v1";
const { masterKeyB64, encKeyHex, macKeyHex, envelopes, hostile } = CRYPTO_VECTORS;
const master = Buffer.from(masterKeyB64, "base64");

/** The committed multi-block envelope, split into its four fields. */
const sample = envelopes.find((v) => v.name === "multi-block")!;
const [tag, ivB64, ctB64, macB64] = sample.envelope.split(":");

function flipBit(b64: string, index = 0): string {
  const bytes = Buffer.from(b64, "base64");
  bytes[index] ^= 0x01;
  return bytes.toString("base64");
}

/** Rejecting and yielding nothing are both acceptable; content is not.
 * crypto-js does not validate PKCS#7 padding or the block length, so today
 * these resolve to "". A stricter library may throw instead. */
async function expectNoContent(sealed: string): Promise<void> {
  const outcome = await decryptPayload(sealed).then(
    (value) => ({ value }),
    () => ({ value: "" }),
  );
  expect(outcome.value).toBe("");
}

beforeEach(() => {
  secureStore.clear();
  secureStore.set(KEY_ALIAS, masterKeyB64);
  random.queue = [];
  __resetQueueKeyCache();
});

describe("committed vectors agree with node:crypto", () => {
  const derive = (label: string) =>
    createHmac("sha256", master).update(label).digest("hex");

  it("derives both keys as HMAC-SHA256(key=master, message=label)", () => {
    expect(derive("carnet-queue-enc-v1")).toBe(encKeyHex);
    expect(derive("carnet-queue-mac-v1")).toBe(macKeyHex);
  });

  it.each(envelopes)("$name", ({ plaintext, ivHex, envelope }) => {
    const iv = Buffer.from(ivHex, "hex");
    const cipher = createCipheriv("aes-256-cbc", Buffer.from(encKeyHex, "hex"), iv);
    const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const body = `carnet-q1:${iv.toString("base64")}:${ct.toString("base64")}`;
    const tagB64 = createHmac("sha256", Buffer.from(macKeyHex, "hex"))
      .update(body)
      .digest("base64");
    expect(`${body}:${tagB64}`).toBe(envelope);
  });
});

describe("queueCrypto against crypto-js envelopes", () => {
  it.each(envelopes)("opens the stored envelope: $name", async ({ plaintext, envelope }) => {
    expect(isEncryptedEnvelope(envelope)).toBe(true);
    await expect(decryptPayload(envelope)).resolves.toBe(plaintext);
  });

  it.each(envelopes)("seals byte for byte: $name", async ({ plaintext, ivHex, envelope }) => {
    random.queue = [new Uint8Array(Buffer.from(ivHex, "hex"))];
    await expect(encryptPayload(plaintext)).resolves.toBe(envelope);
  });

  it("persists a freshly minted master key as standard base64", async () => {
    secureStore.clear();
    random.queue = [
      new Uint8Array(master),
      new Uint8Array(Buffer.from(sample.ivHex, "hex")),
    ];
    await expect(encryptPayload(sample.plaintext)).resolves.toBe(sample.envelope);
    expect([...secureStore]).toEqual([[KEY_ALIAS, masterKeyB64]]);
  });
});

describe("queueCrypto authentication failures", () => {
  it.each([
    ["iv", [tag, flipBit(ivB64), ctB64, macB64]],
    ["ciphertext", [tag, ivB64, flipBit(ctB64), macB64]],
    // Damages the final block, so decrypting first would break the padding.
    ["last ciphertext block", [tag, ivB64, flipBit(ctB64, Buffer.from(ctB64, "base64").length - 1), macB64]],
    ["mac", [tag, ivB64, ctB64, flipBit(macB64)]],
    ["shifted field boundary", [tag, ivB64 + ctB64.slice(0, 4), ctB64.slice(4), macB64]],
  ])("rejects a changed %s", async (_name, fields) => {
    await expect(decryptPayload(fields.join(":"))).rejects.toThrow(/failed authentication/);
  });

  it("reports authentication, not decoding, when both would fail", async () => {
    const forged = hostile.invalidUtf8.split(":");
    forged[3] = flipBit(forged[3]);
    await expect(decryptPayload(forged.join(":"))).rejects.toThrow(/failed authentication/);
  });
});

describe("queueCrypto malformed envelopes", () => {
  it.each([
    ["missing mac", [tag, ivB64, ctB64].join(":")],
    ["extra field", `${sample.envelope}:x`],
    ["wrong tag with a valid MAC", hostile.wrongTag],
  ])("rejects the shape: %s", async (_name, sealed) => {
    await expect(decryptPayload(sealed)).rejects.toThrow(/not an encrypted payload envelope/);
  });

  it.each([
    ["iv", [tag, "", ctB64, macB64]],
    ["ciphertext", [tag, ivB64, "", macB64]],
    ["mac", [tag, ivB64, ctB64, ""]],
  ])("rejects an empty %s field", async (_name, fields) => {
    await expect(decryptPayload(fields.join(":"))).rejects.toThrow(/malformed envelope/);
  });

  it("rejects an over-long IV field even with a valid MAC", async () => {
    await expect(decryptPayload(hostile.overLongIvField)).rejects.toThrow(/bad IV length/);
  });

  it("rejects invalid UTF-8 behind a valid MAC", async () => {
    await expect(decryptPayload(hostile.invalidUtf8)).rejects.toThrow(/UTF-8/);
  });

  it("yields no content for bad padding behind a valid MAC", async () => {
    await expectNoContent(hostile.badPadding);
  });

  it("yields no content for a truncated ciphertext behind a valid MAC", async () => {
    await expectNoContent(hostile.truncatedCiphertext);
  });
});

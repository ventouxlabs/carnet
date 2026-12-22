// Writes src/lib/cryptoVectors.fixture.ts: known-answer vectors produced by
// crypto-js, the library the shipped builds sealed data with (phase 1 of
// .claude/PRPs/plans/crypto-js-replacement.plan.md). Each value is also checked
// against node:crypto before it is written.
//
// Run by hand from apps/mobile: `node scripts/gen-crypto-vectors.mjs`. Nothing
// in the app or the tests imports it, so it never reaches the bundle. The
// output is committed and is the contract: do not regenerate it to make a
// failing test pass. It goes away together with crypto-js (phase 3).
//
// Every key and IV below is a fake, readable test value.
import { strict as assert } from "node:assert";
import { createCipheriv, createHash, createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";

import CryptoJS from "crypto-js";

const { AES, HmacSHA256, SHA256, enc } = CryptoJS;

const MASTER = Buffer.from("carnet-fake-test-master-key-0000", "ascii");
assert.equal(MASTER.length, 32);

const words = (buf) => enc.Hex.parse(buf.toString("hex"));
const b64 = (wordArray) => enc.Base64.stringify(wordArray);

function derive(label) {
  const hex = HmacSHA256(label, words(MASTER)).toString(enc.Hex);
  assert.equal(hex, createHmac("sha256", MASTER).update(label).digest("hex"));
  return Buffer.from(hex, "hex");
}
const ENC = derive("carnet-queue-enc-v1");
const MAC = derive("carnet-queue-mac-v1");

function mac(input) {
  const out = b64(HmacSHA256(input, words(MAC)));
  assert.equal(out, createHmac("sha256", MAC).update(input).digest("base64"));
  return out;
}

const fakeIv = (n) => Buffer.from(`FAKE-TEST-IV-${String(n).padStart(3, "0")}`, "ascii");

/** Envelope over arbitrary ciphertext bytes, with a genuine MAC. */
function authenticated(iv, ct, tag = "carnet-q1", ivField = iv.toString("base64")) {
  const body = `${tag}:${ivField}:${ct.toString("base64")}`;
  return `${body}:${mac(body)}`;
}

function nodeEncrypt(iv, plain, autoPadding = true) {
  const cipher = createCipheriv("aes-256-cbc", ENC, iv);
  cipher.setAutoPadding(autoPadding);
  return Buffer.concat([cipher.update(plain), cipher.final()]);
}

const PLAINTEXTS = [
  ["empty", ""],
  ["1 byte", "a"],
  ["15 bytes", "abcdefghijklmno"],
  ["16 bytes", "abcdefghijklmnop"],
  ["17 bytes", "abcdefghijklmnopq"],
  ["multi-block", "The quick brown fox jumps over the lazy dog. ".repeat(4)],
  ["multi-byte UTF-8", "caf\u00e9 \u2014 na\u00efve \u2014 \u65e5\u672c\u8a9e \u2014 \u{1f510}\u{1f642}"],
  ["leading byte order mark", "\ufeffkept as written"],
  ["control characters", "line1\nline2\ttabbed\r\n\u0000end"],
  ["queue-shaped JSON", JSON.stringify({ text: "fake idea", tags: ["x"] })],
];

const envelopes = PLAINTEXTS.map(([name, plaintext], i) => {
  const iv = fakeIv(i);
  const ct = AES.encrypt(enc.Utf8.parse(plaintext), words(ENC), { iv: words(iv) }).ciphertext;
  assert.equal(b64(ct), nodeEncrypt(iv, Buffer.from(plaintext, "utf8")).toString("base64"));
  return {
    name,
    plaintext,
    ivHex: iv.toString("hex"),
    envelope: authenticated(iv, Buffer.from(b64(ct), "base64")),
  };
});

// Hostile envelopes: authentic MAC, unusable content.
const iv = fakeIv(900);
const twoBlocks = nodeEncrypt(iv, Buffer.alloc(16, "a"));
const hostile = {
  // Final plaintext byte 0xff is not a PKCS#7 padding length.
  badPadding: authenticated(iv, nodeEncrypt(iv, Buffer.alloc(16, 0xff), false)),
  // Not a multiple of the block size.
  truncatedCiphertext: authenticated(iv, twoBlocks.subarray(0, 31)),
  invalidUtf8: authenticated(iv, nodeEncrypt(iv, Buffer.from([0xc3, 0x28]))),
  overLongIvField: authenticated(iv, twoBlocks, "carnet-q1", `${iv.toString("base64")}AAAA`),
  wrongTag: authenticated(iv, twoBlocks, "carnet-q2"),
};

/** Same byte pattern as the test builds for the image-sized case. */
const large = Buffer.alloc(1_048_577);
for (let i = 0; i < large.length; i++) large[i] = (i * 31 + 7) & 0xff;
const sha = (buf) => {
  const out = SHA256(enc.Base64.parse(buf.toString("base64"))).toString(enc.Hex);
  assert.equal(out, createHash("sha256").update(buf).digest("hex"));
  return out;
};

const fixture = {
  masterKeyB64: MASTER.toString("base64"),
  encKeyHex: ENC.toString("hex"),
  macKeyHex: MAC.toString("hex"),
  envelopes,
  hostile,
  sha256: {
    empty: sha(Buffer.alloc(0)),
    binaryBase64: Buffer.from([0, 255, 128, 10, 13, 200, 1]).toString("base64"),
    binary: sha(Buffer.from([0, 255, 128, 10, 13, 200, 1])),
    largeLength: large.length,
    large: sha(large),
  },
};

// Escape everything outside printable ASCII so no invisible character (such as
// the byte order mark) can be lost by an editor.
const json = JSON.stringify(fixture, null, 2).replace(
  /[^\n\x20-\x7e]/g,
  (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
);
writeFileSync(
  new URL("../src/lib/cryptoVectors.fixture.ts", import.meta.url),
  `// Generated once by scripts/gen-crypto-vectors.mjs from crypto-js. Committed\n` +
    `// literals: do not regenerate to make a failing test pass. Fake keys only.\n` +
    `export const CRYPTO_VECTORS = ${json} as const;\n`,
);

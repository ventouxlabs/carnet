/** Base64 and UTF-8 conversions between strings and `Uint8Array`, for the
 * modules that feed bytes to `@noble/*` (which takes nothing else).
 *
 * ## Why not `atob` or `TextDecoder`
 *
 * `atob` is forgiving: it accepts whitespace, missing padding and non-zero
 * trailing bits, so several strings decode to the same bytes. Sealed payloads
 * need the opposite, hence the strict decoder here.
 *
 * Hermes ships no native `TextDecoder`; Expo installs a JS one that strips a
 * leading byte order mark and replaces bad bytes unless told not to.
 * `TextEncoder` turns a lone surrogate into U+FFFD, silently changing the text.
 * The URI functions are native, strict in both directions and keep the mark,
 * and they are what crypto-js used, so stored data reads back the same. */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const PAD = 0x3d; // "="
const INVALID = 0xff;

const ENCODE = Uint8Array.from(ALPHABET, (c) => c.charCodeAt(0));
const DECODE = new Uint8Array(256).fill(INVALID);
ENCODE.forEach((code, value) => {
  DECODE[code] = value;
});

/** Characters per `fromCharCode` call: a whole payload would overflow the
 * argument limit. */
const CHUNK = 8192;

/** One character per byte, U+0000 to U+00FF. */
function bytesToBinaryString(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]));
  }
  return parts.join("");
}

/** Standard, padded base64. */
export function bytesToBase64(bytes: Uint8Array): string {
  const out = new Uint8Array(Math.ceil(bytes.length / 3) * 4);
  let o = 0;
  for (let i = 0; i < bytes.length; i += 3) {
    // Reading past the end gives undefined, which the shifts turn into 0.
    const triplet = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out[o++] = ENCODE[triplet >>> 18];
    out[o++] = ENCODE[(triplet >>> 12) & 0x3f];
    out[o++] = ENCODE[(triplet >>> 6) & 0x3f];
    out[o++] = ENCODE[triplet & 0x3f];
  }
  const missing = (3 - (bytes.length % 3)) % 3;
  if (missing > 0) out.fill(PAD, out.length - missing);
  return bytesToBinaryString(out);
}

/** Decode standard, padded base64. Throws unless `base64` is exactly what
 * {@link bytesToBase64} would produce, so no two strings decode alike. */
export function base64ToBytes(base64: string): Uint8Array {
  const length = base64.length;
  if (length % 4 !== 0) throw new Error("base64: bad length");
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const digits = length - padding;
  const out = new Uint8Array((length / 4) * 3 - padding);
  let o = 0;
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < digits; i++) {
    const code = base64.charCodeAt(i);
    const value = code < 256 ? DECODE[code] : INVALID;
    if (value === INVALID) throw new Error("base64: bad character");
    buffer = ((buffer << 6) | value) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = buffer >>> bits;
    }
  }
  // The last digit before padding carries unused bits; canonical ones are 0.
  if ((buffer & ((1 << bits) - 1)) !== 0) throw new Error("base64: bad trailing bits");
  return out;
}

/** Throws a URIError on a lone surrogate, which has no UTF-8 encoding. */
export function utf8ToBytes(text: string): Uint8Array {
  const binary = unescape(encodeURIComponent(text));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Throws a URIError on malformed UTF-8. Keeps a leading byte order mark. */
export function bytesToUtf8(bytes: Uint8Array): string {
  return decodeURIComponent(escape(bytesToBinaryString(bytes)));
}

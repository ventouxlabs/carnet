import { describe, expect, it } from "vitest";

import { base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes } from "./byteEncoding";

const bytesOf = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 31 + 7) & 0xff);

describe("base64", () => {
  // 8191 to 8193 and 24576 cross the string-building chunk size.
  it.each([0, 1, 2, 3, 4, 16, 255, 256, 6144, 8191, 8192, 8193, 24576, 100_001])(
    "agrees with Buffer both ways for %i bytes",
    (length) => {
      const bytes = bytesOf(length);
      const expected = Buffer.from(bytes).toString("base64");
      expect(bytesToBase64(bytes)).toBe(expected);
      expect(Buffer.from(base64ToBytes(expected)).equals(Buffer.from(bytes))).toBe(true);
    },
  );

  it("encodes a view without reading outside it", () => {
    expect(bytesToBase64(bytesOf(10).subarray(3, 7))).toBe(
      Buffer.from(bytesOf(10)).subarray(3, 7).toString("base64"),
    );
  });

  it.each([
    ["missing padding", "YQ"],
    ["excess padding", "YWJj===="],
    ["padding only", "===="],
    ["three padding characters", "Y==="],
    ["padding inside", "YQ==YWJj"],
    ["data after padding", "YQ=a"],
    ["leading space", " YWJ"],
    ["line break", "YWJj\nYW"],
    ["URL-safe alphabet", "-_-_"],
    ["character above U+00FF sharing a low byte", "YWJ\u0141"],
    ["non-zero trailing bits, two padding", "YR=="],
    ["non-zero trailing bits, one padding", "YWK="],
  ])("rejects %s", (_name, text) => {
    expect(() => base64ToBytes(text)).toThrow(/base64/);
  });

  it("accepts exactly one spelling of each one- and two-byte ending", () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const accepted = (tail: string) =>
      [...alphabet].filter((c) => {
        try {
          base64ToBytes(tail.replace("?", c));
          return true;
        } catch {
          return false;
        }
      });
    expect(accepted("Y?==").join("")).toBe("AQgw");
    expect(accepted("YW?=").join("")).toBe("AEIMQUYcgkosw048");
  });
});

describe("utf8", () => {
  it.each([
    ["empty", ""],
    ["two, three and four byte characters", "é — 日本語 — \u{1f510}\u{10ffff}"],
    ["leading byte order mark", "\ufeffkept"],
    ["NUL and controls", "a\u0000b\r\n"],
    ["percent signs", "100% %41 %u0041"],
    ["a string longer than one chunk", "\u{1f642}é".repeat(5000)],
  ])("agrees with Buffer both ways: %s", (_name, text) => {
    const expected = Buffer.from(text, "utf8");
    expect(Buffer.from(utf8ToBytes(text)).equals(expected)).toBe(true);
    expect(bytesToUtf8(new Uint8Array(expected))).toBe(text);
  });

  it.each([
    ["truncated sequence", [0xc3]],
    ["bad continuation", [0xc3, 0x28]],
    ["overlong", [0xc0, 0x80]],
    ["surrogate", [0xed, 0xa0, 0x80]],
    ["above U+10FFFF", [0xf4, 0x90, 0x80, 0x80]],
  ])("rejects malformed bytes: %s", (_name, bytes) => {
    expect(() => bytesToUtf8(Uint8Array.from(bytes))).toThrow(URIError);
  });

  it("rejects a lone surrogate instead of replacing it", () => {
    expect(() => utf8ToBytes("a\ud800b")).toThrow(URIError);
  });
});

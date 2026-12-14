// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The rich editor turns bare URLs, `www.` hosts, emails and `<autolinks>` into
 * explicit `[T](H)` links and drops the file's final newline. Restore only what
 * the original provably had: a link is rewritten back to its source form only
 * when the original contains that form and does not already contain the
 * literal `[T](H)` (a URL present both ways is deliberately left alone).
 * Linear in the input; text inside code spans and fences is never touched.
 */

const LINK = /\[([^\][\n]+)\]\(([^)\s]+)\)/g;
const INLINE_CODE = /(`+)[^`\n]*?\1/g;
const FENCE = /^ {0,3}```/;

function restoreLinks(text: string, original: string): string {
  return text.replace(LINK, (whole, t: string, h: string) => {
    if (h !== t && h !== `http://${t}` && h !== `mailto:${t}`) return whole;
    if (original.includes(whole)) return whole;
    if (original.includes(`<${t}>`)) return `<${t}>`;
    if (original.includes(t)) return t;
    return whole;
  });
}

function restoreOutsideCode(line: string, original: string): string {
  let out = "";
  let last = 0;
  INLINE_CODE.lastIndex = 0;
  for (let m = INLINE_CODE.exec(line); m; m = INLINE_CODE.exec(line)) {
    out += restoreLinks(line.slice(last, m.index), original) + m[0];
    last = m.index + m[0].length;
  }
  return out + restoreLinks(line.slice(last), original);
}

export function restoreFromOriginal(original: string, edited: string): string {
  if (edited === "") return edited;
  let inFence = false;
  const lines = edited.split("\n").map((line) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return line;
    }
    return inFence ? line : restoreOutsideCode(line, original);
  });
  const body = lines.join("\n");
  const trailing = /\n*$/.exec(original)?.[0] ?? "";
  const trimmed = body.replace(/\n+$/, "");
  return trimmed === "" ? body : trimmed + trailing;
}

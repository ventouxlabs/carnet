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

const MD_ESCAPE = /\\([\\`*_{}[\]()#+\-.!|<>~])/g;
const unescapeMd = (s: string): string => s.replace(MD_ESCAPE, "$1");

/** Backslashes immediately before index i. */
function backslashRun(text: string, i: number): number {
  let n = 0;
  while (i - n > 0 && text[i - n - 1] === "\\") n++;
  return n;
}

/**
 * `\[\[X\]\]` -> `[[X']]` (X' = X unescaped) only when the original has
 * `[[X']]`. Single forward scan; a missing closer ends the scan.
 */
function restoreWikilinks(text: string, original: string): string {
  const OPEN = "\\[\\[";
  const CLOSE = "\\]\\]";
  let out = "";
  let pos = 0;
  while (pos < text.length) {
    const open = text.indexOf(OPEN, pos);
    if (open < 0) break;
    if (backslashRun(text, open) % 2 === 1) {
      out += text.slice(pos, open + 1);
      pos = open + 1;
      continue;
    }
    const close = text.indexOf(CLOSE, open + OPEN.length);
    if (close < 0) break;
    const inner = text.slice(open + OPEN.length, close);
    const link = `[[${unescapeMd(inner)}]]`;
    if (!original.includes(link)) {
      out += text.slice(pos, open + 1);
      pos = open + 1;
      continue;
    }
    out += text.slice(pos, open) + link;
    pos = close + CLOSE.length;
  }
  return out + text.slice(pos);
}

const CALLOUT_LINE = /^((?:[ \t]*>)+[ \t]*)\\\[!([^\]\n]+?)\\\]/;

function restoreCallout(line: string, original: string): string {
  const m = CALLOUT_LINE.exec(line);
  if (!m) return line;
  const marker = `[!${unescapeMd(m[2])}]`;
  if (!original.includes(`> ${marker}`) && !original.includes(`>${marker}`)) return line;
  return m[1] + marker + line.slice(m[0].length);
}

function restoreOutsideCode(line: string, original: string): string {
  line = restoreCallout(line, original);
  let out = "";
  let last = 0;
  INLINE_CODE.lastIndex = 0;
  for (let m = INLINE_CODE.exec(line); m; m = INLINE_CODE.exec(line)) {
    out += restoreLinks(restoreWikilinks(line.slice(last, m.index), original), original) + m[0];
    last = m.index + m[0].length;
  }
  return out + restoreLinks(restoreWikilinks(line.slice(last), original), original);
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

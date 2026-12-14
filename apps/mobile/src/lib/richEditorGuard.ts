// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { hasMarkdownTable } from "./markdownTable";
import { splitFrontmatter } from "./frontmatter";

/**
 * Why a note body must stay in the Markdown editor. The rich editor
 * (tiptap StarterKit + Markdown) re-serializes the whole body on save, and each
 * of these constructs is rewritten or deleted by that round trip (probed with
 * the markdownRoundTrip.test.ts extension set, no edits).
 */
export type RichEditorBlocker =
  | "table"
  | "html"
  | "reference-link"
  | "footnote"
  | "wikilink"
  | "callout"
  | "entity"
  | "long-fence"
  | "bare-url"
  | "list-indent";

// Every pattern below is linear-time: no nested or overlapping unbounded
// quantifiers, and anything that needs a scan is a single pass over the lines.

/** Any tag, closing tag, comment, doctype or CDATA-ish opener. */
const HTML = /<(?:\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?\/?>|!--|![A-Za-z]|\?)/;
/** `[label]: dest` definition line (footnote definitions start `[^`). */
const REF_DEFINITION = /^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*\S/m;
/** `[text][label]` / `[text][]` usage. */
const REF_USAGE = /\]\[[^\]\n]*\]/;
/** Any `[^` (footnote ref or definition). Unbounded label scans would be quadratic. */
const FOOTNOTE = /\[\^/;
/** Any `[[` (wikilink or embed); same reasoning as FOOTNOTE. */
const WIKILINK = /\[\[/;
const CALLOUT = /^(?:[ \t]*>)+[ \t]*\[![^\]\n]+\]/m;
const ENTITY = /&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/;
/** A fence longer than three backticks, or any tilde fence (rewritten to ```). */
const LONG_FENCE = /^[ \t]*(?:`{4,}|~{3,})/m;
const URL_START = /(?:https?:\/\/|www\.)/gi;
const EMAIL_TOKEN = /[\w.+-]@[\w-]+\.[A-Za-z]/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?: |$)/;

/** True for any URL that is not the destination of a `[text](url)` link. */
function hasBareUrl(body: string): boolean {
  URL_START.lastIndex = 0;
  for (let m = URL_START.exec(body); m; m = URL_START.exec(body)) {
    if (body.slice(Math.max(0, m.index - 2), m.index) !== "](") return true;
  }
  return body.split(/\s+/).some((t) => t.includes("@") && EMAIL_TOKEN.test(t));
}

/**
 * True when a list item is indented differently from what the editor writes
 * back: a child sits exactly under its parent's content (`- ` = 2, `1. ` = 3).
 */
function hasNonCanonicalListIndent(body: string): boolean {
  const stack: { indent: number; width: number }[] = [];
  for (const line of body.split("\n")) {
    const m = LIST_ITEM.exec(line);
    if (!m) continue;
    const indent = m[1];
    if (indent.includes("\t")) return true;
    while (stack.length && stack[stack.length - 1].indent >= indent.length) {
      stack.pop();
    }
    const parent = stack[stack.length - 1];
    if (indent.length !== (parent ? parent.indent + parent.width : 0)) return true;
    stack.push({ indent: indent.length, width: m[2].length + 1 });
  }
  return false;
}

/**
 * The first reason the rich editor would damage this note, or null when it is
 * safe. Takes the full note: frontmatter is split off first because the editor
 * never sees it (a `source: https://...` field must not count). Deliberately
 * errs towards blocking; a false positive only costs rich editing.
 */
export function richEditorBlocker(markdown: string): RichEditorBlocker | null {
  const body = splitFrontmatter(markdown).body;
  if (hasMarkdownTable(body)) return "table";
  if (HTML.test(body)) return "html";
  if (REF_DEFINITION.test(body) || REF_USAGE.test(body)) return "reference-link";
  if (FOOTNOTE.test(body)) return "footnote";
  if (WIKILINK.test(body)) return "wikilink";
  if (CALLOUT.test(body)) return "callout";
  if (ENTITY.test(body)) return "entity";
  if (LONG_FENCE.test(body)) return "long-fence";
  if (hasBareUrl(body)) return "bare-url";
  if (hasNonCanonicalListIndent(body)) return "list-indent";
  return null;
}

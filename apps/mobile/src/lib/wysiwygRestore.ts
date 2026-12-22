// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { CODE_MASK, proseBlocks, type ProseBlock } from "./markdownProse";

/**
 * The rich editor turns bare URLs, `www.` hosts, emails and `<autolinks>` into
 * explicit `[T](H)` links, escapes wikilinks and callout markers, and drops the
 * file's final newline. Restore only what the original provably had.
 *
 * The original's prose is indexed once by whole form, so a URL that is only
 * part of a longer URL, a link's destination, or code never counts. When the
 * original wrote the same target in more than one form there is no telling
 * which one an occurrence came from, and the editor's output is kept.
 * Roughly linear in the input; code spans and code blocks are never touched.
 */

/** How the original wrote a link whose text is its own target (a bitmask). */
const BARE = 1;
const AUTOLINK = 2;
const EXPLICIT = 4;

interface FormIndex {
  /** Link text -> bitmask of the forms it was written in. */
  links: Map<string, number>;
  /** Bare links, each prefixed with what preceded it (see boundaryBefore). */
  bareInContext: Set<string>;
  wikilinks: Set<string>;
  escapedWikilinks: Set<string>;
  callouts: Set<string>;
  escapedCallouts: Set<string>;
}

const MD_ESCAPE = /\\([\\`*_{}[\]()#+\-.!|<>~])/g;
const unescapeMd = (s: string): string => s.replace(MD_ESCAPE, "$1");

/** True when an odd number of backslashes sits immediately before index i. */
function isEscaped(text: string, i: number): boolean {
  let n = 0;
  while (i - n > 0 && text[i - n - 1] === "\\") n++;
  return n % 2 === 1;
}

/** What follows a link's `[text]`: `(dest "title")`. */
const LINK_TARGET =
  /\((?:<([^<>\n]*)>|((?:\\.|[^\\\s()]|\((?:\\.|[^\\\s()])*\))*))([ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*\)/y;
const ANGLE = /<([^\s<>]+)>/g;
const AUTOLINK_TARGET = /^(?:[a-z][a-z0-9+.-]{1,31}:.*|[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+)$/i;
/**
 * `[[X]]` with any of its brackets backslash-escaped. Not when `(dest)`
 * follows: unescaped, that would read as a link. Match with links hidden, as a
 * label is not prose either.
 */
const WIKILINK = /\[(\\?)\[((?:\\[^[\]\n]|[^\\[\]\n])+)(\\?)\](\\?)\](?!\([^\s()]*\))/g;
/** A callout marker opening a blockquote line, brackets escaped or not. */
const CALLOUT =
  /^((?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])[ \t]))+[ \t]*)(\\?)\[!([^\]\n]+?)(\\?)\]/gm;

// These mirror the bare-link rules of `marked`, the editor's parser.
const URL_START = /(?:https?|ftp):\/\/(?=[a-z0-9-])|www\.(?=[a-z0-9-])/gi;
const URL_RUN = /[^\s<]*/y;
/** Pieces of a URL run. A `(` that never closes matches nothing. */
const URL_PIECE = /[^?!.,:;*_'"~()&]+|\([^)]*\)|[&?!.,:;*_'"~)]/y;
const EMAIL_LOCAL = /[A-Za-z0-9._+-]/;
const EMAIL_DOMAIN_RUN = /[A-Za-z0-9._-]*/y;
const EMAIL_DOMAIN = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/;

const TRAILING_PUNCTUATION = /[?!.,:;*_'"~()&]*(?=[\s<]|$)/y;

/**
 * Drop what trails a bare URL without being part of it: punctuation, an
 * unbalanced parenthesis, an entity such as `&amp;`.
 */
function trimUrl(run: string): string {
  const pieces: string[] = [];
  let end = 0;
  URL_PIECE.lastIndex = 0;
  for (let m = URL_PIECE.exec(run); m; m = URL_PIECE.exec(run)) {
    pieces.push(m[0]);
    end += m[0].length;
  }
  const drop = () => {
    end -= pieces.pop()!.length;
  };
  while (pieces.length > 0) {
    const last = pieces[pieces.length - 1];
    if (!/^[?!.,:;*_'"~)]$/.test(last)) break;
    drop();
    const n = pieces.length;
    if (last === ";" && pieces[n - 2] === "&" && /^[a-zA-Z0-9]+$/.test(pieces[n - 1])) {
      drop();
      drop();
    }
  }
  return run.slice(0, end);
}

const isEmail = (target: string): boolean => !/^(?:[a-z][a-z0-9+.-]+:|www\.)/i.test(target);

/** Where the editor points a link it made from the plain text `target`. */
function hrefOf(target: string): string {
  if (isEmail(target)) return `mailto:${target}`;
  return target.startsWith("www.") ? `http://${target}` : target;
}

/**
 * "" where any markdown parser starts a bare link; otherwise the character
 * before it. `foohttps://a.io` is only written back where the original also
 * glued the URL to that character. A blockquote's `>` is a line start, not
 * text, and the editor writes a literal `&`, `<` or `>` as an entity.
 */
function boundaryBefore(text: string, i: number, quoteEnds: Set<number>): string {
  if (quoteEnds.has(i)) return "";
  const c = i > 0 ? text[i - 1] : "";
  if (c === ";") {
    const entity = /&(amp|lt|gt);$/.exec(text.slice(Math.max(0, i - 5), i));
    if (entity) return { amp: "&", lt: "<", gt: ">" }[entity[1]]!;
  }
  return /^[\s(*_~]$/.test(c) ? "" : c;
}

/**
 * Replace every `[text](dest)` and image with CODE_MASK, reporting the text of
 * the links that are what the editor would write for a bare link.
 */
function hideExplicitLinks(text: string, onSelfLink?: (target: string) => void): string {
  const openers: number[] = [];
  const links: { start: number; end: number }[] = [];
  const token = /\\[^]|[[\]]/g;
  for (let m = token.exec(text); m; m = token.exec(text)) {
    if (m[0] === "[") openers.push(m.index);
    if (m[0] !== "]") continue;
    const start = openers.pop();
    if (start === undefined) continue;
    LINK_TARGET.lastIndex = m.index + 1;
    const target = LINK_TARGET.exec(text);
    if (!target) continue;
    const end = LINK_TARGET.lastIndex;
    // An outer link swallows the ones inside it.
    while (links.length && links[links.length - 1].start > start) links.pop();
    links.push({ start, end });
    token.lastIndex = end;
    const label = text.slice(start + 1, m.index);
    const isImage = text[start - 1] === "!" && !isEscaped(text, start - 1);
    if (!isImage && !target[3] && (target[1] ?? target[2]) === hrefOf(label)) onSelfLink?.(label);
  }
  let out = "";
  let last = 0;
  for (const { start, end } of links) {
    out += text.slice(last, start) + CODE_MASK.repeat(end - start);
    last = end;
  }
  return out + text.slice(last);
}

function indexForms(original: string): FormIndex {
  const index: FormIndex = {
    links: new Map(),
    bareInContext: new Set(),
    wikilinks: new Set(),
    escapedWikilinks: new Set(),
    callouts: new Set(),
    escapedCallouts: new Set(),
  };
  const addLink = (target: string, form: number) => {
    if (target.includes(CODE_MASK)) return;
    index.links.set(target, (index.links.get(target) ?? 0) | form);
  };
  for (const { masked, quoteEnds } of proseBlocks(original)) {
    for (const m of masked.matchAll(CALLOUT)) {
      if (!m[1].trimEnd().endsWith(">") || m[3].includes(CODE_MASK)) continue;
      (m[2] || m[4] ? index.escapedCallouts : index.callouts).add(unescapeMd(m[3]));
    }
    // Hide each construct once read, so a URL inside it is not seen as bare.
    let text = hideExplicitLinks(masked, (t) => addLink(t, EXPLICIT));
    for (const m of text.matchAll(WIKILINK)) {
      if (m[2].includes(CODE_MASK)) continue;
      if (m[1] || m[3] || m[4] || isEscaped(text, m.index)) {
        index.escapedWikilinks.add(unescapeMd(m[2]));
      } else {
        index.wikilinks.add(m[2]);
      }
    }
    const beforeAngles = text;
    text = text.replace(ANGLE, (whole, t: string, at: number) => {
      if (isEscaped(beforeAngles, at) || !AUTOLINK_TARGET.test(t)) return whole;
      addLink(t, AUTOLINK);
      return CODE_MASK.repeat(whole.length);
    });

    const addBare = (target: string, at: number) => {
      // The destination of a link this scan could not pair up.
      if (text.slice(Math.max(0, at - 2), at) === "](") return;
      addLink(target, BARE);
      index.bareInContext.add(boundaryBefore(text, at, quoteEnds) + target);
    };
    let end = 0; // end of the last URL run; emails inside one are part of it
    URL_START.lastIndex = 0;
    for (let m = URL_START.exec(text); m; m = URL_START.exec(text)) {
      if (/^www/i.test(m[0]) && m[0] !== "www.") continue; // `marked` wants lower case
      scanEmails(text, end, m.index, addBare);
      URL_RUN.lastIndex = m.index;
      const run = URL_RUN.exec(text)![0];
      addBare(trimUrl(run), m.index);
      end = m.index + run.length;
      URL_START.lastIndex = end;
    }
    scanEmails(text, end, text.length, addBare);
  }
  return index;
}

function scanEmails(
  text: string,
  from: number,
  to: number,
  add: (target: string, at: number) => void,
): void {
  let floor = from;
  for (let at = text.indexOf("@", from); at >= 0 && at < to; at = text.indexOf("@", at + 1)) {
    let start = at;
    // An escaped character, as in `\_me@x.com`, is text before the email.
    while (start > floor && EMAIL_LOCAL.test(text[start - 1]) && !isEscaped(text, start - 1)) start--;
    floor = at + 1;
    EMAIL_DOMAIN_RUN.lastIndex = at + 1;
    let domain = EMAIL_DOMAIN_RUN.exec(text)![0];
    let length = domain.length;
    while (domain[length - 1] === ".") length--;
    domain = domain.slice(0, length);
    if (start < at && EMAIL_DOMAIN.test(domain) && !/[-_]$/.test(domain)) {
      add(text.slice(start, at) + "@" + domain, start);
    }
  }
}

/** True when bare `target`, followed by text[end..], still links to just itself. */
function endsCleanly(target: string, text: string, end: number): boolean {
  if (isEmail(target)) {
    const next = text[end] ?? "";
    return !/[A-Za-z0-9_@-]/.test(next) && !(next === "." && /[A-Za-z0-9_.-]/.test(text[end + 1] ?? ""));
  }
  TRAILING_PUNCTUATION.lastIndex = end;
  const tail = TRAILING_PUNCTUATION.exec(text);
  return tail !== null && trimUrl(target + tail[0]) === target;
}

/** `[T](T)`, `[T](http://T)` or `[T](mailto:T)`. */
const SELF_LINK = /\[([^\][\n]+)\]\(((?:mailto:|http:\/\/)?\1)\)/g;

interface Replacement {
  start: number;
  end: number;
  text: string;
}

function linkReplacement(
  text: string,
  m: RegExpExecArray,
  index: FormIndex,
  boundary: string,
): string | null {
  const [, target, href] = m;
  const at = m.index;
  if (href !== hrefOf(target)) return null;
  if (text[at - 1] === "!" && !isEscaped(text, at - 1)) return null; // an image
  if (isEscaped(text, at)) return null;
  const forms = index.links.get(target);
  if (forms === AUTOLINK) return `<${target}>`;
  if (forms !== BARE) return null; // unknown, explicit, or ambiguous
  if (!index.bareInContext.has(boundary + target)) return null;
  return endsCleanly(target, text, at + m[0].length) ? target : null;
}

function restoreProse({ raw, masked, quoteEnds }: ProseBlock, index: FormIndex): string {
  const found: Replacement[] = [];
  for (const m of masked.matchAll(CALLOUT)) {
    const name = unescapeMd(m[3]);
    // An index entry never contains CODE_MASK, so neither does a restored form.
    if (!m[2] || !m[4] || !m[1].trimEnd().endsWith(">")) continue;
    if (!index.callouts.has(name) || index.escapedCallouts.has(name)) continue;
    found.push({ start: m.index + m[1].length, end: m.index + m[0].length, text: `[!${name}]` });
  }
  const outsideLinks = hideExplicitLinks(masked);
  for (const m of outsideLinks.matchAll(WIKILINK)) {
    const target = unescapeMd(m[2]);
    if (!m[1] || !m[3] || !m[4] || !isEscaped(outsideLinks, m.index)) continue;
    if (!index.wikilinks.has(target) || index.escapedWikilinks.has(target)) continue;
    found.push({ start: m.index - 1, end: m.index + m[0].length, text: `[[${target}]]` });
  }
  let bareEnd = -1; // where the last link made bare ends; text there would join it
  for (const m of masked.matchAll(SELF_LINK)) {
    if (m.index === bareEnd) continue;
    // Links are hidden here as in the index, so one just before gives the same context.
    const boundary = boundaryBefore(outsideLinks, m.index, quoteEnds);
    const text = linkReplacement(masked, m, index, boundary);
    if (text === null) continue;
    const end = m.index + m[0].length;
    if (text === m[1]) bareEnd = end;
    found.push({ start: m.index, end, text });
  }
  if (found.length === 0) return raw;

  found.sort((a, b) => a.start - b.start);
  let out = "";
  let last = 0;
  for (const { start, end, text } of found) {
    if (start < last) continue;
    out += raw.slice(last, start) + text;
    last = end;
  }
  return out + raw.slice(last);
}

function trailingNewlines(text: string): number {
  let n = 0;
  while (n < text.length && text[text.length - 1 - n] === "\n") n++;
  return n;
}

export function restoreFromOriginal(original: string, edited: string): string {
  if (edited === "") return edited;
  const index = indexForms(original);
  let body = "";
  let last = 0;
  for (const block of proseBlocks(edited)) {
    body += edited.slice(last, block.start) + restoreProse(block, index);
    last = block.start + block.raw.length;
  }
  body += edited.slice(last);
  const trimmed = body.slice(0, body.length - trailingNewlines(body));
  return trimmed === "" ? body : trimmed + "\n".repeat(trailingNewlines(original));
}

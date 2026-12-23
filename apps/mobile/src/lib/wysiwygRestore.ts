// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { CODE_MASK, proseBlocks, type ProseBlock } from "./markdownProse";

/**
 * The rich editor turns bare URLs, `www.` hosts, emails and `<autolinks>` into
 * explicit `[T](H)` links (and, beside where one types, plain `example.com` or
 * `README.md` too), escapes wikilinks and callout markers, and drops the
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
  /** Bare links with the text they were glued to (see bareKey). */
  bareInContext: Set<string>;
  /** Whole words the editor's autolinker could link (see DOMAIN). */
  words: Set<string>;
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
/**
 * A trailing `-` or `_` makes this give back a character: `me@x.com-` links
 * `me@x.co` and leaves `m-` as text.
 */
const EMAIL_DOMAIN = /[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*[A-Za-z0-9])+(?![-_])/y;
/** Text a bare email could run into. Stops at `@`, which keeps scans linear. */
const EMAIL_TAIL = /(?:[A-Za-z0-9._-]|\\[._-])*@?/y;

const TRAILING_PUNCTUATION = /[?!.,:;*_'"~()&]*(?=[\s<]|$)/y;

// The editor also links a whole word that `marked` leaves as text, `README.md`
// included since `.md` is a TLD: once when a note opens, then as one types.
/** A host with a letters-only (or punycode) last label, and any path. */
const DOMAIN = /^(?:[^\s\\/?#:.@]+\.)+(?:[^\s\d\\/?#:.@]{2,}|xn--[a-z0-9-]+)(?:[/?#:]|$)/i;
const WORD_LINK = /^(?:(?:https?|ftps?|file):\/\/|mailto:|www\.|[^\s/:@]+@(?:[^\s/:@.]+\.)+[^\s/:@.]+$)/i;
/**
 * What the autolinker splits words at (UNICODE_WHITESPACE_PATTERN in
 * `@tiptap/extension-link`), plus the rest of `\s`. U+2000-U+2029 is more than
 * spaces: it has the curly quotes, dashes, the bullet, the ellipsis and
 * zero-width characters.
 */
const GAP = String.raw`\s\u0000-\u0020\u180E\u2000-\u2029`;
const WORD = new RegExp(`[^${GAP}]+`, "g");
const WORD_OPENERS = /^(?:\\?[>([{"'«*_~])*/;
const WORD_CLOSERS = /[\]}]|\\(?=\W)/g;
/** What may come right before a word link: an opener or a gap. */
const BEFORE_WORD = new RegExp(`^[>([{"'«*_~${GAP}]?$`);
/** What may follow a word link: escaped or plain closing punctuation, then a gap. */
const AFTER_WORD = new RegExp(String.raw`(?:\\?[\])}"'»*_~?!.,:;])*(?=[${GAP}]|$)`, "y");

/** `word` without the brackets, quotes and punctuation around it. */
function wordCore(word: string): string {
  const core = word.slice(WORD_OPENERS.exec(word)![0].length);
  return core.slice(0, trimUrl(core.replace(WORD_CLOSERS, '"')).length);
}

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

const isEmail = (target: string): boolean =>
  !/^(?:[a-z][a-z0-9+.-]+:|www\.)/i.test(target) && !DOMAIN.test(target);

/** Where the editor points a link it made from the plain text `target`. */
function hrefOf(target: string): string {
  if (isEmail(target)) return `mailto:${target}`;
  return /^www\./i.test(target) || DOMAIN.test(target) ? `http://${target}` : target;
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

/** The text glued to the end of an email that ends at i. */
function emailTail(text: string, i: number): string {
  EMAIL_TAIL.lastIndex = i;
  return EMAIL_TAIL.exec(text)![0];
}

/** "" where the email plainly ends: at a space, a full stop, an escaped character. */
const gluedPart = (tail: string): string => (/^\.*(?:\\|$)/.test(tail) ? "" : tail);

const bareKey = (boundary: string, target: string, tail: string): string =>
  `${boundary}${target} ${tail}`;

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
    words: new Set(),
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

    const addBare = (target: string, at: number, tail = "") => {
      // The destination of a link this scan could not pair up.
      if (text.slice(Math.max(0, at - 2), at) === "](") return;
      addLink(target, BARE);
      index.bareInContext.add(bareKey(boundaryBefore(text, at, quoteEnds), target, gluedPart(tail)));
    };
    let words = ""; // `text` with the URLs that `marked` links hidden
    let end = 0; // end of the last URL run; emails inside one are part of it
    URL_START.lastIndex = 0;
    for (let m = URL_START.exec(text); m; m = URL_START.exec(text)) {
      if (/^www/i.test(m[0]) && m[0] !== "www.") continue; // `marked` wants lower case
      scanEmails(text, end, m.index, addBare);
      URL_RUN.lastIndex = m.index;
      const run = URL_RUN.exec(text)![0];
      const url = trimUrl(run);
      addBare(url, m.index);
      words += text.slice(words.length, m.index) + CODE_MASK.repeat(url.length);
      end = m.index + run.length;
      URL_START.lastIndex = end;
    }
    scanEmails(text, end, text.length, addBare);
    words += text.slice(words.length);

    for (const [word] of words.matchAll(WORD)) {
      const core = wordCore(word);
      if (core.includes(CODE_MASK) || !(DOMAIN.test(core) || WORD_LINK.test(core))) continue;
      if ((index.links.get(core) ?? 0) & BARE) continue; // `marked` links this one
      addLink(core, BARE);
      index.words.add(core);
    }
  }
  return index;
}

/** Where a run of `_` that could close emphasis starts in `s`, or -1. */
function emphasisClose(s: string): number {
  let i = s.search(/_(?![A-Za-z0-9_])/);
  if (i < 0 || s[i - 1] === "\\") return -1;
  while (s[i - 1] === "_" && s[i - 2] !== "\\") i--;
  return i;
}

function scanEmails(
  text: string,
  from: number,
  to: number,
  add: (target: string, at: number, tail: string) => void,
): void {
  let floor = from;
  for (let at = text.indexOf("@", from); at >= 0 && at < to; at = text.indexOf("@", at + 1)) {
    let start = at;
    // An escaped character, as in `\_me@x.com`, is text before the email.
    while (start > floor && EMAIL_LOCAL.test(text[start - 1]) && !isEscaped(text, start - 1)) start--;
    floor = at + 1;
    if (start === at) continue;
    EMAIL_DOMAIN.lastIndex = at + 1;
    const domain = EMAIL_DOMAIN.exec(text);
    if (!domain) continue;
    floor = EMAIL_DOMAIN.lastIndex;
    const tail = emailTail(text, floor);
    // `_` can be part of an email or emphasis around it, as in `_ask me@x.com._`.
    // Only the editor's output tells which, so index both readings.
    const opened = /^_*/.exec(text.slice(start, at))![0].length;
    const starts = opened > 0 && start + opened < at ? [start, start + opened] : [start];
    const rest = domain[0] + tail;
    const close = emphasisClose(rest);
    let inner: string | null = null;
    if (close > 0) {
      EMAIL_DOMAIN.lastIndex = 0;
      inner = EMAIL_DOMAIN.exec(rest.slice(0, close))?.[0] ?? null;
    }
    for (const s of starts) {
      add(text.slice(s, floor), s, tail);
      if (inner !== null) add(text.slice(s, at + 1) + inner, s, rest.slice(inner.length, close));
    }
  }
}

/** True when the original had bare `target` between the same neighbours. */
function wasBareHere(
  index: FormIndex,
  boundary: string,
  target: string,
  text: string,
  end: number,
): boolean {
  const had = (tail: string) => index.bareInContext.has(bareKey(boundary, target, tail));
  if (isEmail(target)) {
    const tail = emailTail(text, end);
    // The editor escapes a `_` that the original may have had plain.
    return had(gluedPart(tail)) || had(tail) || had(unescapeMd(tail));
  }
  TRAILING_PUNCTUATION.lastIndex = end;
  const punctuation = TRAILING_PUNCTUATION.exec(text);
  return had("") && punctuation !== null && trimUrl(target + punctuation[0]) === target;
}

/** True when a link here stands as a word of its own, as the original's did. */
function wasWord(boundary: string, text: string, end: number): boolean {
  if (!BEFORE_WORD.test(boundary)) return false;
  AFTER_WORD.lastIndex = end;
  return AFTER_WORD.test(text);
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
  const end = at + m[0].length;
  const matches =
    wasBareHere(index, boundary, target, text, end) ||
    (index.words.has(target) && wasWord(boundary, text, end));
  return matches ? target : null;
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

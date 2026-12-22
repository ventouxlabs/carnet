/**
 * Code blocks that Dataview would run as queries, for the B3 sanitizer
 * (enrichSanitize.ts). Dataview's default `inlineQueriesInCodeblocks: true`
 * evaluates a whole rendered code block (`<pre><code>`) whose text, trimmed,
 * starts with `=` (DQL) or `$=` (DataviewJS, when enabled). Human decision
 * 2026-09-30: such a block gets the inert marker on its FIRST content line
 * only (`= x` → `inert: = x`); every other code block stays byte-identical.
 *
 * Which lines form a block depends on the parse, so a block found by ANY of
 * these readings counts: column-0 fences with a CommonMark or a lenient
 * closer, fences behind any `>` / list-marker / indent prefix, and indented
 * code blocks (≥4 columns after a blank line). Pure and total.
 */

import {
  certainlyFencedLines,
  certainOpener,
  closesFence,
  containerFence,
  type Fence,
} from "./sanitizeFences";
import { DEFAULT_INLINE_QUERY_PREFIXES, INERT_MARKER } from "./inlineQueryPrefixes";

/** Container prefix (whitespace, `>`), then a Dataview query prefix. */
const LEAD = /^(?:\s|>)*/;

/** Put the inert marker after the container prefix, before the query. */
function insertAt(line: string): string {
  const lead = LEAD.exec(line)?.[0] ?? "";
  return lead + INERT_MARKER + line.slice(lead.length);
}

/** True when the line, past leading whitespace and `>`, starts with a prefix. */
function isQueryLine(line: string, prefixes: readonly string[]): boolean {
  const lead = LEAD.exec(line)?.[0] ?? "";
  const rest = line.slice(lead.length);
  return prefixes.some((p) => rest.startsWith(p));
}

/** Whitespace and `>` quoting before a line's content. */
const CONTAINER_PREFIX = /^(?:\s|>)*/;

interface OpenFence extends Fence {
  /** Quote depth of the opener (only the quote-aware readings need it). */
  depth?: number;
  /** Characters between the opener's quote markers and its fence marker. */
  indent?: number;
  /** A list marker sits in that indent, so the fence is surely in a list item. */
  listed?: boolean;
}

interface BlockReading {
  open: (line: string) => OpenFence | null;
  close: (line: string, fence: OpenFence) => boolean;
  /** The block's container ends before `line`, which is then read afresh. */
  ends?: (line: string, fence: OpenFence) => boolean;
}

/** A fence behind any prefix is closed by a bare marker behind any prefix. */
function containerCloses(line: string, fence: Fence): boolean {
  const found = containerFence(line);
  return found !== null && found.info.trim() === "" && found.fence.char === fence.char && found.fence.len >= fence.len;
}

/** Offset just past up to `depth` blockquote markers and the whitespace after. */
function afterQuotes(line: string, depth: number): number {
  let at = 0;
  for (let seen = 0; ; seen++) {
    while (at < line.length && /\s/.test(line[at])) at++;
    if (seen === depth || line[at] !== ">") return at;
    at++;
  }
}

/** Quote depth of a fence opener: the `>` ahead of its marker. */
function quoteDepth(opener: string, fence: Fence): number {
  return opener.slice(0, opener.indexOf(fence.char)).split(">").length - 1;
}

/** Quote markers ahead of an indented code block: ≤3 spaces before each, so a
 * `>` indented 4 or more columns is code text. */
const QUOTE_MARKERS = /^(?: {0,3}> ?)*/;

/** True when `line`, past `depth` quote markers, starts with a quote-led prefix:
 * it is then code text, although it may look like a more deeply quoted closer. */
function isQuotedQuery(line: string, depth: number, quoteLed: readonly string[]): boolean {
  const at = afterQuotes(line, depth);
  return quoteLed.some((p) => line.startsWith(p, at));
}

const READINGS: readonly BlockReading[] = [
  { open: certainOpener, close: (line, fence) => closesFence(line, fence, false) },
  { open: certainOpener, close: (line, fence) => closesFence(line, fence, true) },
  { open: (line) => containerFence(line)?.fence ?? null, close: containerCloses },
];

/** A fence behind any prefix, with its place in its containers. */
function quoteAwareOpener(line: string): OpenFence | null {
  const fence = containerFence(line)?.fence;
  if (!fence) return null;
  const depth = quoteDepth(line, fence);
  const lead = line.slice(0, line.indexOf(fence.char));
  const own = lead.slice(lead.lastIndexOf(">") + 1);
  return { ...fence, depth, indent: own.length, listed: own.trim() !== "" };
}

/** Did the opener's quote or list item end before `line`? A plain indent may
 * or may not be a list item's, so `indentIsList` picks the parse. */
function containerEnds(line: string, fence: OpenFence, indentIsList: boolean): boolean {
  const { depth = 0, indent = 0, listed = false } = fence;
  const at = afterQuotes(line, depth);
  const markers = line.slice(0, at);
  if (markers.split(">").length - 1 < depth) return true;
  if (at === line.length || !(listed || indentIsList)) return false;
  return at - markers.lastIndexOf(">") - 1 < indent;
}

/**
 * More parses for vaults with a quote-led prefix, used in ADDITION to READINGS
 * (never instead: each misreads some documents another gets right). The first
 * never closes a fence on a query at the opener's depth. The others close only
 * at the opener's depth, and also end a block with its quote or list item.
 */
function quoteLedReadings(quoteLed: readonly string[]): readonly BlockReading[] {
  const closesAtDepth = (line: string, fence: OpenFence): boolean =>
    closesFence(line.slice(afterQuotes(line, fence.depth ?? 0)), fence, true);
  return [
    {
      open: quoteAwareOpener,
      close: (line, fence) => containerCloses(line, fence) && !isQuotedQuery(line, fence.depth ?? 0, quoteLed),
    },
    { open: quoteAwareOpener, close: closesAtDepth, ends: (line, fence) => containerEnds(line, fence, false) },
    { open: quoteAwareOpener, close: closesAtDepth, ends: (line, fence) => containerEnds(line, fence, true) },
  ];
}

/** [opener, end) line spans of the fenced blocks one reading finds. */
function fenceSpans(lines: readonly string[], reading: BlockReading): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let openAt = -1;
  let fence: OpenFence | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (fence !== null && reading.ends?.(lines[i], fence)) {
      spans.push([openAt, i]);
      fence = null;
    }
    if (fence === null) {
      fence = reading.open(lines[i]);
      openAt = i;
    } else if (reading.close(lines[i], fence)) {
      spans.push([openAt, i]);
      fence = null;
    }
  }
  if (fence !== null) spans.push([openAt, lines.length]);
  return spans;
}

function isBlank(line: string): boolean {
  return line.replace(CONTAINER_PREFIX, "") === "";
}

/** Columns of leading whitespace (a tab counts as 4). */
function indentColumns(text: string): number {
  const lead = /^[ \t]*/.exec(text)?.[0] ?? "";
  return [...lead].reduce((cols, ch) => cols + (ch === "\t" ? 4 : 1), 0);
}

/** A line an indented code block may follow directly: not paragraph text. */
const NON_PARAGRAPH = /^ {0,3}(?:#{1,6}(?:\s|$)|(?:[-*_=][ \t]*){3,}$)/;

/** First line of an indented code block (not inside any fence): ≥4 columns
 * after any `>`, following a blank line, a heading, a rule or a fence line
 * (an indented line after paragraph text is a lazy continuation instead). */
function startsIndentedCode(lines: readonly string[], i: number): boolean {
  const rest = lines[i].replace(/^(?:[ \t]*>)*/, "");
  if (indentColumns(rest) < 4 || isBlank(rest)) return false;
  if (i === 0 || isBlank(lines[i - 1])) return true;
  const prev = lines[i - 1].replace(/^(?:[ \t]*>)*/, "");
  return NON_PARAGRAPH.test(prev) || containerFence(lines[i - 1]) !== null;
}

/** Lines inside a fence by the certain parses AND every container-aware one,
 * which also see an indented or nested opener that a column-0 marker closes. */
function surelyFencedLines(lines: readonly string[], extra: readonly BlockReading[]): boolean[] {
  let sure = certainlyFencedLines(lines);
  for (const reading of [...READINGS, ...extra]) {
    const inside = lines.map(() => false);
    for (const [open, end] of fenceSpans(lines, reading)) inside.fill(true, open, end + 1);
    sure = sure.map((was, i) => was && inside[i]);
  }
  return sure;
}

/** Quote depth of a line, and where its text starts if that is indented code. */
function indentedText(line: string): { depth: number; at: number | null } {
  const quotes = QUOTE_MARKERS.exec(line)?.[0] ?? "";
  const rest = line.slice(quotes.length);
  const at = quotes.length + rest.length - rest.trimStart().length;
  return { depth: quotes.split(">").length - 1, at: indentColumns(rest) >= 4 ? at : null };
}

/**
 * Custom prefixes that start with `>` collide with quote-marker stripping (LEAD
 * would eat the query), so they are matched separately: only the block's OWN
 * quote markers are stripped. Returns the marker offset for each query line.
 */
function quoteLedQueries(
  lines: readonly string[],
  prefixes: readonly string[],
  extra: readonly BlockReading[],
): Map<number, number> {
  const found = new Map<number, number>();
  const check = (i: number, at: number): void => {
    // The shallowest reading wins: its offset is ahead of the deeper ones.
    if (prefixes.some((p) => lines[i].startsWith(p, at))) found.set(i, Math.min(at, found.get(i) ?? at));
  };
  for (const reading of [...READINGS, ...extra]) {
    for (const [open, end] of fenceSpans(lines, reading)) {
      const fence = reading.open(lines[open]);
      if (fence === null) continue;
      const depth = quoteDepth(lines[open], fence);
      for (let i = open + 1; i < end; i++) {
        const at = afterQuotes(lines[i], depth);
        if (at === lines[i].length) continue;
        check(i, at);
        break;
      }
    }
  }
  // Indented blocks. A fence in a quote or list item may already have ended
  // with it, so only a sure (column-0) fence may hide a line here.
  const fenced = surelyFencedLines(lines, extra);
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    const { at } = indentedText(line);
    if (at === null) return;
    const prev = i === 0 ? "" : lines[i - 1].replace(QUOTE_MARKERS, "");
    const follows = prev.trim() === "" || NON_PARAGRAPH.test(prev) || containerFence(lines[i - 1]) !== null;
    if (follows) check(i, at);
  });
  return found;
}

/** Lines that open a code block's content under some reading. `extra` readings
 * only add blocks; with them, only a sure fence hides an indented block. */
function firstContentLines(lines: readonly string[], extra: readonly BlockReading[] = []): Set<number> {
  const firsts = new Set<number>();
  const fenced = extra.length > 0 ? surelyFencedLines(lines, extra) : lines.map(() => false);
  for (const reading of [...READINGS, ...extra]) {
    for (const [open, end] of fenceSpans(lines, reading)) {
      if (extra.length === 0) fenced.fill(true, open, Math.min(end + 1, lines.length));
      for (let i = open + 1; i < end; i++) {
        if (isBlank(lines[i])) continue;
        firsts.add(i);
        break;
      }
    }
  }
  lines.forEach((_, i) => {
    if (!fenced[i] && startsIndentedCode(lines, i)) firsts.add(i);
  });
  return firsts;
}

/** Insert the marker at `at`. */
function markAt(line: string, at: number): string {
  return line.slice(0, at) + INERT_MARKER + line.slice(at);
}

/**
 * A quote can start, end or (when a marker lands ahead of its `>`) break
 * without a blank line, and an indented query right there is a new code block.
 * Mark it, over-safely, wherever the quote depth changes and right after a line
 * that broke a quote or is itself marked indented code.
 */
function markAtQuoteEdges(
  lines: readonly string[],
  prefixes: readonly string[],
  quoteLed: readonly string[],
  extra: readonly BlockReading[],
): string[] {
  const fenced = surelyFencedLines(lines, extra);
  let afterMarked = false;
  let depthBefore = 0;
  return lines.map((original, i) => {
    let line = original;
    const { depth, at } = indentedText(line);
    const edge = !fenced[i] && (afterMarked || depth !== depthBefore);
    if (edge && at !== null && prefixes.some((p) => line.startsWith(p, at))) line = markAt(line, at);
    const text = line.slice(LEAD.exec(line)?.[0].length ?? 0);
    afterMarked =
      text.startsWith(INERT_MARKER) &&
      (at !== null || quoteLed.some((p) => text.startsWith(p, INERT_MARKER.length)));
    depthBefore = depth;
    return line;
  });
}

/** Insert the inert marker at the first content line of every code block
 * whose text, trimmed, starts with a query prefix (`=` / `$=` plus any custom ones). */
export function makeCodeBlockQueriesInert(
  lines: readonly string[],
  prefixes: readonly string[] = DEFAULT_INLINE_QUERY_PREFIXES,
): string[] {
  const quoteLed = prefixes.filter((p) => p.startsWith(">"));
  const extra = quoteLed.length > 0 ? quoteLedReadings(quoteLed) : [];
  const quoted =
    quoteLed.length > 0 && lines.some((line) => line.includes(">"))
      ? quoteLedQueries(lines, quoteLed, extra)
      : new Map<number, number>();
  if (quoteLed.length === 0 && !lines.some((line) => isQueryLine(line, prefixes))) return [...lines];
  const firsts = firstContentLines(lines, extra);
  const marked = lines.map((line, i) => {
    const at = quoted.get(i);
    // A `>` query is marked where it starts; that also covers a `=` behind it.
    if (at !== undefined) return markAt(line, at);
    return firsts.has(i) && isQueryLine(line, prefixes) ? insertAt(line) : line;
  });
  return quoteLed.length > 0 ? markAtQuoteEdges(marked, prefixes, quoteLed, extra) : marked;
}

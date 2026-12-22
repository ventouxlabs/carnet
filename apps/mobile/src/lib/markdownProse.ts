// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Finds the parts of a markdown body that are prose, i.e. NOT inside a code
 * fence, an indented code block or a code span. Tracks blockquote and list
 * containers line by line per CommonMark, so a fence nested in either is
 * recognised and closed by the right line (or by its container ending).
 * Roughly linear in the input.
 */

/** Stands in for every character of a code span; never equal to real text. */
export const CODE_MASK = "\uFFFC";

export interface ProseBlock {
  /** Offset of the block in the source. */
  start: number;
  /** Raw text, container prefixes (`> `, `- `) included. */
  raw: string;
  /** Same length as `raw`, code span characters replaced by CODE_MASK. */
  masked: string;
  /** Offsets in `raw` where text directly follows a blockquote's `>` marker. */
  quoteEnds: Set<number>;
}

interface Container {
  /** Content column of a list item; null for a blockquote. */
  indent: number | null;
  /** A list item whose first line was empty: a blank line right after ends it. */
  bare: boolean;
}

// Deeper nesting is not worth the per-line cost; such lines are left alone.
const MAX_DEPTH = 100;

const RULE = /([-*_])(?: *\1){2,} *$/y;
const LIST_MARKER = /(?:[-+*]|(\d{1,9})[.)])(?= |$)/y;
const FENCE_OPEN = /(`{3,})[^`]*$|(~{3,})/y;
const HEADING = /#{1,6}(?: |$)/y;
const SETEXT = /(?:=+|-+) *$/y;

function matchAt(re: RegExp, text: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(text);
}

/** Tabs advance to the next multiple of four columns; only structure is read. */
function expandTabs(line: string): string {
  if (!line.includes("\t")) return line;
  let out = "";
  let col = 0;
  for (const part of line.split(/(\t)/)) {
    const text = part === "\t" ? " ".repeat(4 - (col % 4)) : part;
    out += text;
    col += text.length;
  }
  return out;
}

/** The offset in `line` of a column of its tab-expanded form. */
function offsetOfColumn(line: string, column: number): number {
  if (!line.includes("\t")) return column;
  let at = 0;
  for (let col = 0; col < column; at++) col += line[at] === "\t" ? 4 - (col % 4) : 1;
  return at;
}

function countSpaces(line: string, at: number): number {
  let n = 0;
  while (line[at + n] === " ") n++;
  return n;
}

/**
 * Classifies lines one at a time. `next` returns whether the line is code, and
 * whether a prose line continues the previous line's block.
 */
class BlockScanner {
  private stack: Container[] = [];
  private fence: { char: string; length: number } | null = null;
  private inParagraph = false;
  /** Column after the last blockquote marker of the current line, or -1. */
  quoteEnd = -1;

  next(source: string): { code: boolean; continues: boolean } {
    const line = expandTabs(source.replace(/\r$/, ""));
    this.quoteEnd = -1;
    let { at, matched } = this.matchContainers(line);

    if (this.fence) {
      if (matched === this.stack.length) {
        if (this.closesFence(line, at)) this.fence = null;
        return CODE;
      }
      this.fence = null; // its container ended
    }

    if (countSpaces(line, at) === line.length - at) {
      this.stack.length = matched;
      if (this.stack[matched - 1]?.bare) this.stack.pop();
      this.inParagraph = false;
      return NEW_PROSE;
    }
    for (const c of this.stack) c.bare = false;

    const openParagraph = this.inParagraph;
    const allMatched = matched === this.stack.length;
    let opened = false;
    const enter = () => {
      this.stack.length = matched;
      this.inParagraph = false;
    };

    for (;;) {
      const spaces = countSpaces(line, at);
      const text = at + spaces;
      if (opened && text === line.length) return NEW_PROSE; // an empty container
      if (spaces >= 4) {
        if (openParagraph && !opened) break; // paragraph continuation
        enter();
        return CODE;
      }
      if (matched >= MAX_DEPTH) {
        enter();
        return CODE;
      }
      if (line[text] === ">") {
        enter();
        this.stack.push({ indent: null, bare: false });
        matched++;
        opened = true;
        this.quoteEnd = text + 1;
        at = text + (line[text + 1] === " " ? 2 : 1);
        continue;
      }
      const fence = matchAt(FENCE_OPEN, line, text);
      if (fence) {
        enter();
        const run = fence[1] ?? fence[2];
        this.fence = { char: run[0], length: run.length };
        return CODE;
      }
      if (matchAt(HEADING, line, text)) {
        enter();
        return NEW_PROSE;
      }
      if (openParagraph && !opened && allMatched && matchAt(SETEXT, line, text)) {
        this.inParagraph = false;
        return CONTINUES;
      }
      if (matchAt(RULE, line, text)) {
        enter();
        return NEW_PROSE;
      }
      const marker = matchAt(LIST_MARKER, line, text);
      if (marker) {
        const after = text + marker[0].length;
        const gap = countSpaces(line, after);
        const empty = after + gap === line.length;
        // Inside a paragraph only a non-empty bullet or `1.` starts a list.
        const interrupts = !empty && (marker[1] === undefined || Number(marker[1]) === 1);
        if (interrupts || opened || !openParagraph || !allMatched) {
          enter();
          const pad = empty || gap > 4 ? 1 : gap;
          this.stack.push({ indent: spaces + marker[0].length + pad, bare: empty });
          matched++;
          opened = true;
          if (empty) return NEW_PROSE;
          at = after + pad;
          continue;
        }
      }
      break;
    }

    // Plain text: continues an open paragraph (lazily if a container is missing).
    if (openParagraph && !opened) return CONTINUES;
    this.stack.length = matched;
    this.inParagraph = true;
    return NEW_PROSE;
  }

  private matchContainers(line: string): { at: number; matched: number } {
    let at = 0;
    let matched = 0;
    for (const { indent } of this.stack) {
      const spaces = countSpaces(line, at);
      if (indent === null) {
        if (spaces > 3 || line[at + spaces] !== ">") break;
        this.quoteEnd = at + spaces + 1;
        at = this.quoteEnd + (line[this.quoteEnd] === " " ? 1 : 0);
      } else if (spaces >= indent) {
        at += indent;
      } else if (at + spaces !== line.length) {
        break;
      }
      matched++;
    }
    return { at, matched };
  }

  private closesFence(line: string, at: number): boolean {
    const { char, length } = this.fence!;
    const spaces = countSpaces(line, at);
    if (spaces > 3) return false;
    let end = at + spaces;
    while (line[end] === char) end++;
    return end - at - spaces >= length && end + countSpaces(line, end) === line.length;
  }
}

const CODE = { code: true, continues: false };
const NEW_PROSE = { code: false, continues: false };
const CONTINUES = { code: false, continues: true };

/** Replace code spans with CODE_MASK. A run of N backticks closes only on N. */
function maskCodeSpans(raw: string): string {
  if (!raw.includes("`")) return raw;
  const closers = new Map<number, { starts: number[]; next: number }>();
  for (const m of raw.matchAll(/`+/g)) {
    const entry = closers.get(m[0].length);
    if (entry) entry.starts.push(m.index);
    else closers.set(m[0].length, { starts: [m.index], next: 0 });
  }
  let out = "";
  let last = 0;
  const token = /\\[^]|`+/g;
  for (let m = token.exec(raw); m; m = token.exec(raw)) {
    if (m[0][0] === "\\") continue;
    const length = m[0].length;
    const entry = closers.get(length);
    if (!entry) continue;
    while (entry.next < entry.starts.length && entry.starts[entry.next] <= m.index) entry.next++;
    if (entry.next === entry.starts.length) continue;
    const end = entry.starts[entry.next] + length;
    out += raw.slice(last, m.index) + CODE_MASK.repeat(end - m.index);
    last = end;
    token.lastIndex = end;
  }
  return out + raw.slice(last);
}

export function proseBlocks(markdown: string): ProseBlock[] {
  const scanner = new BlockScanner();
  const ranges: { start: number; end: number; quoteEnds: Set<number> }[] = [];
  let start = 0;
  let previousWasProse = false;
  for (const line of markdown.split("\n")) {
    const { code, continues } = scanner.next(line);
    const end = start + line.length;
    if (!code && line.trim() !== "") {
      if (continues && previousWasProse) ranges[ranges.length - 1].end = end;
      else ranges.push({ start, end, quoteEnds: new Set() });
      if (scanner.quoteEnd >= 0) {
        const range = ranges[ranges.length - 1];
        range.quoteEnds.add(start - range.start + offsetOfColumn(line, scanner.quoteEnd));
      }
    }
    previousWasProse = !code;
    start = end + 1;
  }
  return ranges.map((r) => {
    const raw = markdown.slice(r.start, r.end);
    return { start: r.start, raw, masked: maskCodeSpans(raw), quoteEnds: r.quoteEnds };
  });
}

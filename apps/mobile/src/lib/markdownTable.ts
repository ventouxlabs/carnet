// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/** A GFM delimiter row (`|---|:--:|`), after any quote markers and indent. */
const DELIMITER_ROW = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;

const unquote = (line: string): string => line.replace(/^(?:\s*>)*/, "").trim();

/**
 * True when the markdown holds a GFM table. The rich editor has no table node,
 * so it silently deletes tables on save; callers keep such notes in the
 * markdown editor. Deliberately errs towards true (a table inside a code fence
 * also counts): a false positive only costs rich editing.
 */
export function hasMarkdownTable(markdown: string): boolean {
  const lines = markdown.split("\n").map(unquote);
  return lines.some(
    (line, i) =>
      line.includes("|") &&
      DELIMITER_ROW.test(line) &&
      (lines[i - 1] ?? "").includes("|"),
  );
}

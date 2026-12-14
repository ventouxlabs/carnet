// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The rich editor normalizes markdown on every read (bullet markers, emphasis
 * style, blank lines, escapes, trailing newline), so an open + Save with no
 * edits would rewrite almost every note. To detect "no edits" we read the
 * editor's own output once right after the seed lands (the baseline). If the
 * output at Save time still equals that baseline, nothing was edited and the
 * original seed is returned byte-for-byte, so the save planner skips the write.
 *
 * A null baseline (request timed out, or a Save raced it) means "unknown" and
 * falls back to returning the edited text as-is.
 */
export function resolveEditedBody(input: {
  seed: string;
  baseline: string | null;
  edited: string;
}): string {
  const { seed, baseline, edited } = input;
  return baseline !== null && edited === baseline ? seed : edited;
}

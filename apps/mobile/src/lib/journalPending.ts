/**
 * A raw, not-yet-enriched Journal entry inside a day file — and the pure string
 * operations to find, edit and replace it.
 *
 * A Journal day file (`Journal/2026-12-03.md`) holds MANY entries, so a capture
 * that could not be enriched (offline) cannot be a file of its own and cannot be
 * "re-enriched as the whole file" (see finishEnrichment.ts's
 * RE_ENRICHABLE_MODES for why that would destroy the day). Instead the raw text
 * is written INTO the day file between a pair of marker comments:
 *
 *     <!-- carnet:pending id=k3x9a-q7w2 -->
 *     the user's words, verbatim
 *     <!-- /carnet:pending id=k3x9a-q7w2 -->
 *
 * Enrichment later replaces exactly that span — markers included — with the
 * enriched entry. Nothing else in the file is touched, so entries written
 * before or after it (by Carnet, Obsidian or Syncthing) survive.
 *
 * Why markers rather than the `## HH:MM` headings the entries already have: an
 * enriched entry carries `#`/`##` headings of its own (`# Summary`,
 * `## Notes`, `## Actions`), so a heading cannot say where an entry ends. An
 * explicit pair can, and it is found by exact substring — independent of line
 * endings, of whatever headings the model produced, and of the user having
 * edited the words in between.
 *
 * Everything here is pure: no filesystem, no settings, no React Native — so the
 * edge cases (and there are many) are exhaustively unit-testable.
 */

/** Ids are lowercase alphanumerics joined by single hyphens. The strict shape
 * is what makes the marker regexes below safe to build from an id. */
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A fresh, unique entry id. Non-crypto on purpose (RN has no
 * crypto.getRandomValues without a native polyfill): it names an entry within
 * one day file, it is not a secret. Time plus a random suffix is ample. */
export function newJournalEntryId(
  now: number = Date.now(),
  random: () => number = Math.random,
): string {
  const time = now.toString(36);
  const rand = Math.floor(random() * 36 ** 6)
    .toString(36)
    .padStart(6, "0");
  return `${time}-${rand}`;
}

export function isValidEntryId(id: string): boolean {
  return ID_RE.test(id);
}

function open(id: string): string {
  return `<!-- carnet:pending id=${id} -->`;
}

function close(id: string): string {
  return `<!-- /carnet:pending id=${id} -->`;
}

/** Matches an OPENING marker for any id — used to list pending entries. */
const ANY_OPEN_RE = /<!-- carnet:pending id=([a-z0-9]+(?:-[a-z0-9]+)*) -->/g;

/**
 * Keep the user's text from forging or breaking a marker. A user who pastes
 * text containing `<!-- carnet:pending id=… -->` (a note about this very
 * feature, say) must not be able to make enrichment replace the wrong span, and
 * the text between two markers must never itself contain one. A zero-width
 * space between the dashes defuses the lookalike while leaving it readable.
 */
export function defuseMarkerLookalikes(text: string): string {
  return text.replace(/<!--(\s*\/?\s*carnet:pending)/gi, "<!-​-$1");
}

/** Opening or closing marker for any well-formed id, plus the newline when the
 * marker sits alone on its line. Defused lookalikes never match (the zero-width
 * space breaks `<!--`). */
const ANY_MARKER_LINE_RE =
  /^[ \t]*<!-- \/?carnet:pending id=[a-z0-9]+(?:-[a-z0-9]+)* -->[ \t]*(?:\r?\n|$)|<!-- \/?carnet:pending id=[a-z0-9]+(?:-[a-z0-9]+)* -->/gm;

/**
 * Display-only: drop the pending-entry marker comments (the renderer has HTML
 * off, so they would show as literal text) and keep the entry text. Never feed
 * the result back into a write path.
 */
export function stripPendingMarkersForDisplay(markdown: string): string {
  return markdown.replace(ANY_MARKER_LINE_RE, "");
}

/** The marker-wrapped block for one raw entry. `text` is trimmed: the markers,
 * not stray blank lines, carry the entry's extent. */
export function pendingBlock(id: string, text: string): string {
  if (!isValidEntryId(id)) throw new Error(`Invalid journal entry id: ${id}`);
  return `${open(id)}\n${defuseMarkerLookalikes(text.trim())}\n${close(id)}`;
}

export interface PendingEntry {
  /** The words between the markers, trimmed. */
  text: string;
  /** Offset of the opening marker. */
  start: number;
  /** Offset just past the closing marker. */
  end: number;
}

/**
 * Locate one pending entry by id. Returns null — never a guess — unless there is
 * exactly one opening and exactly one closing marker for that id, in order. A
 * duplicated id, a lone marker (the user deleted half of it) or reversed
 * markers all mean "this is no longer the entry we wrote", and the caller then
 * leaves the file alone.
 */
export function findPendingEntry(markdown: string, id: string): PendingEntry | null {
  if (!isValidEntryId(id)) return null;
  const o = open(id);
  const c = close(id);
  const start = markdown.indexOf(o);
  if (start === -1) return null;
  if (markdown.indexOf(o, start + o.length) !== -1) return null;
  const closeAt = markdown.indexOf(c, start + o.length);
  if (closeAt === -1) return null;
  if (markdown.indexOf(c, closeAt + c.length) !== -1) return null;
  // A closing marker BEFORE the opening one is a lone/reversed pair.
  const earlierClose = markdown.indexOf(c);
  if (earlierClose !== -1 && earlierClose < start) return null;
  return {
    text: markdown.slice(start + o.length, closeAt).trim(),
    start,
    end: closeAt + c.length,
  };
}

/** Ids of every well-formed pending entry in the file, in file order. A
 * half-deleted pair is not listed: there is nothing left to enrich. */
export function listPendingEntryIds(markdown: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of markdown.matchAll(ANY_OPEN_RE)) {
    const id = match[1];
    if (seen.has(id)) continue;
    seen.add(id);
    if (findPendingEntry(markdown, id)) ids.push(id);
  }
  return ids;
}

export function hasPendingEntries(markdown: string): boolean {
  return listPendingEntryIds(markdown).length > 0;
}

/**
 * Replace one pending entry — markers and all — with `replacement`. Everything
 * outside the span is returned byte-for-byte. Null when the entry cannot be
 * found cleanly (see findPendingEntry), so the caller never writes a guess.
 */
export function replacePendingEntry(
  markdown: string,
  id: string,
  replacement: string,
): string | null {
  const entry = findPendingEntry(markdown, id);
  if (!entry) return null;
  return markdown.slice(0, entry.start) + replacement.trim() + markdown.slice(entry.end);
}

/** Rewrite the words of a pending entry, keeping it pending (the user edited it
 * before it was enriched). Null when the entry cannot be found cleanly. */
export function setPendingEntryText(
  markdown: string,
  id: string,
  text: string,
): string | null {
  const entry = findPendingEntry(markdown, id);
  if (!entry) return null;
  return markdown.slice(0, entry.start) + pendingBlock(id, text) + markdown.slice(entry.end);
}

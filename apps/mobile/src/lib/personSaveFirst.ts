/**
 * Raw-first Person capture, for when enrichment can't run (offline).
 *
 * A Person capture normally enriches first and shows a preview before anything
 * is written. When the provider is unreachable that left the capture in the
 * opaque offline queue — invisible, uneditable, with no way to enrich it by
 * hand. Instead, the user's own words (card OCR + context) are written to
 * People/ as a plain `pending-enrich` note, exactly like a save-first Idea:
 * visible in the vault, editable, and finished later by Enrich now / Finish
 * enrichment / the queue drain, all of which enrich it IN PLACE.
 *
 * Only the OFFLINE path uses this. Online Person capture is unchanged.
 *
 * The file is not renamed when enrichment lands (the same accepted price as a
 * save-first Idea), so the raw stem is taken from the first line of the card
 * text — usually the name — rather than a generic "Unknown Person".
 */

import { isAiEnabled } from "./aiEnabled";
import { newRevToken, PENDING_ENRICH_STATUS, RAW_REV_FIELD } from "./ideaSaveFirst";
import { upsertFrontmatterField } from "./frontmatter";
import { mergeUserTags } from "./tags";
import {
  enrichPersonInPlace,
  RAW_NOTE_MARKER_FIELDS,
  type EnrichInPlaceOutcome,
} from "./personInPlace";
import {
  getModificationTime,
  updateNote,
  writePerson,
} from "./writer";
import type { Root } from "./vaultRoot";
import type { VaultContext } from "./vaultContext";
import type { QueuePayload } from "./queue";

export interface RawPersonInput {
  /** Text read off the business card (may be empty for a typed capture). */
  ocrResult: string;
  /** The user's free-text context. */
  context: string;
  tags: string[];
  location?: string;
}

/** The note body: the user's context, then the card text, each verbatim. This
 * is also exactly what re-enrichment later reads back (it feeds the whole body
 * to the Person prompt), so nothing here may be decoration. */
export function rawPersonBody(input: Pick<RawPersonInput, "ocrResult" | "context">): string {
  return [input.context.trim(), input.ocrResult.trim()].filter(Boolean).join("\n\n");
}

/** Deterministic client-side markdown written before any enrichment. `created`
 * is pinned across an edit-and-resubmit; `rev` differs on every call. */
export function buildRawPersonMarkdown(
  input: RawPersonInput,
  now: Date = new Date(),
  rev: string = newRevToken(),
  pending: boolean = true,
): string {
  const pendingLines = pending ? `status: ${PENDING_ENRICH_STATUS}\n${RAW_REV_FIELD}: ${rev}\n` : "";
  let md = `---\ncreated: ${now.toISOString()}\n${pendingLines}---\n${rawPersonBody(input)}\n`;
  md = mergeUserTags(md, input.tags);
  if (input.location) md = upsertFrontmatterField(md, "location", input.location);
  return md;
}

/** The name given to writePerson: the first non-blank line of the card text,
 * else of the context. Empty when neither has one, so writePerson falls back
 * to its own "Unknown Person" stem. */
export function rawPersonStemSource(input: Pick<RawPersonInput, "ocrResult" | "context">): string {
  for (const text of [input.ocrResult, input.context]) {
    const line = text
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (line) return line.slice(0, 60);
  }
  return "";
}

export interface WriteRawPersonResult {
  filepath: string;
  /** Conflict-guard baseline for the enrichment that follows; null on SAF. */
  mtime: number | null;
  /** The exact bytes written. */
  markdown: string;
}

/** Create the raw Person note. A name collision gets a numbered sibling —
 * never an overwrite — exactly as writePerson does for an enriched one. */
export async function writeRawPerson(
  input: RawPersonInput,
  now?: Date,
  root?: Root,
): Promise<WriteRawPersonResult> {
  const markdown = buildRawPersonMarkdown(input, now, undefined, await isAiEnabled());
  const stem = rawPersonStemSource(input);
  const { filepath } = root
    ? await writePerson(stem, "", markdown, root)
    : await writePerson(stem, "", markdown);
  return { filepath, mtime: await getModificationTime(filepath), markdown };
}

/** Overwrite an EXISTING raw Person note with a revised draft — the edit and
 * resubmit path. Not writeRawPerson: that would leave the original orphaned
 * beside a `-2` twin. */
export async function rewriteRawPerson(
  input: RawPersonInput & { filepath: string },
  now?: Date,
): Promise<WriteRawPersonResult> {
  const markdown = buildRawPersonMarkdown(input, now, undefined, await isAiEnabled());
  await updateNote(input.filepath, markdown);
  return { filepath: input.filepath, mtime: await getModificationTime(input.filepath), markdown };
}

/** Enrich a raw Person note in place, guarded so a synced or hand edit made in
 * the meantime is kept rather than clobbered. */
export function enrichRawPersonInPlace(input: {
  filepath: string;
  expectedMtime: number | null;
  expectedContent: string | null;
  /** The raw note as written — its own frontmatter is carried onto the result. */
  rawMarkdown: string;
  person: RawPersonInput;
  vaultContext?: VaultContext;
}): Promise<EnrichInPlaceOutcome> {
  return enrichPersonInPlace({
    filepath: input.filepath,
    expectedMtime: input.expectedMtime,
    expectedContent: input.expectedContent,
    ocrResult: input.person.ocrResult,
    context: input.person.context,
    preserveFrontmatterFrom: input.rawMarkdown,
    neverPreserve: RAW_NOTE_MARKER_FIELDS,
    tags: input.person.tags,
    location: input.person.location,
    vaultContext: input.vaultContext,
  });
}

/** The in-place retry the queue drains for a raw Person note. The note is
 * already on disk, so the drain enriches THAT file (guarded by the baselines)
 * rather than writing a twin. */
export function buildPersonRetryPayload(
  person: RawPersonInput,
  retry: {
    filepath: string;
    baselineMtime: number | null;
    baselineContent: string | null;
    vaultContext?: VaultContext;
  },
): QueuePayload {
  return {
    mode: "person",
    ocrResult: person.ocrResult,
    context: person.context,
    tags: person.tags,
    location: person.location,
    filepath: retry.filepath,
    baselineMtime: retry.baselineMtime,
    baselineContent: retry.baselineContent,
    vaultContext: retry.vaultContext,
  };
}

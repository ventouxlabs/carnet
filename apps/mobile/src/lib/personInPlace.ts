// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * mtime-guarded in-place enrichment for Person notes.
 *
 * Idea has had this since save-first (ideaSaveFirst.ts's applyEnrichedIdea /
 * enrichIdeaInPlace pair); Person never did. Its only writer is `writePerson`,
 * which always creates a fresh collision-suffixed file and carries no mtime
 * conflict guard. Re-enriching an existing note needs exactly that, so it is
 * built here from `updateNoteIfUnchanged` directly.
 *
 * Journal is deliberately absent. A Journal day file holds MANY entries under
 * `## HH:MM` headings, so "re-enrich this file" would collapse a whole day into
 * one enrichment of the concatenated text and destroy that structure. Journal
 * re-enrichment needs to be entry-scoped, which is a different operation than
 * this whole-file overwrite — see finishEnrichment.ts's isReEnrichableMode.
 */

import {
  enrichPerson,
  isInsecureTransportError,
  isNotConfiguredError,
  isPermanentError,
} from "./dispatcher";
import { preserveFrontmatterFields, upsertFrontmatterField } from "./frontmatter";
import { mergeUserTags } from "./tags";
import { injectAttachments, updateNoteIfUnchanged, type AttachmentRef } from "./writer";
import type { VaultContext } from "./vaultContext";

/**
 * Outcome of an in-place Person enrichment. Same shape and same `kind`
 * discriminant as EnrichIdeaOutcome so every caller handles both alike.
 */
export type EnrichInPlaceOutcome =
  | { kind: "updated"; markdown: string }
  | { kind: "conflict" }
  | { kind: "failed"; transient: boolean; reason: string };

/** Frontmatter keys that mark a note as a RAW save-first capture (`rev` is the
 * raw note's revision token, `status` is `pending-enrich`). A leaf constant, so
 * finishEnrichment and the queue drain can use it without importing
 * ideaSaveFirst's dependency chain. Never carried onto an enriched note, or it
 * would stay `pending-enrich` forever. */
export const RAW_NOTE_MARKER_FIELDS = ["rev", "status"] as const;

export interface EnrichPersonInPlaceInput {
  filepath: string;
  /** Baseline read BEFORE the model call — see finishEnrichment.ts. */
  expectedMtime: number | null;
  /** The note's content at that same moment. Carries the conflict guard on SAF
   * vaults, which report no mtime — see writer.ts's updateNoteIfUnchanged. */
  expectedContent?: string | null;
  ocrResult: string;
  context: string;
  /** The note as it exists on disk. Every frontmatter field it carries that the
   * model's output leaves empty is carried over — see preserveFrontmatterFields. */
  preserveFrontmatterFrom?: string;
  /** Extra frontmatter keys that must NOT be carried over from
   * `preserveFrontmatterFrom`, on top of the always-excluded
   * tags/fallback/enhanced. A raw save-first note passes `status` and `rev` so
   * its `pending-enrich` marker cannot survive onto the enriched note. */
  neverPreserve?: readonly string[];
  /** Re-merged onto the model's output, which knows nothing about them. */
  tags: string[];
  location?: string;
  attachments?: AttachmentRef[];
  /** Context frozen by the note route so vault tag hints stay in this vault. */
  vaultContext?: VaultContext;
}

/**
 * Re-enrich a Person note, overwriting the given file in place.
 *
 * The model returns its own frontmatter and body with no knowledge of what the
 * user filed the note under, so the tags/location/attachments carried by the
 * existing note are merged back on before the write — the same pipeline, in the
 * same order, as applyEnrichedIdea and captureConfirmSave's composeMarkdown.
 * Skipping it silently drops the user's filing metadata on every re-enrich.
 */
export async function enrichPersonInPlace(
  input: EnrichPersonInPlaceInput,
): Promise<EnrichInPlaceOutcome> {
  let enriched: string;
  try {
    const result = await enrichPerson(
      { ocrResult: input.ocrResult, context: input.context },
      { vaultContext: input.vaultContext },
    );
    enriched = result.markdown;
  } catch (e: unknown) {
    const reason = e instanceof Error ? e.message : String(e);
    // Not-configured + 4xx are permanent (no retry helps); everything else
    // (network / timeout / 5xx) is transient and safe to queue for a drain.
    // Insecure transport (a plain-http remote URL) joins the non-transient set:
    // it looks like a connection error but only a Settings change can fix it,
    // so queueing it would burn retries on a request that can never succeed.
    // Consistency-hardening here rather than a live fix: this function's only
    // caller (finishEnrichment's mapInPlaceOutcome) already collapses every
    // failure to one shape and never reads `transient`. The capture paths that
    // DO act on it classify through captureErrorDecision.ts, which carries the
    // same rule — keeping the two in step is the point.
    const transient =
      !isNotConfiguredError(e) && !isPermanentError(e) && !isInsecureTransportError(e);
    return { kind: "failed", transient, reason };
  }

  return applyEnrichedPerson(input, enriched);
}

/**
 * Merge the note's own metadata onto a model reply and write it in place,
 * guarded against a concurrent edit. Split out of enrichPersonInPlace so the
 * queue drain — which needs the model call's TYPED errors to classify a row as
 * permanent or transient — can call the model itself and still apply the result
 * through exactly this pipeline.
 */
export async function applyEnrichedPerson(
  input: Omit<EnrichPersonInPlaceInput, "ocrResult" | "context">,
  enriched: string,
): Promise<EnrichInPlaceOutcome> {
  // Before anything else: the re-enrich prompt is fed the BODY only, so every
  // contact field the note carried (email/phone/company/linkedin/met/where, and
  // anything the user added by hand) is invisible to the model and comes back
  // empty or missing. Restoring them generically is deliberate — the named
  // tags → location → attachments allowlist below has had to grow once per
  // field, each time after that field was already lost from someone's vault.
  //
  // `tags` is excluded because mergeUserTags below owns it outright — leaving
  // preservation anywhere near the field it does not own is how the model's own
  // fresh tags got overwritten with the note's older list.
  let md = input.preserveFrontmatterFrom
    ? preserveFrontmatterFields(
        enriched,
        input.preserveFrontmatterFrom,
        ["tags", "fallback", "enhanced", ...(input.neverPreserve ?? [])],
        ["created"],
      )
    : enriched;
  md = injectAttachments(md, input.attachments ?? []);
  md = mergeUserTags(md, input.tags);
  if (input.location) md = upsertFrontmatterField(md, "location", input.location);

  const { ok } = await updateNoteIfUnchanged(
    input.filepath,
    md,
    input.expectedMtime,
    input.expectedContent,
  );
  return ok ? { kind: "updated", markdown: md } : { kind: "conflict" };
}

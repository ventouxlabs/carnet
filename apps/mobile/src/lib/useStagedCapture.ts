/**
 * Everything staged beside the words of a capture, lifted out of CaptureScreen:
 * tags, location, places, and the attachments picked but not yet written —
 * with the picker, the once-per-attachment vault write, and the clears that
 * run once a capture is safely persisted.
 */

import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import type { VoiceButtonHandle } from "../voice/VoiceButton";
import { persistAttachments as persistAttachmentsToVault } from "./attachmentPersistence";
import { pickAttachment, type PickedAttachment } from "./attachments";
import type { VaultContext } from "./vaultContext";
import { resolveContextRoot } from "./vaultRoot";
import type { AttachmentRef, Place } from "./writer";

export interface StagedCaptureDeps {
  setError: Dispatch<SetStateAction<string | null>>;
  /** The vault the current attempt began under — see CaptureScreen. */
  attemptVaultContextRef: MutableRefObject<VaultContext | null>;
}

export function useStagedCapture({ setError, attemptVaultContextRef }: StagedCaptureDeps) {
  // Attachments picked but not yet written — held until the capture commits
  // (confirmSave online, or enqueue offline) so cancelling at preview leaves
  // no orphaned binaries on disk. Idea + Journal only.
  const [pending, setPending] = useState<PickedAttachment[]>([]);
  // Mirrors preservedAttachmentsRef for display only: attachments already
  // written to disk from an earlier submit in this capture (Edit tapped
  // mid-enrichment), shown read-only in the meta sheet so the user doesn't
  // wrongly conclude they need to re-attach — see CaptureMetaSheet.
  const [savedAttachments, setSavedAttachments] = useState<
    { filename: string; kind: "image" | "file" }[]
  >([]);
  // User-entered tags, merged into the note frontmatter at write time (both the
  // online and offline paths).
  const [tags, setTags] = useState<string[]>([]);
  // User-selected location as a `lat,lon` string, injected into frontmatter on save.
  const [location, setLocation] = useState<string | null>(null);
  // Named places for this entry, written into the note BODY (not frontmatter) so
  // several same-day journal entries each keep their own. Journal only.
  const [places, setPlaces] = useState<Place[]>([]);

  // Handle to the active VoiceButton (Idea/Journal). Lets the attach handlers
  // gracefully stop dictation + commit the partial transcript before the picker
  // opens — otherwise the picker Activity backgrounds the app and the in-flight
  // transcript is stranded (never emitted as final).
  const voiceRef = useRef<VoiceButtonHandle>(null);

  /** Open the picker and stage the chosen attachment. Surfaces the friendly
   * cap/read error from pickAttachment rather than dropping it. */
  const addAttachment = async (imagesOnly: boolean): Promise<void> => {
    voiceRef.current?.stopAndFlush();
    setError(null);
    try {
      const picked = await pickAttachment({ imagesOnly });
      if (picked) setPending((prev) => [...prev, picked]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const removeAttachment = (index: number): void => {
    // No stopAndFlush() here: removing a staged chip is a pure state update with
    // no Activity switch, so dictation isn't interrupted — flushing would only
    // force-stop the mic mid-sentence. The picker path (addAttachment) is the one
    // that backgrounds the app and needs the flush.
    setPending((prev) => prev.filter((_, i) => i !== index));
  };

  // Remembers which staged attachments are already on disk, keyed by the
  // picked-attachment object. A failed commit (writeIdea/enqueue threw) leaves
  // `pending` intact; without this a retry would re-run writeBinary and, since
  // findCollisionFreeName never overwrites, strand the first write as an
  // orphan (`sketch.jpg` unreferenced, `sketch-2.jpg` linked). Keying by object
  // identity also means removing an attachment between attempts drops it
  // cleanly and a newly-added one still gets written.
  const persistedRefs = useRef(new WeakMap<PickedAttachment, AttachmentRef>());

  /** Write every staged attachment to the vault (once each) and return the
   * rel-path references to embed/queue. Thin closure over the current staged
   * set + the dedup cache; the write/dedup logic lives in
   * lib/attachmentPersistence so it's unit-testable without a renderer. */
  const persistAttachments = (vaultContext = attemptVaultContextRef.current): Promise<AttachmentRef[]> =>
    persistAttachmentsToVault(
      pending,
      persistedRefs.current,
      vaultContext ? resolveContextRoot(vaultContext) : undefined,
    );

  /** Clear every staged-metadata field once a capture is safely persisted
   * (written to disk, queued, or enqueued) — repeated across the offline
   * queue, save-first commit, and confirmSave (Idea/Journal) so the next
   * capture starts fresh with nothing carried over. */
  const clearStagedAttachmentsAndMeta = (): void => {
    setPending([]);
    setSavedAttachments([]);
    setTags([]);
    setLocation(null);
    setPlaces([]);
  };

  /** Same clear, minus the attachment fields — Person captures never stage
   * attachments, so confirmSave's person branch only has tags/location/
   * places to reset. */
  const clearStagedMeta = (): void => {
    setTags([]);
    setLocation(null);
    setPlaces([]);
  };

  return {
    pending,
    savedAttachments,
    setSavedAttachments,
    tags,
    setTags,
    location,
    setLocation,
    places,
    setPlaces,
    voiceRef,
    addAttachment,
    removeAttachment,
    persistAttachments,
    clearStagedAttachmentsAndMeta,
    clearStagedMeta,
  };
}

/**
 * The capture form's typed words and their draft persistence, lifted out of
 * CaptureScreen: restore on entry, debounced autosave while typing, and the
 * settings read once alongside the restore (preview-before-save, which backend
 * and provider the screen's copy should name).
 *
 * Restore and the settings read share one effect because the draft's storage
 * key depends on the vault profile those settings name.
 */

import { useEffect, useState } from "react";

import { loadDraft, saveDraft } from "./captureDraft";
import type { CapturePhase } from "./captureDisplay";
import { resolveActiveProvider, UNKNOWN_PROVIDER_LABEL } from "./llmProviders";
import { getSettings } from "./settings";
import type { CaptureMode } from "./storage";
import { captureVaultContext } from "./vaultContext";
import { DEFAULT_VAULT_PROFILE_ID } from "./vaultProfiles";

export function useCaptureForm(mode: CaptureMode, phase: CapturePhase) {
  const [text, setText] = useState("");
  const [transcript, setTranscript] = useState("");
  const [ocrText, setOcrText] = useState("");
  // Save-first vs. blocking-preview for Idea. Default false = save-first (the raw
  // note is written immediately, enrichment updates it in place). Loaded from
  // settings on mount; Journal/Person never consult it.
  const [previewBeforeSave, setPreviewBeforeSave] = useState(false);
  // Which backend the submitting-phase label names — read once alongside
  // previewBeforeSave so "OmniRoute is structuring…" doesn't show while a
  // capture is actually enriching via the local backend (or vice versa).
  const [llmBackend, setLlmBackend] = useState<"omniroute" | "local">("omniroute");
  // Active provider's display label — read once alongside llmBackend, threaded
  // into classifyCaptureError/planSaveFirstOutcome so their queue/error copy
  // names the real provider instead of a hardcoded one.
  const [providerLabel, setProviderLabel] = useState(UNKNOWN_PROVIDER_LABEL);

  // Draft persistence: restore on entry, autosave (debounced) while typing,
  // cleared at every point the capture is safely persisted. State (not a
  // ref) so the autosave effect re-arms as soon as the restore completes —
  // otherwise text typed before loadDraft resolves isn't persisted until
  // the next keystroke. The guard also stops the empty first render from
  // wiping a stored draft before it loads.
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftProfileId, setDraftProfileId] = useState(DEFAULT_VAULT_PROFILE_ID);
  useEffect(() => {
    let cancelled = false;
    // A draft belongs to the vault that was active when this capture form was
    // opened. Read Settings before touching its storage key so switching to
    // Work never restores a half-written Personal note.
    getSettings()
      .then((settings) => {
        const profileId = captureVaultContext(settings).profileId;
        if (!cancelled) setDraftProfileId(profileId);
        setPreviewBeforeSave(settings.previewBeforeSave);
        setLlmBackend(settings.activeProviderId === "relais" ? "local" : "omniroute");
        if (Array.isArray(settings.llmProviders) && settings.llmProviders.length > 0) {
          setProviderLabel(
            resolveActiveProvider(settings.llmProviders, settings.activeProviderId).label,
          );
        }
        return loadDraft(mode, profileId);
      })
      .then((draft) => {
        if (cancelled || !draft) return;
        // Only fill fields the user hasn't already typed into (e.g. a fast
        // dictation landing before the async load resolves).
        setText((cur) => cur || draft.text);
        setTranscript((cur) => cur || draft.transcript);
        setOcrText((cur) => cur || draft.ocrText);
      })
      // A failed draft read means starting blank — the benign outcome; the
      // finally below still unlatches draft persistence either way.
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setDraftLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  useEffect(() => {
    if (!draftLoaded || phase !== "input") return;
    const timer = setTimeout(() => {
      saveDraft(mode, { text, transcript, ocrText }, draftProfileId).catch(() => {
        // Best-effort: a failed autosave must never surface mid-typing.
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [draftLoaded, draftProfileId, mode, phase, text, transcript, ocrText]);

  return {
    text,
    setText,
    transcript,
    setTranscript,
    ocrText,
    setOcrText,
    previewBeforeSave,
    llmBackend,
    providerLabel,
    draftProfileId,
  };
}

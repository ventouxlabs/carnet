import { useEffect, type MutableRefObject } from "react";
import { Alert, Platform, ToastAndroid } from "react-native";

import type { CapturePhase } from "./captureDisplay";

export interface LeaveGuardInputs {
  phase: CapturePhase;
  text: string;
  transcript: string;
  ocrText: string;
  /** Staged (not yet written) attachments. */
  pendingCount: number;
}

/** True when leaving the Capture screen would abandon unsaved input. */
export function shouldGuardLeave(i: LeaveGuardInputs): boolean {
  if (i.phase !== "input") return false;
  return (
    i.text.trim().length > 0 ||
    i.transcript.trim().length > 0 ||
    i.ocrText.trim().length > 0 ||
    i.pendingCount > 0
  );
}

/** Brief "Saved" confirmation shown as the screen closes (Android toast; the
 * Capture screen unmounts, so an in-screen snackbar can't outlive goBack). */
export function notifySaved(): void {
  if (Platform.OS === "android") ToastAndroid.show("Saved", ToastAndroid.SHORT);
}

interface NavLike {
  addListener: (
    event: "beforeRemove",
    cb: (e: { preventDefault: () => void; data: { action: unknown } }) => void,
  ) => () => void;
  dispatch: (action: never) => void;
}

/** Confirm before back-navigation throws away typed input. Drafts autosave,
 * so "Keep draft" is a real option alongside "Discard". `allowLeaveRef` is
 * set by deliberate exits (a completed save). */
export function useDiscardGuard(
  navigation: NavLike,
  active: boolean,
  allowLeaveRef: MutableRefObject<boolean>,
  onDiscard: () => void,
): void {
  useEffect(() => {
    if (!active) return undefined;
    return navigation.addListener("beforeRemove", (e) => {
      if (allowLeaveRef.current) return;
      e.preventDefault();
      const leave = () => navigation.dispatch(e.data.action as never);
      Alert.alert("Leave this capture?", "Your words are kept as a draft unless you discard them.", [
        { text: "Keep writing", style: "cancel" },
        { text: "Keep draft", onPress: leave },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => {
            onDiscard();
            leave();
          },
        },
      ]);
    });
  }, [navigation, active, allowLeaveRef, onDiscard]);
}

/** Why Save is disabled, for the helper line under the action bar. */
export function saveDisabledHint(mode: string, aiOn: boolean = true): string {
  if (mode === "journal") return "Write or dictate something to enable Save.";
  if (mode === "person") {
    return aiOn
      ? "Scan a card or type some text to enable Save."
      : "Type or dictate something to enable Save.";
  }
  return "Type or dictate something to enable Save.";
}

/** How the capture screen is left: the confirm-before-discarding guard, plus
 * the two deliberate exits that bypass it (a finished save, or Discard). */

import { useCallback, useRef } from "react";

import { clearDraft } from "./captureDraft";
import {
  notifySaved,
  shouldGuardLeave,
  useDiscardGuard,
  type LeaveGuardInputs,
} from "./captureLeaveGuard";
import type { CaptureMode } from "./storage";

export interface CaptureLeaveDeps extends LeaveGuardInputs {
  navigation: Parameters<typeof useDiscardGuard>[0] & { goBack: () => void };
  mode: CaptureMode;
  draftProfileId: string;
}

export function useCaptureLeave({
  navigation,
  mode,
  draftProfileId,
  ...inputs
}: CaptureLeaveDeps) {
  // Deliberate exits (a finished save, or an explicit Discard) bypass the
  // leave-confirmation below.
  const allowLeaveRef = useRef(false);
  const leaveSaved = () => {
    allowLeaveRef.current = true;
    notifySaved();
    navigation.goBack();
  };
  const discardDraft = useCallback(() => {
    allowLeaveRef.current = true;
    void clearDraft(mode, draftProfileId).catch(() => undefined);
  }, [mode, draftProfileId]);
  useDiscardGuard(navigation, shouldGuardLeave(inputs), allowLeaveRef, discardDraft);

  return { leaveSaved, discardDraft };
}

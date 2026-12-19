/** State-aware caption beside the dictation button. `idleHint` is the
 * mode-specific text shown when nothing is happening (e.g. "Tap to dictate"). */
export function dictationHint(
  state: { isListening: boolean; detecting: boolean },
  idleHint: string,
): string {
  if (state.detecting) return "Getting the microphone ready…";
  if (state.isListening) return "Listening… tap to stop";
  return idleHint;
}

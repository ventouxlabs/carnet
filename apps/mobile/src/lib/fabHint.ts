import AsyncStorage from "@react-native-async-storage/async-storage";

/** One-time "Hold for more" hint on the capture FAB. The dismissed flag is
 * persisted so the hint never nags once the user has seen it. */
export const FAB_HINT_DISMISSED_KEY = "carnet.fabHintDismissed.v1";

/** True while the hint should still be shown. Storage errors hide the hint
 * (a missing nudge is better than one that can never be dismissed). */
export async function shouldShowFabHint(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(FAB_HINT_DISMISSED_KEY)) !== "1";
  } catch {
    return false;
  }
}

export async function dismissFabHint(): Promise<void> {
  try {
    await AsyncStorage.setItem(FAB_HINT_DISMISSED_KEY, "1");
  } catch {
    // Best-effort: worst case the hint shows once more.
  }
}

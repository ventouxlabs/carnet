import { useSyncExternalStore } from "react";

import { lastKnownAiEnabled, subscribeAiEnabled } from "./aiEnabledSignal";

/** The AI switch as last published (App.tsx at startup, then every settings
 * save), without a settings read of its own. */
export function useAiShown(): boolean {
  return useSyncExternalStore(subscribeAiEnabled, lastKnownAiEnabled);
}

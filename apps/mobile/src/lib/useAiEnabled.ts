import { useEffect, useState } from "react";

import { isAiEnabled } from "./aiEnabled";
import { lastKnownAiEnabled, publishAiEnabled, subscribeAiEnabled } from "./aiEnabledSignal";

/** Live value of the AI switch, for hiding AI-only UI. */
export function useAiEnabled(): boolean {
  const [on, setOn] = useState(lastKnownAiEnabled);
  useEffect(() => {
    const unsubscribe = subscribeAiEnabled(setOn);
    void isAiEnabled().then(publishAiEnabled);
    return unsubscribe;
  }, []);
  return on;
}

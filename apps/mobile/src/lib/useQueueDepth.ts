/** The offline queue's depth for the capture screen's status line. Opening the
 * screen also drains the queue, then re-reads the depth. */

import { useEffect, useState } from "react";

import { drainQueue, getQueueDepth } from "./queue";

export function useQueueDepth() {
  const [queueDepth, setQueueDepth] = useState(0);

  useEffect(() => {
    void getQueueDepth().then(setQueueDepth);
    // Drain any queued captures on screen open
    void drainQueue().then(() => getQueueDepth().then(setQueueDepth));
  }, []);

  return { queueDepth, setQueueDepth };
}

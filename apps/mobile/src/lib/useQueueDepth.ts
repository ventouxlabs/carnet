/** The offline queue's depth for the capture screen's status line. Opening the
 * screen also drains the queue, then re-reads the depth. It then follows changes
 * made elsewhere: the foreground drain and the open-app retry (queueRetry.ts). */

import { useEffect, useState } from "react";

import { drainQueue, getQueueDepth } from "./queue";
import { subscribeVaultDataChanges } from "./vaultDataChanges";

export function useQueueDepth() {
  const [queueDepth, setQueueDepth] = useState(0);

  useEffect(() => {
    void getQueueDepth().then(setQueueDepth);
    // Drain any queued captures on screen open
    void drainQueue().then(() => getQueueDepth().then(setQueueDepth));
  }, []);

  useEffect(
    () =>
      subscribeVaultDataChanges((change) => {
        if (change.queue) getQueueDepth().then(setQueueDepth).catch(() => undefined);
      }),
    [],
  );

  return { queueDepth, setQueueDepth };
}

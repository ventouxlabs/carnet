/**
 * How often the unattended queue retry (queueRetry.ts) may re-send one capture.
 *
 * A request that left the device and then timed out or came back 5xx may have
 * been a billed model call, and against a reachable provider the same row can
 * fail that way forever. So each row gets a widening wait after every such
 * failure and, after the last one, no more unattended sends in this app process.
 *
 * It is NOT a failure count: the row keeps its attempts and stays "waiting", and
 * the user-driven triggers (cold start, foreground, opening Capture) still try
 * it. The unreachable-provider case never gets here — nothing was sent.
 *
 * In memory on purpose: a restart is itself a user-driven trigger.
 */

const MINUTE_MS = 60_000;

/** Wait after the 1st, 2nd, … failed send. One more send than there are waits. */
export const RESEND_WAITS_MS: readonly number[] = [2, 5, 15, 30, 60].map((m) => m * MINUTE_MS);

/** Most unattended sends one row can cost while the app stays open. One send may
 * also try the fallback provider, as any enrichment does. */
export const MAX_UNATTENDED_SENDS = RESEND_WAITS_MS.length + 1;

export interface QueueBackoff {
  /** May this row be sent unattended now? */
  isDue: (id: string) => boolean;
  /** An unattended send of this row failed. */
  recordFailure: (id: string) => void;
  /** The row left the queue. */
  forget: (id: string) => void;
}

export function createQueueBackoff(now: () => number = () => Date.now()): QueueBackoff {
  const rows = new Map<string, { failures: number; dueAt: number }>();
  return {
    isDue: (id) => {
      const row = rows.get(id);
      return row === undefined || now() >= row.dueAt;
    },
    recordFailure: (id) => {
      const failures = (rows.get(id)?.failures ?? 0) + 1;
      const wait = RESEND_WAITS_MS[failures - 1];
      rows.set(id, { failures, dueAt: wait === undefined ? Infinity : now() + wait });
    },
    forget: (id) => {
      rows.delete(id);
    },
  };
}

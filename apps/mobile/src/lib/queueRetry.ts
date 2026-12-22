/**
 * Retry the capture queue while the app stays open.
 *
 * The other triggers — cold start, return to foreground, opening Capture — all
 * need the user to do something, so a capture queued offline sat there after
 * connectivity came back even though the UI says it finishes on its own. This
 * arms ONE timer, and only while the app is in the foreground AND rows are
 * waiting; an empty queue or a backgrounded app has no timer at all. Queue
 * changes re-check that, so nothing polls to find out.
 *
 * It asks the provider rather than the OS: a pass against an unreachable one is
 * a single short probe (enrichmentPreflight.ts) and costs the rows no attempt.
 * How often one row may actually be re-sent is limited apart from this timer,
 * in queueBackoff.ts.
 */

/** Waits between passes; the last one repeats. */
export const QUEUE_RETRY_DELAYS_MS: readonly number[] = [30_000, 60_000, 120_000];

export interface QueueRetryDeps {
  /** One pass. Must be single-flight and not burn attempts on an outage. */
  drain: () => Promise<void>;
  /** Rows still waiting (permanent failures excluded). */
  getDepth: () => Promise<number>;
  /** Called on every queue change; returns the unsubscribe function. */
  subscribe: (onChange: () => void) => () => void;
}

export interface QueueRetry {
  start: () => void;
  stop: () => void;
}

export function createQueueRetry(
  { drain, getDepth, subscribe }: QueueRetryDeps,
  delaysMs: readonly number[] = QUEUE_RETRY_DELAYS_MS,
): QueueRetry {
  /** Bumped on every start/stop, so async work from an old session is ignored. */
  let session = 0;
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let draining = false;
  let misses = 0;

  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  /** Arm the timer if rows are waiting, drop it if none are. */
  const check = async (): Promise<void> => {
    const mine = session;
    // An unreadable queue counts as empty; the next change or foreground asks again.
    const depth = await getDepth().catch(() => 0);
    if (mine !== session || unsubscribe === null || draining) return;
    if (depth === 0) {
      clear();
      misses = 0;
      return;
    }
    timer ??= setTimeout(() => void run(), delaysMs[Math.min(misses, delaysMs.length - 1)]);
  };

  const run = async (): Promise<void> => {
    timer = null;
    draining = true;
    try {
      const before = await getDepth();
      await drain();
      misses = (await getDepth()) < before ? 0 : misses + 1;
    } catch (e: unknown) {
      misses += 1;
      console.warn("[queueRetry] drain failed:", e instanceof Error ? e.message : String(e));
    } finally {
      draining = false;
    }
    if (unsubscribe !== null) await check();
  };

  return {
    start: () => {
      if (unsubscribe !== null) return;
      session += 1;
      misses = 0;
      unsubscribe = subscribe(() => void check());
      void check();
    },
    stop: () => {
      session += 1;
      unsubscribe?.();
      unsubscribe = null;
      clear();
    },
  };
}

interface AppStateLike {
  currentState: string | null | undefined;
  addEventListener: (
    type: "change",
    listener: (state: string) => void,
  ) => { remove: () => void };
}

/** Run `retry` while the app is in the foreground. Returns the cleanup. */
export function runWhileForeground(appState: AppStateLike, retry: QueueRetry): () => void {
  if (appState.currentState === "active") retry.start();
  const subscription = appState.addEventListener("change", (state) => {
    if (state === "active") retry.start();
    else retry.stop();
  });
  return () => {
    subscription.remove();
    retry.stop();
  };
}

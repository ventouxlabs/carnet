import { describe, expect, it } from "vitest";

import { MAX_UNATTENDED_SENDS, RESEND_WAITS_MS, createQueueBackoff } from "./queueBackoff";

describe("createQueueBackoff", () => {
  it("widens the wait after each failure, then stops for good", () => {
    let t = 1_000;
    const backoff = createQueueBackoff(() => t);
    expect(backoff.isDue("a")).toBe(true);
    for (const wait of RESEND_WAITS_MS) {
      backoff.recordFailure("a");
      t += wait - 1;
      expect(backoff.isDue("a")).toBe(false);
      t += 1;
      expect(backoff.isDue("a")).toBe(true);
    }
    backoff.recordFailure("a");
    t += 365 * 24 * 3_600_000;
    expect(backoff.isDue("a")).toBe(false);
    expect(MAX_UNATTENDED_SENDS).toBe(RESEND_WAITS_MS.length + 1);
  });

  it("tracks rows separately, and forgets one that left the queue", () => {
    const backoff = createQueueBackoff(() => 0);
    backoff.recordFailure("a");
    expect(backoff.isDue("b")).toBe(true);
    backoff.forget("a");
    expect(backoff.isDue("a")).toBe(true);
  });
});

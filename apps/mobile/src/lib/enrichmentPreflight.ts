/**
 * Fast "is the enrichment provider reachable at all?" pre-flight.
 *
 * Without it, an enrichment call against a REMOTE provider (OmniRoute, a cloud
 * preset) with no connectivity can sit for the full request timeout
 * (FETCH_TIMEOUT_MS, 20s) before the capture is allowed to fall back to the
 * raw-note/queue path. This module answers the question in at most
 * REACHABILITY_TIMEOUT_MS instead, so the dispatcher can fail the primary
 * attempt immediately and carry on down its existing fallback/queue chain.
 *
 * Deliberately conservative:
 *  - LOCAL providers (loopback/LAN — Relais) are never probed. They fail fast
 *    when absent, and a probe must not race a slow on-device model.
 *  - A positive result is cached briefly so a burst of calls (a queue drain,
 *    a re-enrich after a save) probes once, not once per call.
 *  - A negative result is cached for a SHORTER time: a drain of N queued rows
 *    while offline must pay one probe, not N x REACHABILITY_TIMEOUT_MS. Short,
 *    so connectivity coming back is noticed within seconds.
 *  - A probe that times out counts as unreachable, on purpose: a network that
 *    drops packets (a captive portal, a dead Wi-Fi) never answers, and waiting
 *    out the full request timeout for it is exactly the stall this module
 *    exists to prevent. The cost is a false negative for a host that is up but
 *    slower than the probe to answer HEAD — the capture is then saved raw and
 *    enriched later, never lost.
 *  - Any HTTP response counts as reachable (see hostReachability.ts) — an
 *    auth or routing error still proves the socket path works.
 */

import { isHostReachable } from "./hostReachability";
import { isLocalNetworkUrl } from "./netAllowlist";

/** How long a successful probe is trusted. Short: connectivity can vanish, and
 * the cost of re-probing is one HEAD request. */
export const REACHABLE_CACHE_MS = 10_000;

/** How long a FAILED probe is trusted — shorter than a success, see above. */
export const UNREACHABLE_CACHE_MS = 5_000;

const reachableUntil = new Map<string, number>();
const unreachableUntil = new Map<string, number>();

/** Test seam — forget every cached probe result. */
export function resetPreflightCache(): void {
  reachableUntil.clear();
  unreachableUntil.clear();
}

/**
 * True when `baseUrl` is worth attempting an enrichment call against. Never
 * throws. A blank URL returns true on purpose: it is a configuration problem,
 * and the real call raises the proper not-configured error for it.
 */
export async function isProviderReachable(
  baseUrl: string,
  opts: { allowInsecureTransport?: boolean; now?: () => number } = {},
): Promise<boolean> {
  const now = opts.now ?? Date.now;
  const trimmed = baseUrl.trim();
  if (!trimmed || isLocalNetworkUrl(trimmed)) return true;
  // A cleartext remote URL the transport gate will refuse never gets a
  // request of ours, probe included — the real call raises the proper
  // insecure-transport error for it.
  if (/^http:/i.test(trimmed) && !opts.allowInsecureTransport) return true;
  const until = reachableUntil.get(trimmed);
  if (until !== undefined && now() < until) return true;
  const down = unreachableUntil.get(trimmed);
  if (down !== undefined && now() < down) return false;
  const ok = await isHostReachable(trimmed);
  if (ok) {
    reachableUntil.set(trimmed, now() + REACHABLE_CACHE_MS);
    unreachableUntil.delete(trimmed);
  } else {
    reachableUntil.delete(trimmed);
    unreachableUntil.set(trimmed, now() + UNREACHABLE_CACHE_MS);
  }
  return ok;
}

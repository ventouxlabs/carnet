import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./hostReachability", () => ({ isHostReachable: vi.fn() }));

import { isHostReachable } from "./hostReachability";
import {
  REACHABLE_CACHE_MS,
  UNREACHABLE_CACHE_MS,
  isProviderReachable,
  resetPreflightCache,
} from "./enrichmentPreflight";

const probe = vi.mocked(isHostReachable);
const REMOTE = "https://llm.example.com";

beforeEach(() => {
  probe.mockReset();
  resetPreflightCache();
});

describe("isProviderReachable", () => {
  it("never probes a local provider — Relais fails fast when absent", async () => {
    expect(await isProviderReachable("http://127.0.0.1:8080")).toBe(true);
    expect(await isProviderReachable("http://192.168.1.20:8080")).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });

  it("lets a blank URL through so the real call raises not-configured", async () => {
    expect(await isProviderReachable("   ")).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });

  it("does not probe a cleartext remote URL the transport gate will refuse", async () => {
    expect(await isProviderReachable("http://llm.example.com")).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });

  it("probes a cleartext remote URL once the user has consented to it", async () => {
    probe.mockResolvedValue(false);
    expect(
      await isProviderReachable("http://llm.example.com", { allowInsecureTransport: true }),
    ).toBe(false);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("reports an unreachable remote host as unreachable", async () => {
    probe.mockResolvedValue(false);
    expect(await isProviderReachable(REMOTE)).toBe(false);
  });

  it("caches a positive result briefly, then re-probes", async () => {
    probe.mockResolvedValue(true);
    let t = 1_000;
    const now = () => t;
    expect(await isProviderReachable(REMOTE, { now })).toBe(true);
    t += REACHABLE_CACHE_MS - 1;
    expect(await isProviderReachable(REMOTE, { now })).toBe(true);
    expect(probe).toHaveBeenCalledTimes(1);
    t += 2;
    await isProviderReachable(REMOTE, { now });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("caches a negative result only briefly, so a drain of N rows pays ONE probe", async () => {
    probe.mockResolvedValue(false);
    let t = 0;
    const now = () => t;
    for (let i = 0; i < 6; i++) expect(await isProviderReachable(REMOTE, { now })).toBe(false);
    expect(probe).toHaveBeenCalledTimes(1);
    // …and notices connectivity returning within seconds.
    t += UNREACHABLE_CACHE_MS + 1;
    probe.mockResolvedValue(true);
    expect(await isProviderReachable(REMOTE, { now })).toBe(true);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("a success clears a remembered failure", async () => {
    let t = 0;
    const now = () => t;
    probe.mockResolvedValueOnce(false);
    await isProviderReachable(REMOTE, { now });
    t += UNREACHABLE_CACHE_MS + 1;
    probe.mockResolvedValueOnce(true);
    expect(await isProviderReachable(REMOTE, { now })).toBe(true);
    // The positive entry now wins, with no re-probe.
    expect(await isProviderReachable(REMOTE, { now })).toBe(true);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("forgets a cached positive once the host stops answering", async () => {
    probe.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    let t = 0;
    const now = () => t;
    await isProviderReachable(REMOTE, { now });
    t += REACHABLE_CACHE_MS + 1;
    expect(await isProviderReachable(REMOTE, { now })).toBe(false);
  });
});

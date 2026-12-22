import { describe, expect, it, vi } from "vitest";

import {
  changeCoversVault,
  createVaultReloader,
  publishVaultDataChange,
  subscribeVaultDataChanges,
} from "./vaultDataChanges";
import type { VaultContext } from "./vaultContext";

const A: VaultContext = { profileId: "p", rootUri: "file:///a" };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A load whose results the test releases by hand, in any order. */
function manualLoad() {
  const pending: ((value: string | null) => void)[] = [];
  const load = vi.fn((_context: VaultContext) => new Promise<string | null>((r) => pending.push(r)));
  return { load, pending };
}

describe("the change signal", () => {
  it("reaches every listener, past one that throws, until it unsubscribes", () => {
    const bad = subscribeVaultDataChanges(() => { throw new Error("boom"); });
    const seen = vi.fn();
    const off = subscribeVaultDataChanges(seen);
    const change = { vaults: [A], queue: true };
    expect(() => publishVaultDataChange(change)).not.toThrow();
    expect(seen.mock.calls).toEqual([[change]]);
    off();
    bad();
    publishVaultDataChange(change);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("matches a vault by profile and root", () => {
    const change = { vaults: [A], queue: false };
    expect(changeCoversVault(change, { ...A })).toBe(true);
    expect(changeCoversVault(change, { ...A, rootUri: "file:///b" })).toBe(false);
    expect(changeCoversVault(change, { ...A, profileId: "q" })).toBe(false);
  });
});

describe("createVaultReloader", () => {
  it("drops a result whose vault is no longer on screen", async () => {
    let context: VaultContext | null = A;
    const { load, pending } = manualLoad();
    const apply = vi.fn();
    const done = createVaultReloader(() => context, load, apply).reload();
    context = { ...A, rootUri: "file:///b" };
    pending[0]("old vault");
    await done;
    expect(apply).not.toHaveBeenCalled();
  });

  it("applies only the newest read when they finish out of order", async () => {
    const { load, pending } = manualLoad();
    const apply = vi.fn();
    const reloader = createVaultReloader(() => A, load, apply);
    const both = [reloader.reload(), reloader.reload()];
    pending[1]("new");
    pending[0]("old");
    await Promise.all(both);
    expect(apply.mock.calls).toEqual([["new"]]);
  });

  it("keeps the screen as it is when there is nothing to read", async () => {
    const apply = vi.fn();
    await createVaultReloader(() => A, async () => null, apply).reload();
    await createVaultReloader(() => A, async () => { throw new Error("io"); }, apply).reload();
    await createVaultReloader(() => null, async () => "x", apply).reload();
    expect(apply).not.toHaveBeenCalled();
  });

  it("holds a reload until the last open write ends, then reads once", async () => {
    const load = vi.fn(async () => "fresh");
    const apply = vi.fn();
    const reloader = createVaultReloader(() => A, load, apply);
    const endFirst = reloader.beginWrite();
    const endSecond = reloader.beginWrite();
    await reloader.reload();
    endFirst();
    endFirst(); // releasing twice must not release the other write
    await flush();
    expect(load).not.toHaveBeenCalled();
    endSecond();
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls).toEqual([["fresh"]]);
  });

  it("discards a read already under way when a write starts, and reads again after it", async () => {
    const { load, pending } = manualLoad();
    const apply = vi.fn();
    const reloader = createVaultReloader(() => A, load, apply);
    const early = reloader.reload();
    const end = reloader.beginWrite();
    pending[0]("before the write");
    await early;
    expect(apply).not.toHaveBeenCalled();
    end();
    pending[1]("after the write");
    await flush();
    expect(apply.mock.calls).toEqual([["after the write"]]);
  });

  it("reads nothing after a write when no change arrived", async () => {
    const load = vi.fn(async () => "x");
    createVaultReloader(() => A, load, vi.fn()).beginWrite()();
    await flush();
    expect(load).not.toHaveBeenCalled();
  });
});

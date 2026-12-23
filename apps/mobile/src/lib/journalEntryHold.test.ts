// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { holdJournalEntries, useJournalEntryHold, watchJournalHold } from "./journalEntryHold";

describe("journalEntryHold", () => {
  it("refuses a drain until every holder has let go; a double release counts once", () => {
    const first = holdJournalEntries();
    const second = holdJournalEntries();
    first();
    first();
    expect(watchJournalHold()).toBeNull();
    second();
    expect(watchJournalHold()?.()).toBe(true);
  });

  it("a hold taken and released meanwhile still withdraws the drain's reply", () => {
    const mayApply = watchJournalHold();
    holdJournalEntries()();
    expect(mayApply?.()).toBe(false);
    expect(watchJournalHold()?.()).toBe(true);
  });

  it("the hook holds only while active, and lets go on unmount", () => {
    const { rerender, unmount } = renderHook(({ on }) => useJournalEntryHold(on), {
      initialProps: { on: false },
    });
    expect(watchJournalHold()).not.toBeNull();
    rerender({ on: true });
    expect(watchJournalHold()).toBeNull();
    unmount();
    expect(watchJournalHold()).not.toBeNull();
  });
});

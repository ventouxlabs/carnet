import { describe, expect, it } from "vitest";
import { saveDisabledHint, shouldGuardLeave } from "./captureLeaveGuard";

const base = { phase: "input" as const, text: "", transcript: "", ocrText: "", pendingCount: 0 };

describe("shouldGuardLeave", () => {
  it("does not guard an empty capture", () => {
    expect(shouldGuardLeave(base)).toBe(false);
    expect(shouldGuardLeave({ ...base, text: "   " })).toBe(false);
  });
  it("guards typed text, transcript, OCR, or staged attachments", () => {
    expect(shouldGuardLeave({ ...base, text: "x" })).toBe(true);
    expect(shouldGuardLeave({ ...base, transcript: "x" })).toBe(true);
    expect(shouldGuardLeave({ ...base, ocrText: "x" })).toBe(true);
    expect(shouldGuardLeave({ ...base, pendingCount: 1 })).toBe(true);
  });
  it("does not guard once past the input phase", () => {
    expect(shouldGuardLeave({ ...base, text: "x", phase: "submitting" })).toBe(false);
  });
});

describe("saveDisabledHint", () => {
  it("is mode-specific", () => {
    expect(saveDisabledHint("idea")).toMatch(/Type or dictate/);
    expect(saveDisabledHint("journal")).toMatch(/Write or dictate/);
    expect(saveDisabledHint("person")).toMatch(/Scan a card/);
  });
});

describe("saveDisabledHint with AI off", () => {
  it("does not mention card scanning", () => {
    expect(saveDisabledHint("person", false)).not.toMatch(/scan/i);
  });
});

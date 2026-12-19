import { describe, expect, it } from "vitest";
import { dictationHint } from "./dictationHint";

describe("dictationHint", () => {
  it("follows the recording state", () => {
    expect(dictationHint({ isListening: false, detecting: false }, "Tap to dictate")).toBe("Tap to dictate");
    expect(dictationHint({ isListening: true, detecting: false }, "Tap to dictate")).toBe("Listening… tap to stop");
    expect(dictationHint({ isListening: false, detecting: true }, "Tap to dictate")).toMatch(/ready/);
  });
});

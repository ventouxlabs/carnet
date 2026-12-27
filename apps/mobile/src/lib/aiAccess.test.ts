import { describe, expect, it } from "vitest";
import { hasUsableProvider, isAiOn } from "./aiAccess";
import { buildDefaultProviders } from "./llmProviders";

const withPatch = (id: string, patch: Record<string, string>) =>
  buildDefaultProviders().map((p) => (p.id === id ? { ...p, ...patch } : p));

describe("isAiOn", () => {
  it("is off only when explicitly false", () => {
    expect(isAiOn({ aiEnabled: false })).toBe(false);
    expect(isAiOn({ aiEnabled: true })).toBe(true);
    expect(isAiOn({})).toBe(true);
  });
});

describe("hasUsableProvider", () => {
  it("is false for the untouched presets", () => {
    expect(hasUsableProvider(buildDefaultProviders())).toBe(false);
  });

  it.each([
    ["omniroute", { baseUrl: "https://omni.example" }],
    ["relais", { model: "gemma" }],
    ["openai", { model: "gpt-4o-mini" }],
    ["openai", { visionModel: "gpt-4o" }],
  ])("is true once %s is set up", (id, patch) => {
    expect(hasUsableProvider(withPatch(id, patch))).toBe(true);
  });
});

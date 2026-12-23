// A vault's custom Dataview inline prefixes (Settings.dataviewInlinePrefixes)
// reach the reply sanitizer through ProviderConfig.inlineQueryPrefixes.
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

import { askRetrospective, enhanceProse, enrichIdea, type ProviderConfig } from "./llmClient";
import { parsePrefixesText } from "./settingsForm";

const CONFIG: ProviderConfig = {
  baseUrl: "https://llm.example.com",
  apiKey: "k",
  model: "m",
  visionModel: "",
  label: "Test",
};

function reply(content: string): Response {
  return new Response(
    JSON.stringify({ model: "m", choices: [{ message: { role: "assistant", content } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

const IDEA = "---\ntype: idea\n---\n# T\n\nSee `dv: x` here.\n";

beforeEach(() => fetchMock.mockReset());

describe("custom Dataview prefixes through the LLM reply gate", () => {
  it("neutralizes a configured prefix in an idea reply", async () => {
    fetchMock.mockResolvedValueOnce(reply(IDEA));
    const out = await enrichIdea("x", { ...CONFIG, inlineQueryPrefixes: ["dv:"] });
    expect(out.markdown).toContain("`inert: dv: x`");
  });

  it("leaves it untouched with default settings (byte-identical to before)", async () => {
    fetchMock.mockResolvedValueOnce(reply(IDEA));
    const out = await enrichIdea("x", CONFIG);
    expect(out.markdown).toContain("`dv: x`");
    expect(out.markdown).not.toContain("inert");
  });

  it("applies to body-only replies (Enhance) too", async () => {
    fetchMock.mockResolvedValueOnce(reply("Prose with `dv: y` inside."));
    const out = await enhanceProse("body", { ...CONFIG, inlineQueryPrefixes: ["dv:"] });
    expect(out.markdown).toContain("`inert: dv: y`");
  });

  // AskScreen re-sanitizes without options; the reply is already inert here.
  it("applies to Ask answers before they reach the screen", async () => {
    fetchMock.mockResolvedValueOnce(reply("Answer with `dv: z` inside."));
    const out = await askRetrospective("q", [], { ...CONFIG, inlineQueryPrefixes: ["dv:"] });
    expect(out.markdown).toContain("`inert: dv: z`");
  });

  it("always neutralizes the built-in prefixes", async () => {
    fetchMock.mockResolvedValueOnce(reply("Prose with `= 1+1` inside."));
    const out = await enhanceProse("body", { ...CONFIG, inlineQueryPrefixes: ["dv:"] });
    expect(out.markdown).toContain("`inert: = 1+1`");
  });
});

describe("parsePrefixesText", () => {
  it("splits, trims, de-duplicates and drops invalid entries", () => {
    expect(parsePrefixesText(" dv: , ,dv:, bad prefix, toolongprefix!, x`y ,~")).toEqual([
      "dv:",
      "~",
    ]);
  });
  it("is empty for blank text", () => {
    expect(parsePrefixesText("")).toEqual([]);
  });
});

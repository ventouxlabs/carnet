import { describe, expect, it } from "vitest";
import { apiUrl, deterministicParams, modelsRequest } from "./apiEndpoint";

describe("apiUrl", () => {
  it.each([
    ["https://api.openai.com", "https://api.openai.com/v1/chat/completions"],
    ["https://api.groq.com/openai/", "https://api.groq.com/openai/v1/chat/completions"],
    ["https://openrouter.ai/api", "https://openrouter.ai/api/v1/chat/completions"],
    ["https://api.anthropic.com", "https://api.anthropic.com/v1/chat/completions"],
    [
      "https://generativelanguage.googleapis.com/v1beta/openai",
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    ],
    ["https://api.example.com/v1", "https://api.example.com/v1/chat/completions"],
  ])("%s", (base, expected) => {
    expect(apiUrl(base, "chat/completions")).toBe(expected);
  });
});

describe("modelsRequest", () => {
  it("uses x-api-key for Anthropic", () => {
    expect(modelsRequest("https://api.anthropic.com", " k ")).toEqual({
      url: "https://api.anthropic.com/v1/models?limit=1000",
      headers: { "anthropic-version": "2023-06-01", "x-api-key": "k" },
    });
  });

  it("uses a Bearer token elsewhere and none for a blank key", () => {
    expect(modelsRequest("https://api.openai.com", "k").headers).toEqual({
      Authorization: "Bearer k",
    });
    expect(modelsRequest("https://api.openai.com", "  ").headers).toEqual({});
  });
});

describe("deterministicParams", () => {
  it("omits temperature only for Anthropic", () => {
    expect(deterministicParams("https://api.anthropic.com/v1/chat/completions")).toEqual({});
    expect(deterministicParams("https://api.anthropic.com.evil.test")).toEqual({ temperature: 0 });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// End to end for "network up, provider silently unreachable": a host that
// never answers (packet-dropping Wi-Fi, a captive portal). Unlike
// dispatcherOffline.test.ts this mocks NEITHER enrichmentPreflight NOR
// hostReachability, so dispatcher -> isProviderReachable -> isHostReachable
// all run for real against a fetch that hangs until aborted.

const { BASE_SETTINGS } = vi.hoisted(() => ({
  BASE_SETTINGS: {
    llmProviders: [
      {
        id: "omniroute",
        label: "OmniRoute",
        baseUrl: "https://llm.example.com",
        model: "gpt-4o-mini",
        visionModel: "vision-model-xyz",
        preset: "omniroute",
      },
      {
        id: "relais",
        label: "Relais (local)",
        baseUrl: "http://127.0.0.1:8080",
        model: "",
        visionModel: "",
        preset: "relais",
      },
    ],
    activeProviderId: "omniroute",
    nextCustomSeq: 1,
    fallbackProviderId: null as string | null,
    visionProviderId: null,
    enhanceProviderId: null,
    enhanceModel: "",
    omniRouteApiKey: "test-key",
    localLlmApiKey: "",
    useExistingTagsForAutoTag: false,
    persistentNotificationEnabled: false,
    autoTranscribeOnSave: false,
    richEditorEnabled: false,
    previewBeforeSave: false,
    captureFolderPath: "",
    promptOverrides: {},
    karakeepUrl: "",
    karakeepApiKey: "",
  },
}));

vi.mock("./settings", () => ({
  getSettings: vi.fn().mockResolvedValue(BASE_SETTINGS),
  getPromptOverrides: vi.fn().mockResolvedValue({}),
  DEFAULT_OMNIROUTE_MODEL: "openrouter/openai/gpt-4o-mini",
}));
vi.mock("./providerKeys", () => ({
  getKey: vi.fn(async () => ""),
  setKey: vi.fn(),
  deleteKey: vi.fn(),
}));
vi.mock("./writer", () => ({
  readNote: vi.fn(),
  readPairedBinaryFromNote: vi.fn(),
  updateNote: vi.fn(),
  upsertSection: vi.fn(),
}));
vi.mock("./audioTranscribeOnDevice", () => ({ transcribeOnDevice: vi.fn() }));
vi.mock("./audioTranscribeOnDevice", () => ({ transcribeOnDevice: vi.fn() }));

const fetchMock = vi.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

import { enrichIdea, isPermanentError, isNotConfiguredError } from "./dispatcher";
import { getSettings } from "./settings";
import { resetPreflightCache, UNREACHABLE_CACHE_MS } from "./enrichmentPreflight";
import { REACHABILITY_TIMEOUT_MS } from "./hostReachability";

const PLAIN_MARKDOWN = "# Idea\n\nSome idea body, no frontmatter at all.\n";

/** A fetch that never resolves and rejects only when its signal aborts. */
function blackholeFetch(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      reject(new DOMException("The operation was aborted.", "AbortError"));
    });
  });
}

function ok(markdown: string): Response {
  return new Response(
    JSON.stringify({ model: "m", choices: [{ message: { role: "assistant", content: markdown } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  fetchMock.mockImplementation(blackholeFetch);
  resetPreflightCache();
  vi.mocked(getSettings).mockResolvedValue(BASE_SETTINGS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("dispatcher against a silently unreachable provider", () => {
  it("stays pending until the probe timeout, then rejects as a transient status-0 error", async () => {
    let settled = false;
    const p = enrichIdea("blackholed capture").catch((e: unknown) => {
      settled = true;
      return e;
    });

    await vi.advanceTimersByTimeAsync(REACHABILITY_TIMEOUT_MS - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const err = await p;

    expect(settled).toBe(true);
    expect(err).toBeInstanceOf(Error);
    expect((err as { status?: number }).status).toBe(0);
    expect(isPermanentError(err)).toBe(false);
    expect(isNotConfiguredError(err)).toBe(false);
  });

  it("only issues the HEAD probe, never the chat completion", async () => {
    const p = enrichIdea("blackholed capture").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(REACHABILITY_TIMEOUT_MS);
    await p;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://llm.example.com");
    expect(init.method).toBe("HEAD");
    expect(url).not.toContain("/v1/chat/completions");
  });

  it("rejects a second call inside UNREACHABLE_CACHE_MS without a new fetch", async () => {
    const first = enrichIdea("first").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(REACHABILITY_TIMEOUT_MS);
    await first;
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Still inside the negative-cache window.
    await vi.advanceTimersByTimeAsync(UNREACHABLE_CACHE_MS - 1000);
    const err = await enrichIdea("second").catch((e: unknown) => e);

    expect((err as { status?: number }).status).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls through to the local fallback once the probe fails", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      ...BASE_SETTINGS,
      fallbackProviderId: "relais",
      llmProviders: BASE_SETTINGS.llmProviders.map((p) =>
        p.id === "relais" ? { ...p, model: "local-fallback-model" } : p,
      ),
    });
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      url === "http://127.0.0.1:8080/v1/chat/completions"
        ? Promise.resolve(ok(PLAIN_MARKDOWN))
        : blackholeFetch(url, init),
    );

    const p = enrichIdea("blackholed, local fallback");
    await vi.advanceTimersByTimeAsync(REACHABILITY_TIMEOUT_MS);
    const result = await p;

    const urls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(urls).toEqual(["https://llm.example.com", "http://127.0.0.1:8080/v1/chat/completions"]);
    expect(result.markdown).toContain("fallback: relais");
  });
});

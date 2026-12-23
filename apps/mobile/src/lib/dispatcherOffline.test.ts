import { beforeEach, describe, expect, it, vi } from "vitest";

// The dispatcher's use of the reachability pre-flight: with no route to the
// primary provider, the attempt fails in seconds (not after the request
// timeout) and goes down the SAME fallback/queue path a network error takes.
// The probe itself is covered by enrichmentPreflight.test.ts.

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
    richEditorOptIn: false,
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
vi.mock("./enrichmentPreflight", () => ({
  isProviderReachable: vi.fn(),
  resetPreflightCache: vi.fn(),
}));

const fetchMock = vi.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

import { enrichIdea, isPermanentError, isNotConfiguredError } from "./dispatcher";
import { getSettings } from "./settings";
import { isProviderReachable } from "./enrichmentPreflight";

const PLAIN_MARKDOWN = "# Idea\n\nSome idea body, no frontmatter at all.\n";

function ok(markdown: string): Response {
  return new Response(
    JSON.stringify({ model: "m", choices: [{ message: { role: "assistant", content: markdown } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(isProviderReachable).mockReset();
  vi.mocked(getSettings).mockResolvedValue(BASE_SETTINGS);
});

describe("dispatcher offline pre-flight", () => {
  it("fails fast as a transient (status 0) error without sending the request", async () => {
    vi.mocked(isProviderReachable).mockResolvedValue(false);

    const err = await enrichIdea("offline capture").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(Error);
    expect((err as { status?: number }).status).toBe(0);
    // Transient: neither permanent nor not-configured, so callers queue it.
    expect(isPermanentError(err)).toBe(false);
    expect(isNotConfiguredError(err)).toBe(false);
    // Tells the queue's unattended retry that nothing was sent.
    expect((err as { unreachable?: boolean }).unreachable).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls through to the fallback provider when the primary is unreachable", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      ...BASE_SETTINGS,
      fallbackProviderId: "relais",
      // A blank Relais model fails its OWN not-configured check, which would
      // confound this test.
      llmProviders: BASE_SETTINGS.llmProviders.map((p) =>
        p.id === "relais" ? { ...p, model: "local-fallback-model" } : p,
      ),
    });
    vi.mocked(isProviderReachable).mockResolvedValue(false);
    fetchMock.mockResolvedValueOnce(ok(PLAIN_MARKDOWN));

    const result = await enrichIdea("offline, local fallback");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8080/v1/chat/completions");
    expect(result.markdown).toContain("fallback: relais");
  });

  it("does not call a request that was sent and then failed unreachable", async () => {
    vi.mocked(isProviderReachable).mockResolvedValue(true);
    fetchMock.mockRejectedValueOnce(new TypeError("Network request failed"));

    const err = await enrichIdea("dropped mid-request").catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 0, unreachable: false });
  });

  it("goes straight through when the primary is reachable", async () => {
    vi.mocked(isProviderReachable).mockResolvedValue(true);
    fetchMock.mockResolvedValueOnce(ok(PLAIN_MARKDOWN));

    await enrichIdea("online");

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://llm.example.com/v1/chat/completions");
  });

  it("probes the active provider's base URL", async () => {
    vi.mocked(isProviderReachable).mockResolvedValue(true);
    fetchMock.mockResolvedValueOnce(ok(PLAIN_MARKDOWN));

    await enrichIdea("online");

    expect(vi.mocked(isProviderReachable).mock.calls[0][0]).toBe("https://llm.example.com");
  });
});

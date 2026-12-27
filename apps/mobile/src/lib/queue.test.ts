import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── In-memory AsyncStorage mock ───────────────────────────────────────────────
// Same pattern as storage.test.ts — the queue is now a JSON array under one key
// instead of a SQLite table. We can't pull in the real native binding under Node.

interface Row {
  id: string;
  mode: string;
  payload_json: string;
  created_at: number;
  attempts: number;
  last_error: string | null;
}

const QUEUE_KEY = "carnet:queue:v1";
const _store = new Map<string, string>();

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (k: string) => _store.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      _store.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      _store.delete(k);
    }),
  },
}));

vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" },
}));

// ── Crypto backing for the at-rest queue encryption ──────────────────────────
// queueCrypto pulls expo-crypto → expo-modules-core, which needs the native
// __DEV__ global. Stub the two native modules rather than the crypto module
// itself, so these tests exercise the REAL encrypt/decrypt path and can assert
// that what lands in AsyncStorage is genuinely ciphertext.
vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: async (n: number) => {
    const out = new Uint8Array(n);
    (globalThis.crypto as Crypto).getRandomValues(out);
    return out;
  },
}));

const _secureStore = new Map<string, string>();
/** Reads that fail before the keystore works again. */
let _keyReadFailures = 0;
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => {
    if (_keyReadFailures > 0) {
      _keyReadFailures -= 1;
      throw new Error("keystore unavailable");
    }
    return _secureStore.get(k) ?? null;
  },
  setItemAsync: async (k: string, v: string) => {
    _secureStore.set(k, v);
  },
  deleteItemAsync: async (k: string) => {
    _secureStore.delete(k);
  },
}));

vi.mock("./settings", () => ({
  getSettings: vi.fn().mockResolvedValue({
    llmProviders: [
      {
        id: "omniroute",
        label: "OmniRoute",
        baseUrl: "",
        model: "",
        visionModel: "",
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
    omniRouteApiKey: "",
    localLlmApiKey: "",
    captureFolderPath: "",
    persistentNotificationEnabled: false,
    autoTranscribeOnSave: false,
    richEditorOptIn: false,
    previewBeforeSave: false,
    promptOverrides: {},
    karakeepUrl: "",
    karakeepApiKey: "",
  }),
  getPromptOverrides: vi.fn().mockResolvedValue({}),
  DEFAULT_OMNIROUTE_MODEL: "openrouter/openai/gpt-4o-mini",
}));

const { resolveContextRoot } = vi.hoisted(() => ({
  resolveContextRoot: vi.fn(() => ({ uri: "file:///carnet", fs: {} })),
}));
vi.mock("./vaultRoot", () => ({ resolveContextRoot }));

// providerKeys.ts (dispatcher's per-provider SecureStore lookup) is not
// mocked directly — it reads through the real expo-secure-store mock above,
// which is fine since no test here asserts on a specific key value.

// ── Mock llmClient (dispatcher's single merged client) ───────────────────────

vi.mock("./llmClient", () => ({
  enrichIdea: vi.fn().mockResolvedValue({
    markdown: "---\nstatus: seedling\n---\n# Test Idea\n\nbody\n",
    model: "test",
  }),
  enrichNote: vi.fn().mockResolvedValue({
    markdown: "---\ncreated: 2026-09-27\ntags: [note]\n---\n# Test Note\n\n- [ ] call the dentist\n",
    model: "test",
  }),
  enrichJournal: vi.fn().mockResolvedValue({
    markdown: "---\ndate: 2026-05-16\n---\n# Journal\n\n## Notes\n- thing\n",
    model: "test",
  }),
  enrichPerson: vi.fn().mockResolvedValue({
    markdown: "---\nname: Jane Doe\n---\n# Jane Doe\n",
    model: "test",
  }),
  enrichSharedImage: vi.fn(),
  enrichSharedLink: vi.fn(),
  promoteIdea: vi.fn(),
  ocrCardViaVision: vi.fn(),
  listModels: vi.fn(),
  healthCheck: vi.fn(),
  DEFAULT_LOCAL_LLM_URL: "http://127.0.0.1:8080",
  LlmClientError: class LlmClientError extends Error {},
  // Tests inject network errors via mockRejectedValue. None of them throw
  // LlmClientError, so isPermanentError returns false → drain treats as
  // transient and increments attempts (the existing test expectation).
  isPermanentError: vi.fn().mockReturnValue(false),
  // Default false; the not-configured drain test flips it on for one pass.
  isNotConfiguredError: vi.fn().mockReturnValue(false),
  // Same deal for the insecure-transport drain test.
  isInsecureTransportError: vi.fn().mockReturnValue(false),
}));

// The pre-flight itself is real; only its probe is not. Unused unless a test
// configures a remote provider (the default URL above is blank).
vi.mock("./hostReachability", () => ({ isHostReachable: vi.fn(async () => true) }));

// ── Mock writer ───────────────────────────────────────────────────────────────

// The raw-first journal drain is covered end to end (real writer, in-memory fs)
// by journalRawEntry.test.ts; here only the queue's routing and bookkeeping of
// such a row matter.
vi.mock("./journalRawEntry", () => ({
  enrichPendingJournalEntry: vi.fn(async () => ({ kind: "updated", filepath: "f", markdown: "m" })),
}));

vi.mock("./writer", () => ({
  writeIdea: vi.fn().mockResolvedValue({ filepath: "file:///carnet/Ideas/test-idea.md" }),
  writeNote: vi.fn().mockResolvedValue({ filepath: "file:///carnet/Notes/test-note.md" }),
  // The save-first (filepath) drain path updates in place; it had no double.
  updateNoteIfUnchanged: vi.fn().mockResolvedValue({ ok: true }),
  appendJournal: vi.fn().mockResolvedValue({ filepath: "file:///carnet/Journal/2026-05-16.md" }),
  writePerson: vi.fn().mockResolvedValue({ filepath: "file:///carnet/People/Jane-Doe.md" }),
  slugify: vi.fn((s: string) => s.toLowerCase().replace(/\s+/g, "-")),
  rewriteFrontmatterField: vi.fn(),
  readNote: vi.fn(),
  updateNote: vi.fn(),
  // Lightweight stand-in for the real injectAttachments (unit-tested in
  // writer.test.ts). Enough to assert processRow wires attachments → body →
  // writeIdea/appendJournal: images become embeds, files become links.
  injectAttachments: vi.fn(
    (md: string, atts: { kind: string; rel: string; filename: string }[]) =>
      atts.reduce(
        (acc, a) =>
          a.kind === "image"
            ? `${acc}\n![](${a.rel})\n`
            : `${acc}\n[${a.filename}](${a.rel})\n`,
        md,
      ),
  ),
  // Same idea for places: a stand-in that emits the real section shape, enough
  // to assert the drain wires payload.places → body → appendJournal.
  injectPlaces: vi.fn(
    (md: string, places: { name: string; coords: { lat: number; lon: number } }[]) =>
      places.length === 0
        ? md
        : `${md}\n\n## Places\n\n${places
            .map((p) => `[${p.name}](geo:${p.coords.lat},${p.coords.lon})`)
            .join("\n\n")}\n`,
  ),
}));

// ── Mock @carnet/shared ───────────────────────────────────────────────────────

vi.mock("@carnet/shared", () => ({
  deriveTitle: vi.fn((md: string) => {
    for (const line of md.split("\n")) {
      if (line.startsWith("# ")) return line.slice(2).trim();
    }
    return "Untitled";
  }),
}));

// Import after all mocks are set up
import {
  enqueue,
  getQueueCounts,
  getQueueDepth,
  dismissFailedRows,
  drainQueue,
  listQueueRows,
  MAX_AUTO_RETRY_ATTEMPTS,
} from "./queue";
import { getSettings } from "./settings";
import { HttpError } from "./httpClient";
import { isHostReachable } from "./hostReachability";
import { MAX_UNATTENDED_SENDS } from "./queueBackoff";
import { subscribeVaultDataChanges } from "./vaultDataChanges";

/** Current persisted queue rows (parsed from the AsyncStorage mock). */
function rows(): Row[] {
  const raw = _store.get(QUEUE_KEY);
  return raw ? (JSON.parse(raw) as Row[]) : [];
}

/** Directly seed the queue store, bypassing enqueue (for ordering tests). */
function seed(seedRows: Row[]): void {
  _store.set(QUEUE_KEY, JSON.stringify(seedRows));
}

describe("getQueueCounts", () => {
  it("splits pending vs permanently-failed rows", async () => {
    seed([
      { id: "a", mode: "idea", payload_json: "{}", created_at: 1, attempts: 0, last_error: null },
      { id: "b", mode: "idea", payload_json: "{}", created_at: 2, attempts: 3, last_error: "5xx" },
      { id: "c", mode: "idea", payload_json: "{}", created_at: 3, attempts: 10, last_error: "401" },
    ]);
    expect(await getQueueCounts()).toEqual({ pending: 2, failed: 1, unsaved: 3 });
  });

  it("returns zeros on an empty queue", async () => {
    _store.delete(QUEUE_KEY);
    expect(await getQueueCounts()).toEqual({ pending: 0, failed: 0, unsaved: 0 });
  });
});

describe("listQueueRows", () => {
  it("returns a snapshot whose mutation doesn't touch the stored queue", async () => {
    seed([
      { id: "a", mode: "idea", payload_json: "{}", created_at: 1, attempts: 2, last_error: "5xx" },
    ]);
    const snapshot = await listQueueRows();
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0].attempts).toBe(2);
    snapshot[0].attempts = 99;
    expect((await listQueueRows())[0].attempts).toBe(2);
  });
});

beforeEach(() => {
  _store.clear();
  vi.clearAllMocks();
  resolveContextRoot.mockReturnValue({ uri: "file:///carnet", fs: {} });
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("enqueue", () => {
  it("adds a row to the queue", async () => {
    await enqueue({ mode: "idea", text: "my idea" });
    expect(rows().length).toBe(1);
    const row = rows()[0];
    expect(row.mode).toBe("idea");
    // payload_json is sealed at rest — read it back through listQueueRows,
    // which decrypts. See the "at-rest encryption" block below.
    const [decrypted] = await listQueueRows();
    expect(JSON.parse(decrypted.payload_json)).toMatchObject({
      mode: "idea",
      text: "my idea",
    });
  });

  it("increments queue depth", async () => {
    await enqueue({ mode: "idea", text: "idea 1" });
    await enqueue({ mode: "idea", text: "idea 2" });
    await enqueue({ mode: "idea", text: "idea 3" });
    const depth = await getQueueDepth();
    expect(depth).toBe(3);
  });

  it("persists the operation's immutable vault context", async () => {
    await enqueue({
      mode: "idea",
      text: "work capture",
      vaultContext: { profileId: "work", rootUri: "file:///work" },
    });
    const [decrypted] = await listQueueRows();
    expect(JSON.parse(decrypted.payload_json)).toMatchObject({
      vaultContext: { profileId: "work", rootUri: "file:///work" },
    });
  });
});

describe("drainQueue", () => {
  it("removes rows on successful processing", async () => {
    const { enrichIdea } = await import("./llmClient");
    const { writeIdea } = await import("./writer");
    vi.mocked(enrichIdea).mockResolvedValue({ markdown: "---\nstatus: seedling\n---\n# Test Idea\n\nbody\n", model: "t" });
    vi.mocked(writeIdea).mockResolvedValue({ filepath: "file:///carnet/Ideas/test-idea.md" });

    await enqueue({ mode: "idea", text: "drain me" });
    expect(rows().length).toBe(1);

    await drainQueue();
    expect(rows().length).toBe(0);
  });

  it("drains through the stored vault root, not the currently active one", async () => {
    const { writeIdea } = await import("./writer");
    const workRoot = { uri: "file:///work", fs: {} };
    resolveContextRoot.mockReturnValue(workRoot);
    await enqueue({
      mode: "idea",
      text: "keep me in work",
      vaultContext: { profileId: "work", rootUri: "file:///work" },
    });

    await drainQueue();

    expect(resolveContextRoot).toHaveBeenCalledWith({
      profileId: "work",
      rootUri: "file:///work",
    });
    expect(writeIdea).toHaveBeenCalledWith(
      "test-idea",
      expect.any(String),
      workRoot,
    );
  });

  it("migrates a legacy contextless row to the default profile, not a later active profile", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      ...(await getSettings()),
      vaultProfiles: [
        { id: "default", name: "Default vault", rootUri: "file:///personal", createdAt: 0 },
        { id: "work", name: "Work", rootUri: "file:///work", createdAt: 1 },
      ],
      activeVaultProfileId: "work",
      captureFolderPath: "file:///work",
    });
    seed([
      {
        id: "legacy", mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "old" }),
        created_at: 1, attempts: 0, last_error: null,
      },
    ]);

    await drainQueue();

    expect(resolveContextRoot).toHaveBeenCalledWith({
      profileId: "default",
      rootUri: "file:///personal",
    });
  });

  it("removes a corrupt payload_json row during drain", async () => {
    seed([
      { id: "x", mode: "idea", payload_json: "{not valid json", created_at: 1, attempts: 0, last_error: null },
    ]);
    await drainQueue();
    expect(rows().length).toBe(0);
  });

  it("increments attempts on failure and leaves row in queue", async () => {
    const { enrichIdea } = await import("./llmClient");
    vi.mocked(enrichIdea).mockRejectedValue(new Error("network error"));

    await enqueue({ mode: "idea", text: "fail me" });
    await drainQueue();

    expect(rows().length).toBe(1);
    const row = rows()[0];
    expect(row.attempts).toBe(1);
    expect(row.last_error).toBe("network error");
  });

  describe("background retry pass", () => {
    // Row ids are unique in the app and the backoff is keyed on them, so each
    // test gets its own.
    let run = 0;
    const id = (name: string) => `${name}${run}`;
    const two = () => {
      run += 1;
      seed([
        { id: id("a"), mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "one" }), created_at: 100, attempts: 0, last_error: null },
        { id: id("b"), mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "two" }), created_at: 200, attempts: 0, last_error: null },
      ]);
    };
    const sent = async () => {
      const { enrichIdea } = await import("./llmClient");
      return vi.mocked(enrichIdea).mock.calls.map(([text]) => text);
    };
    /** Background passes at the retry timer's steady 120 s for `hours`. */
    const stayOpen = async (hours: number) => {
      for (let i = 0; i < hours * 30; i += 1) {
        vi.setSystemTime(Date.now() + 120_000);
        await drainQueue({ background: true });
      }
    };
    const TIMEOUT = () => new HttpError("timed out after 20s", 0);
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
    afterEach(() => { vi.useRealTimers(); });

    it("a long offline spell sends nothing and costs nothing, then the captures finish", async () => {
      // The real dispatcher and pre-flight, over a remote provider and no route.
      const { enrichIdea } = await import("./llmClient");
      vi.mocked(enrichIdea).mockReset().mockResolvedValue({ markdown: "# T\n", model: "t" });
      const settings = await getSettings();
      vi.mocked(getSettings).mockResolvedValue({
        ...settings,
        llmProviders: settings.llmProviders.map((p) =>
          p.id === "omniroute" ? { ...p, baseUrl: "https://llm.example.com" } : p),
      });
      vi.mocked(isHostReachable).mockReset().mockResolvedValue(false);
      two();
      await stayOpen(12);
      expect(await sent()).toEqual([]);
      expect(isHostReachable).toHaveBeenCalledTimes(360); // one probe a pass, not one a row
      expect(rows().map((r) => r.attempts)).toEqual([0, 0]);

      vi.mocked(isHostReachable).mockResolvedValue(true);
      await stayOpen(1 / 30);
      expect(await sent()).toEqual(["one", "two"]);
      expect(rows()).toEqual([]);
      vi.mocked(getSettings).mockResolvedValue(settings);
    });

    it.each([
      ["timing out", TIMEOUT],
      ["answering 502", () => new HttpError("bad gateway", 502)],
    ])("a first row that keeps %s does not block the row behind it", async (_name, error) => {
      const { enrichIdea } = await import("./llmClient");
      vi.mocked(enrichIdea).mockReset().mockImplementation(async (text) => {
        if (text === "one") throw error();
        return { markdown: "# Two\n", model: "t" };
      });
      two();
      await drainQueue({ background: true });
      expect(await sent()).toEqual(["one", "two"]);
      expect(rows().map((r) => [r.id, r.attempts])).toEqual([[id("a"), 0]]);
    });

    it("re-sends a row that always times out a limited number of times, without failing it", async () => {
      const { enrichIdea } = await import("./llmClient");
      vi.mocked(enrichIdea).mockReset().mockRejectedValue(TIMEOUT());
      two();
      await stayOpen(24);
      const calls = await sent();
      expect(calls.filter((t) => t === "one")).toHaveLength(MAX_UNATTENDED_SENDS);
      expect(calls.filter((t) => t === "two")).toHaveLength(MAX_UNATTENDED_SENDS);
      expect(rows().map((r) => r.attempts)).toEqual([0, 0]);

      // Still waiting, not failed: opening the app or Capture tries it again.
      vi.mocked(enrichIdea).mockResolvedValue({ markdown: "# T\n", model: "t" });
      await drainQueue();
      expect(rows()).toEqual([]);
    });

    it.each([
      ["an empty or malformed 200 reply", () => new HttpError("returned an empty or malformed response", 200)],
      ["an HTML page instead of JSON", () => new SyntaxError("Unexpected token <")],
      ["a failed vault write", () => new Error("write failed")],
    ])("staying open through %s does not use up the captures' attempts", async (_name, error) => {
      const { enrichIdea } = await import("./llmClient");
      vi.mocked(enrichIdea).mockReset().mockImplementation(async () => { throw error(); });
      two();
      await stayOpen(24);
      expect((await sent()).filter((t) => t === "one")).toHaveLength(MAX_UNATTENDED_SENDS);
      expect(rows().map((r) => r.attempts)).toEqual([0, 0]);

      vi.mocked(enrichIdea).mockResolvedValue({ markdown: "# T\n", model: "t" });
      await drainQueue();
      expect(rows()).toEqual([]);
    });

    it("a 4xx still fails the capture at once", async () => {
      const { enrichIdea, isPermanentError } = await import("./llmClient");
      vi.mocked(enrichIdea).mockReset().mockRejectedValue(new HttpError("bad key", 401));
      vi.mocked(isPermanentError).mockReturnValue(true);
      two();
      await drainQueue({ background: true });
      vi.mocked(isPermanentError).mockReturnValue(false);
      expect(rows().map((r) => r.attempts)).toEqual([MAX_AUTO_RETRY_ATTEMPTS, MAX_AUTO_RETRY_ATTEMPTS]);
    });
  });

  describe("telling open screens", () => {
    it("announces an enqueue, and a pass once with the vaults it wrote to", async () => {
      const { enrichIdea } = await import("./llmClient");
      vi.mocked(enrichIdea).mockReset().mockResolvedValue({ markdown: "# T\n", model: "t" });
      seed([]);
      const seen = vi.fn();
      const off = subscribeVaultDataChanges(seen);
      const vaultContext = { profileId: "work", rootUri: "file:///work" };
      await enqueue({ mode: "idea", text: "one", vaultContext });
      expect(seen.mock.calls).toEqual([[{ vaults: [], queue: true }]]);
      await enqueue({ mode: "idea", text: "two", vaultContext });
      seen.mockClear();
      await drainQueue();
      expect(seen.mock.calls).toEqual([[{ vaults: [vaultContext, vaultContext], queue: true }]]);
      // Nothing left to do, nothing to say — a listener cannot cause a loop.
      await drainQueue();
      expect(seen).toHaveBeenCalledTimes(1);
      off();
    });

    it("stays quiet when a pass changed nothing", async () => {
      const { enrichIdea } = await import("./llmClient");
      vi.mocked(enrichIdea).mockReset().mockRejectedValue(new HttpError("no connection", 0));
      seed([]);
      await enqueue({ mode: "idea", text: "one" });
      const seen = vi.fn();
      const off = subscribeVaultDataChanges(seen);
      await drainQueue({ background: true });
      expect(seen).not.toHaveBeenCalled();
      off();
    });
  });

  it("leaves rows untouched (no attempts burned) when OmniRoute is not configured", async () => {
    const { enrichIdea, isNotConfiguredError } = await import("./llmClient");
    vi.mocked(enrichIdea).mockRejectedValue(new Error("not configured"));
    // Classify the first failure as a config problem (drain breaks after one,
    // so Once is enough and won't leak into later tests via clearAllMocks).
    vi.mocked(isNotConfiguredError).mockReturnValueOnce(true);

    // Two pending rows: the pass must stop on the first without bumping either.
    seed([
      { id: "a", mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "one" }), created_at: 100, attempts: 0, last_error: null },
      { id: "b", mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "two" }), created_at: 200, attempts: 0, last_error: null },
    ]);

    await drainQueue();

    // Both rows survive with attempts still 0 — they'll drain once a URL is set.
    expect(rows().length).toBe(2);
    expect(rows().every((r) => r.attempts === 0)).toBe(true);
    expect(rows().every((r) => r.last_error === null)).toBe(true);
  });

  it("leaves rows untouched (no attempts burned) when the provider URL is insecure http", async () => {
    const { enrichIdea, isInsecureTransportError } = await import("./llmClient");
    vi.mocked(enrichIdea).mockRejectedValue(
      new Error("Insecure URL: use https:// for remote hosts"),
    );
    // Same drain-breaks-after-one reasoning as the not-configured test above.
    vi.mocked(isInsecureTransportError).mockReturnValueOnce(true);

    seed([
      { id: "a", mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "one" }), created_at: 100, attempts: 0, last_error: null },
      { id: "b", mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "two" }), created_at: 200, attempts: 0, last_error: null },
    ]);

    await drainQueue();

    expect(rows().length).toBe(2);
    expect(rows().every((r) => r.attempts === 0)).toBe(true);
    expect(rows().every((r) => r.last_error === null)).toBe(true);

    // Settings fixed (https now): the untouched rows drain on the next pass —
    // no attempt was spent on a request that could never have succeeded.
    vi.mocked(enrichIdea).mockResolvedValue({
      markdown: "---\nstatus: seedling\n---\n# Test Idea\n\nbody\n",
      model: "t",
    });
    await drainQueue();

    expect(rows().length).toBe(0);
  });

  it("processes rows oldest-first", async () => {
    const { enrichIdea } = await import("./llmClient");
    const calls: string[] = [];
    vi.mocked(enrichIdea).mockImplementation(async (text: string) => {
      calls.push(text);
      return { markdown: `---\nstatus: seedling\n---\n# ${text}\n`, model: "t" };
    });

    // Seed with explicit created_at ordering (second appears first in the array).
    seed([
      { id: "b", mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "second" }), created_at: 200, attempts: 0, last_error: null },
      { id: "a", mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "first" }), created_at: 100, attempts: 0, last_error: null },
    ]);

    await drainQueue();
    expect(calls[0]).toBe("first");
    expect(calls[1]).toBe("second");
  });

  it("processes journal payloads via enrichJournal + appendJournal", async () => {
    const { enrichJournal } = await import("./llmClient");
    const { appendJournal } = await import("./writer");

    await enqueue({ mode: "journal", transcript: "today I did things", notes: "", date: "2026-05-16" });
    await drainQueue();

    expect(vi.mocked(enrichJournal)).toHaveBeenCalledWith(
      { transcript: "today I did things", notes: "" },
      expect.any(Object),
      undefined,
      // v0.4 S3: the offline drain goes through dispatcher.enrich*, so a
      // queued capture carries the vault tag vocabulary too (empty here —
      // no note index is cached in this suite).
      expect.any(Array),
    );
    expect(vi.mocked(appendJournal)).toHaveBeenCalled();
    expect(rows().length).toBe(0);
  });

  it("processes person payloads via enrichPerson + writePerson", async () => {
    const { enrichPerson } = await import("./llmClient");
    const { writePerson } = await import("./writer");

    await enqueue({ mode: "person", ocrResult: "Jane Doe CEO", context: "conference" });
    await drainQueue();

    expect(vi.mocked(enrichPerson)).toHaveBeenCalledWith(
      { ocrResult: "Jane Doe CEO", context: "conference" },
      expect.any(Object),
      undefined,
      // v0.4 S3: the offline drain goes through dispatcher.enrich*, so a
      // queued capture carries the vault tag vocabulary too (empty here —
      // no note index is cached in this suite).
      expect.any(Array),
    );
    expect(vi.mocked(writePerson)).toHaveBeenCalled();
    expect(rows().length).toBe(0);
  });

  describe("raw-first person rows (filepath set)", () => {
    const RAW = "---\ncreated: 2026-12-03T06:40:00.000Z\nstatus: pending-enrich\nrev: r1\n---\nmet\n\nJane Doe CEO\n";

    // The note on disk is still exactly what was saved — the normal case.
    beforeEach(async () => {
      const { readNote } = await import("./writer");
      vi.mocked(readNote).mockReset();
      vi.mocked(readNote).mockResolvedValue(RAW);
    });

    it("enriches the note already on disk in place instead of writing a second one", async () => {
      const { enrichPerson } = await import("./llmClient");
      const { writePerson, updateNoteIfUnchanged } = await import("./writer");
      vi.mocked(writePerson).mockClear();
      vi.mocked(updateNoteIfUnchanged).mockClear();
      vi.mocked(enrichPerson).mockClear();

      await enqueue({
        mode: "person",
        ocrResult: "Jane Doe CEO",
        context: "met",
        tags: ["lead"],
        filepath: "file:///carnet/People/jane-doe-ceo.md",
        baselineMtime: 9,
        baselineContent: RAW,
      });
      await drainQueue();

      expect(vi.mocked(enrichPerson)).toHaveBeenCalledTimes(1);
      // Guarded in-place write, carrying both baselines — never a twin file.
      expect(vi.mocked(updateNoteIfUnchanged)).toHaveBeenCalledWith(
        "file:///carnet/People/jane-doe-ceo.md",
        expect.any(String),
        9,
        RAW,
      );
      expect(vi.mocked(writePerson)).not.toHaveBeenCalled();
      expect(rows().length).toBe(0);
    });

    it("does not carry the pending-enrich marker onto the drained note", async () => {
      const { updateNoteIfUnchanged } = await import("./writer");
      vi.mocked(updateNoteIfUnchanged).mockClear();

      await enqueue({
        mode: "person",
        ocrResult: "Jane Doe CEO",
        context: "met",
        filepath: "file:///carnet/People/jane-doe-ceo.md",
        baselineMtime: null,
        baselineContent: RAW,
      });
      await drainQueue();

      const written = vi.mocked(updateNoteIfUnchanged).mock.calls[0][1] as string;
      expect(written).not.toContain("pending-enrich");
      expect(written).not.toContain("rev:");
      expect(written).toContain("created: 2026-12-03T06:40:00.000Z");
    });

    it("counts a conflict (note edited meanwhile) as processed — the user's version wins", async () => {
      const { updateNoteIfUnchanged } = await import("./writer");
      vi.mocked(updateNoteIfUnchanged).mockResolvedValueOnce({ ok: false } as never);

      await enqueue({
        mode: "person",
        ocrResult: "Jane Doe CEO",
        context: "met",
        filepath: "file:///carnet/People/jane-doe-ceo.md",
        baselineMtime: 9,
        baselineContent: RAW,
      });
      await drainQueue();

      expect(rows().length).toBe(0);
    });

    it("skips a STALE row without paying for a model call (the note was rewritten or enriched)", async () => {
      const { enrichPerson } = await import("./llmClient");
      const { readNote, updateNoteIfUnchanged } = await import("./writer");
      vi.mocked(enrichPerson).mockClear();
      vi.mocked(updateNoteIfUnchanged).mockClear();
      // Edit-then-Send (or an earlier Enrich now) changed the bytes since this row was queued.
      vi.mocked(readNote).mockResolvedValue(RAW.replace("rev: r1", "rev: r2"));

      await enqueue({
        mode: "person",
        ocrResult: "Jane Doe CEO",
        context: "met",
        filepath: "file:///carnet/People/jane-doe-ceo.md",
        baselineMtime: 9,
        baselineContent: RAW,
      });
      await drainQueue();

      expect(vi.mocked(enrichPerson)).not.toHaveBeenCalled();
      expect(vi.mocked(updateNoteIfUnchanged)).not.toHaveBeenCalled();
      expect(rows().length).toBe(0); // processed, not retried forever
    });

    it("skips a row whose note was deleted, also without a model call", async () => {
      const { enrichPerson } = await import("./llmClient");
      const { readNote } = await import("./writer");
      vi.mocked(enrichPerson).mockClear();
      vi.mocked(readNote).mockRejectedValue(new Error("File not found"));

      await enqueue({
        mode: "person",
        ocrResult: "Jane Doe CEO",
        context: "met",
        filepath: "file:///carnet/People/jane-doe-ceo.md",
        baselineMtime: 9,
        baselineContent: RAW,
      });
      await drainQueue();

      expect(vi.mocked(enrichPerson)).not.toHaveBeenCalled();
      expect(rows().length).toBe(0);
    });

    it("keeps the row when the model call fails transiently, so it retries", async () => {
      const { enrichPerson } = await import("./llmClient");
      const { updateNoteIfUnchanged } = await import("./writer");
      vi.mocked(updateNoteIfUnchanged).mockClear();
      vi.mocked(enrichPerson).mockRejectedValueOnce(new Error("network down"));

      await enqueue({
        mode: "person",
        ocrResult: "Jane Doe CEO",
        context: "met",
        filepath: "file:///carnet/People/jane-doe-ceo.md",
        baselineMtime: 9,
        baselineContent: RAW,
      });
      await drainQueue();

      expect(rows().length).toBe(1);
      expect(vi.mocked(updateNoteIfUnchanged)).not.toHaveBeenCalled();
    });
  });

  describe("raw-first journal rows (pendingEntryId set)", () => {
    const ROW = {
      mode: "journal" as const,
      transcript: "walked to the office",
      notes: "",
      date: "2026-12-03",
      pendingEntryId: "k3x9a-q7w2",
    };

    it("enriches the entry already in the day file instead of appending a second copy", async () => {
      const { enrichPendingJournalEntry } = await import("./journalRawEntry");
      const { appendJournal } = await import("./writer");
      const { enrichJournal } = await import("./llmClient");
      vi.mocked(enrichPendingJournalEntry).mockClear();
      vi.mocked(appendJournal).mockClear();
      vi.mocked(enrichJournal).mockClear();

      await enqueue(ROW);
      await drainQueue();

      expect(vi.mocked(enrichPendingJournalEntry)).toHaveBeenCalledWith(
        { date: "2026-12-03", id: "k3x9a-q7w2", shouldApply: expect.any(Function) },
        expect.objectContaining({ profileId: expect.any(String) }),
      );
      expect(vi.mocked(appendJournal)).not.toHaveBeenCalled();
      expect(vi.mocked(enrichJournal)).not.toHaveBeenCalled();
      expect(rows().length).toBe(0);
    });

    it("counts a vanished entry as processed — it can never succeed, so it must not retry", async () => {
      const { enrichPendingJournalEntry } = await import("./journalRawEntry");
      vi.mocked(enrichPendingJournalEntry).mockResolvedValueOnce({ kind: "missing" });
      await enqueue(ROW);
      await drainQueue();
      expect(rows().length).toBe(0);
    });

    it("keeps the row for a retry when the model call fails transiently", async () => {
      const { enrichPendingJournalEntry } = await import("./journalRawEntry");
      vi.mocked(enrichPendingJournalEntry).mockRejectedValueOnce(new Error("network down"));
      await enqueue(ROW);
      await drainQueue();
      expect(rows().length).toBe(1);
      expect(rows()[0].attempts).toBe(1);
    });

    it("a row WITHOUT pendingEntryId still takes the classic enrich-then-append path", async () => {
      const { enrichPendingJournalEntry } = await import("./journalRawEntry");
      const { appendJournal } = await import("./writer");
      vi.mocked(enrichPendingJournalEntry).mockClear();
      vi.mocked(appendJournal).mockClear();
      await enqueue({ mode: "journal", transcript: "t", notes: "", date: "2026-12-03" });
      await drainQueue();
      expect(vi.mocked(enrichPendingJournalEntry)).not.toHaveBeenCalled();
      expect(vi.mocked(appendJournal)).toHaveBeenCalled();
    });
  });

  it("folds queued attachments into the body before writing (idea)", async () => {
    const { writeIdea, injectAttachments } = await import("./writer");

    await enqueue({
      mode: "idea",
      text: "with files",
      attachments: [
        { kind: "image", rel: "../Photos/a.jpg", filename: "a.jpg" },
        { kind: "file", rel: "../Files/b.pdf", filename: "b.pdf" },
      ],
    });
    await drainQueue();

    // Attachments were handed to injectAttachments, and its output reached disk.
    expect(vi.mocked(injectAttachments)).toHaveBeenCalledWith(
      expect.any(String),
      [
        { kind: "image", rel: "../Photos/a.jpg", filename: "a.jpg" },
        { kind: "file", rel: "../Files/b.pdf", filename: "b.pdf" },
      ],
    );
    const writtenBody = vi.mocked(writeIdea).mock.calls[0][1];
    expect(writtenBody).toContain("![](../Photos/a.jpg)");
    expect(writtenBody).toContain("[b.pdf](../Files/b.pdf)");
    expect(rows().length).toBe(0);
  });

  it("drains a legacy row with no attachments field unchanged", async () => {
    // Rows queued before this feature have no `attachments` key — they must
    // drain exactly as before (injectAttachments gets an empty list).
    const { writeIdea } = await import("./writer");
    seed([
      { id: "old", mode: "idea", payload_json: JSON.stringify({ mode: "idea", text: "legacy" }), created_at: 1, attempts: 0, last_error: null },
    ]);

    await drainQueue();

    expect(vi.mocked(writeIdea)).toHaveBeenCalledTimes(1);
    expect(rows().length).toBe(0);
  });

  it("merges queued tags into the idea frontmatter on drain (offline parity)", async () => {
    const { enrichIdea } = await import("./llmClient");
    const { writeIdea } = await import("./writer");
    vi.mocked(enrichIdea).mockResolvedValue({
      markdown: "---\nstatus: seedling\n---\n# Tagged Idea\n\nbody\n",
      model: "t",
    });

    await enqueue({ mode: "idea", text: "tag me", tags: ["work", "urgent"] });
    await drainQueue();

    const writtenBody = vi.mocked(writeIdea).mock.calls[0][1];
    expect(writtenBody).toContain("tags: [work, urgent]");
    expect(rows().length).toBe(0);
  });

  it("preserves LLM-emitted tags when merging queued user tags (idea)", async () => {
    const { enrichIdea } = await import("./llmClient");
    const { writeIdea } = await import("./writer");
    vi.mocked(enrichIdea).mockResolvedValue({
      markdown: "---\ntags: [seedling]\n---\n# Merge Idea\n\nbody\n",
      model: "t",
    });

    await enqueue({ mode: "idea", text: "merge me", tags: ["Work"] });
    await drainQueue();

    expect(vi.mocked(writeIdea).mock.calls[0][1]).toContain("tags: [seedling, work]");
  });

  it("merges queued tags into journal + person frontmatter on drain", async () => {
    const { appendJournal, writePerson } = await import("./writer");

    await enqueue({
      mode: "journal",
      transcript: "did things",
      notes: "",
      date: "2026-05-16",
      tags: ["daily"],
    });
    await enqueue({ mode: "person", ocrResult: "Jane", context: "conf", tags: ["lead"] });
    await drainQueue();

    expect(vi.mocked(appendJournal).mock.calls[0][1]).toContain("tags: [daily]");
    // writePerson(firstName, lastName, markdown) — markdown is the 3rd arg.
    expect(vi.mocked(writePerson).mock.calls[0][2]).toContain("tags: [lead]");
  });

  it("leaves the body untouched when a queued row carries no tags", async () => {
    const { enrichIdea } = await import("./llmClient");
    const { writeIdea } = await import("./writer");
    vi.mocked(enrichIdea).mockResolvedValue({
      markdown: "---\nstatus: seedling\n---\n# Untagged\n\nbody\n",
      model: "t",
    });

    await enqueue({ mode: "idea", text: "no tags", tags: [] });
    await drainQueue();

    expect(vi.mocked(writeIdea).mock.calls[0][1]).not.toContain("tags:");
  });

  it("injects a queued location into the idea frontmatter on drain", async () => {
    const { enrichIdea } = await import("./llmClient");
    const { writeIdea } = await import("./writer");
    vi.mocked(enrichIdea).mockResolvedValue({
      markdown: "---\nstatus: seedling\n---\n# Located\n\nbody\n",
      model: "t",
    });

    await enqueue({ mode: "idea", text: "where", location: "38.90720,-77.03690" });
    await drainQueue();

    expect(vi.mocked(writeIdea).mock.calls[0][1]).toContain("location: 38.90720,-77.03690");
  });

  it("injects a queued location into journal + person frontmatter on drain", async () => {
    const { appendJournal, writePerson } = await import("./writer");

    await enqueue({
      mode: "journal",
      transcript: "t",
      notes: "",
      date: "2026-05-16",
      location: "1,2",
    });
    await enqueue({ mode: "person", ocrResult: "Jane", context: "conf", location: "3,4" });
    await drainQueue();

    expect(vi.mocked(appendJournal).mock.calls[0][1]).toContain("location: 1,2");
    expect(vi.mocked(writePerson).mock.calls[0][2]).toContain("location: 3,4");
  });

  it("round-trips journal places through enqueue → drain into the entry body", async () => {
    const { appendJournal } = await import("./writer");

    await enqueue({
      mode: "journal",
      transcript: "t",
      notes: "",
      date: "2026-05-16",
      places: [
        { name: "Rud-Alpe", coords: { lat: 47.2011, lon: 10.1166 } },
        { name: "Lech", coords: { lat: 47.2063, lon: 10.1435 } },
      ],
    });
    await drainQueue();

    const body = vi.mocked(appendJournal).mock.calls[0][1];
    expect(body).toContain("## Places");
    expect(body).toContain("[Rud-Alpe](geo:47.2011,10.1166)");
    expect(body).toContain("[Lech](geo:47.2063,10.1435)");
  });

  it("adds no Places section when a journal payload carries none", async () => {
    const { appendJournal } = await import("./writer");

    await enqueue({ mode: "journal", transcript: "t", notes: "", date: "2026-05-16" });
    await drainQueue();

    expect(vi.mocked(appendJournal).mock.calls[0][1]).not.toContain("## Places");
  });

  it("marks 4xx (permanent) errors as permanent failure immediately", async () => {
    const { enrichIdea, isPermanentError } = await import("./llmClient");
    vi.mocked(enrichIdea).mockRejectedValue(new Error("401 Unauthorized"));
    // Classify this error as permanent.
    vi.mocked(isPermanentError).mockReturnValueOnce(true);

    await enqueue({ mode: "idea", text: "doomed" });
    await drainQueue();

    expect(rows().length).toBe(1);
    const row = rows()[0];
    // Permanent failure sets attempts to MAX so it won't be re-tried in
    // subsequent drains (queue depth excludes attempts >= MAX).
    expect(row.attempts).toBe(10);
  });

  it("redacts Bearer tokens from stored last_error", async () => {
    const { enrichIdea } = await import("./llmClient");
    vi.mocked(enrichIdea).mockRejectedValue(
      new Error("upstream said: Bearer sk-very-secret-token-xyz invalid"),
    );

    await enqueue({ mode: "idea", text: "leaky" });
    await drainQueue();

    const row = rows()[0];
    expect(row.last_error).not.toContain("sk-very-secret-token-xyz");
    expect(row.last_error).toContain("Bearer [redacted]");
  });

  it("single-flight: parallel drainQueue calls do not double-process", async () => {
    const { enrichIdea } = await import("./llmClient");
    const calls: string[] = [];
    let resolveFirst!: () => void;
    const firstHold = new Promise<void>((resolve) => { resolveFirst = resolve; });
    vi.mocked(enrichIdea).mockImplementation(async (text: string) => {
      calls.push(text);
      // Hold the first call so a parallel drainQueue() runs while we're mid-process.
      if (calls.length === 1) await firstHold;
      return { markdown: `---\nstatus: seedling\n---\n# ${text}\n`, model: "t" };
    });

    await enqueue({ mode: "idea", text: "only-once" });

    const drain1 = drainQueue();
    // While drain1 is still mid-flight (awaiting firstHold), kick off a parallel drain.
    const drain2 = drainQueue();
    // Now release the first call.
    resolveFirst();
    await Promise.all([drain1, drain2]);

    // The row should have been processed exactly once.
    expect(calls).toEqual(["only-once"]);
    expect(rows().length).toBe(0);
  });
});

// ── At-rest encryption (#86) ─────────────────────────────────────────────────
// The queue holds raw idea text, voice transcripts and OCR'd business-card PII.
// AsyncStorage is an unencrypted file in the app sandbox, so a raw dump (adb
// pull on a rooted/debug device) must yield ciphertext, not readable capture
// content. These assert against the RAW store, not the decrypting accessors.
describe("queue at-rest encryption", () => {
  // The phone-number stand-in is a 20+-char sentinel, not a bare "+1 555
  // 0100" — a short digit run like "555" occasionally turns up BY CHANCE
  // inside the base64 ciphertext/nonce/HMAC this test asserts against
  // (observed flaking in CI: random AES output happened to contain "555"),
  // since a 3-char substring has real odds of a coincidental match across a
  // few hundred base64 characters. A sentinel this long is, for any
  // practical purpose, impossible to hit by chance.
  const PII_PHONE_SENTINEL = "PHONE-5550100-COLLISION-PROOF-MARKER";
  const PII = `Jane Doe jane@example.com ${PII_PHONE_SENTINEL} confidential idea`;

  it("stores payloads as ciphertext, with no plaintext in the raw dump", async () => {
    await enqueue({ mode: "idea", text: PII });

    const dump = _store.get(QUEUE_KEY)!;
    expect(dump).not.toContain("Jane Doe");
    expect(dump).not.toContain("jane@example.com");
    expect(dump).not.toContain(PII_PHONE_SENTINEL);
    expect(dump).not.toContain("confidential");
    expect(rows()[0].payload_json.startsWith("carnet-q1:")).toBe(true);
  });

  it("restores the exact plaintext on read", async () => {
    await enqueue({ mode: "idea", text: PII });
    const [row] = await listQueueRows();
    expect(JSON.parse(row.payload_json)).toMatchObject({
      mode: "idea",
      text: PII,
    });
  });

  it("keeps the key in SecureStore and never in AsyncStorage", async () => {
    await enqueue({ mode: "idea", text: PII });
    expect(_secureStore.size).toBe(1);
    const key = [..._secureStore.values()][0];
    for (const v of _store.values()) expect(v).not.toContain(key);
  });

  it("reads legacy plaintext rows written before encryption shipped", async () => {
    seed([
      {
        id: "legacy",
        mode: "idea",
        payload_json: JSON.stringify({ mode: "idea", text: "old capture" }),
        created_at: 1,
        attempts: 0,
        last_error: null,
      },
    ]);
    const [row] = await listQueueRows();
    expect(JSON.parse(row.payload_json)).toMatchObject({ text: "old capture" });
  });

  it("seals legacy plaintext rows on the next write (upgrade migration)", async () => {
    seed([
      {
        id: "legacy",
        mode: "idea",
        payload_json: JSON.stringify({ mode: "idea", text: "old capture" }),
        created_at: 1,
        attempts: 0,
        last_error: null,
      },
    ]);
    expect(_store.get(QUEUE_KEY)!).toContain("old capture");

    // Any write path re-persists the whole queue; enqueue is the simplest.
    await enqueue({ mode: "idea", text: "new capture" });

    const dump = _store.get(QUEUE_KEY)!;
    expect(dump).not.toContain("old capture");
    expect(dump).not.toContain("new capture");
    expect(rows().every((r) => r.payload_json.startsWith("carnet-q1:"))).toBe(
      true,
    );
    // The legacy row survived the migration intact.
    const restored = await listQueueRows();
    expect(restored).toHaveLength(2);
    expect(
      restored.map((r) => JSON.parse(r.payload_json).text).sort(),
    ).toEqual(["new capture", "old capture"]);
  });

  it("drops a row that can no longer be decrypted (key rotated / reinstall)", async () => {
    await enqueue({ mode: "idea", text: PII });
    expect(rows()).toHaveLength(1);

    // Simulate losing the key: SecureStore cleared, cache dropped. The sealed
    // row is now unreadable and can never be processed.
    _secureStore.clear();
    const { __resetQueueKeyCache } = await import("./queueCrypto");
    __resetQueueKeyCache();

    // It surfaces as a corrupt row and drainQueue removes it, rather than
    // wedging the queue with a payload that will fail forever.
    const surfaced = await listQueueRows();
    expect(surfaced[0].payload_json.startsWith("carnet-q1:")).toBe(true);
    await drainQueue();
    expect(rows()).toHaveLength(0);
  });

  describe("when the key cannot be read", () => {
    const KEY_ALIAS = "carnet.queue.key.v1";
    let enrich: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
      const { enrichIdea } = await import("./llmClient");
      enrich = vi.mocked(enrichIdea) as unknown as ReturnType<typeof vi.fn>;
      enrich.mockReset();
      enrich.mockResolvedValue({ markdown: "# Fine" });
      await enqueue({ mode: "idea", text: "first" });
      await enqueue({ mode: "idea", text: "second" });
      const { __resetQueueKeyCache } = await import("./queueCrypto");
      __resetQueueKeyCache();
    });
    afterEach(() => {
      _keyReadFailures = 0;
    });

    it.each([{ background: false }, { background: true }])(
      "keeps every row untouched and drains once the keystore works again (%o)",
      async (opts) => {
        const before = _store.get(QUEUE_KEY);
        _keyReadFailures = Number.POSITIVE_INFINITY;
        await drainQueue(opts);
        expect(_store.get(QUEUE_KEY)).toBe(before);
        expect(enrich).not.toHaveBeenCalled();

        _keyReadFailures = 0;
        await drainQueue(opts);
        expect(enrich.mock.calls.map(([text]) => text).sort()).toEqual(["first", "second"]);
        expect(rows()).toHaveLength(0);
      },
    );

    it("processes the rows in the same pass when only the first read failed", async () => {
      // Both rows share the one failed read, so loadRows returns them sealed.
      _keyReadFailures = 1;
      await drainQueue();
      expect(enrich.mock.calls.map(([text]) => text).sort()).toEqual(["first", "second"]);
      expect(rows()).toHaveLength(0);
    });

    it("keeps the rows while the stored key is corrupt", async () => {
      const key = _secureStore.get(KEY_ALIAS)!;
      const before = _store.get(QUEUE_KEY);
      _secureStore.set(KEY_ALIAS, "AAAA");
      await drainQueue();
      expect(_store.get(QUEUE_KEY)).toBe(before);

      _secureStore.set(KEY_ALIAS, key);
      await drainQueue();
      expect(rows()).toHaveLength(0);
      expect(enrich).toHaveBeenCalledTimes(2);
    });
  });

  it("drains past sealed rows that open to nothing usable", async () => {
    const { CRYPTO_VECTORS } = await import("./cryptoVectors.fixture");
    const { __resetQueueKeyCache } = await import("./queueCrypto");
    const { enrichIdea } = await import("./llmClient");
    vi.mocked(enrichIdea).mockResolvedValue({ markdown: "# Fine" } as never);
    _secureStore.set("carnet.queue.key.v1", CRYPTO_VECTORS.masterKeyB64);
    __resetQueueKeyCache();
    await enqueue({ mode: "idea", text: "still here" });
    const good = rows()[0];
    const [tag, iv, ct, mac] = good.payload_json.split(":");
    // Authentic but undecodable, tampered, truncated: all older than the good row.
    const bad = [
      ...Object.values(CRYPTO_VECTORS.hostile),
      [tag, iv, `A${ct.slice(1)}`, mac.replace(/^./, (c) => (c === "A" ? "B" : "A"))].join(":"),
      [tag, iv, ct.slice(0, 20), mac].join(":"),
      `${tag}:::`,
    ];
    seed([
      ...bad.map((payload_json, i) => ({ ...good, id: `bad-${i}`, payload_json, created_at: i })),
      good,
    ]);

    await drainQueue();

    expect(vi.mocked(enrichIdea).mock.calls.map(([text]) => text)).toEqual(["still here"]);
    expect(rows()).toHaveLength(0);
  });

  it("does not nest envelopes across repeated writes", async () => {
    // Each write decrypts then re-seals with a fresh IV, so the stored envelope
    // is not byte-stable — what must hold is that it stays exactly ONE envelope
    // deep, i.e. a single decrypt yields JSON rather than another envelope.
    await enqueue({ mode: "idea", text: "first" });
    await enqueue({ mode: "idea", text: "second" });
    await enqueue({ mode: "idea", text: "third" });

    for (const row of rows()) {
      expect(row.payload_json.startsWith("carnet-q1:")).toBe(true);
    }
    const restored = await listQueueRows();
    for (const row of restored) {
      expect(row.payload_json.startsWith("carnet-q1:")).toBe(false);
      expect(() => JSON.parse(row.payload_json)).not.toThrow();
    }
    expect(restored.map((r) => JSON.parse(r.payload_json).text).sort()).toEqual([
      "first",
      "second",
      "third",
    ]);
  });
});

// ── note payloads (note-capture-mode Task 6) ─────────────────────────────────

describe("drainQueue — notes and unknown modes", () => {
  it("drains a note through enrichNote + writeNote into the row's own vault", async () => {
    const { enrichNote, enrichIdea } = await import("./llmClient");
    const { writeNote, writeIdea } = await import("./writer");
    const workRoot = { uri: "file:///work", fs: {} };
    resolveContextRoot.mockReturnValue(workRoot);

    await enqueue({
      mode: "note",
      text: "- [ ] call the dentist",
      vaultContext: { profileId: "work", rootUri: "file:///work" },
    });
    // Plaintext row metadata (the Sync dialog's stamp) says note, not idea.
    expect(rows()[0].mode).toBe("note");

    await drainQueue();

    expect(vi.mocked(enrichNote)).toHaveBeenCalledWith(
      "- [ ] call the dentist",
      expect.any(Object),
      undefined,
      expect.any(Array),
    );
    expect(vi.mocked(enrichIdea)).not.toHaveBeenCalled();
    expect(vi.mocked(writeNote)).toHaveBeenCalledWith("test-note", expect.any(String), workRoot);
    expect(vi.mocked(writeIdea)).not.toHaveBeenCalled();
    expect(rows().length).toBe(0);
  });

  it("updates a save-first note in place and never writes a second file", async () => {
    const { writeNote, updateNoteIfUnchanged } = await import("./writer");
    await enqueue({
      mode: "note",
      text: "- [ ] call the dentist",
      filepath: "file:///carnet/Notes/call-the-dentist.md",
      baselineMtime: 7,
      baselineContent: "RAW",
    });

    await drainQueue();

    expect(vi.mocked(updateNoteIfUnchanged)).toHaveBeenCalledWith(
      "file:///carnet/Notes/call-the-dentist.md",
      expect.stringContaining("# Test Note"),
      7,
      "RAW",
    );
    expect(vi.mocked(writeNote)).not.toHaveBeenCalled();
    expect(rows().length).toBe(0);
  });

  it("drains an expanded reply with the user's lines verbatim, not the model's prose", async () => {
    // The dispatcher runs for real here (only llmClient is mocked), so this
    // is the drain reaching the same line guard as submit and re-enrich.
    const { enrichNote } = await import("./llmClient");
    const { updateNoteIfUnchanged } = await import("./writer");
    vi.mocked(enrichNote).mockResolvedValueOnce({
      markdown:
        "---\ncreated: 2026-09-29\ntags: [note]\n---\n# Errands\n\nBook a cleaning with the dentist this week.\n- [ ] buy stamps\n",
      model: "test",
    });
    await enqueue({
      mode: "note",
      text: "call the dentist\n- [ ] buy stamps",
      filepath: "file:///carnet/Notes/call-the-dentist.md",
      baselineMtime: 7,
      baselineContent: "RAW",
    });

    await drainQueue();

    expect(vi.mocked(updateNoteIfUnchanged)).toHaveBeenCalledWith(
      "file:///carnet/Notes/call-the-dentist.md",
      "---\ncreated: 2026-09-29\ntags: [note]\n---\n# Errands\n\ncall the dentist\n- [ ] buy stamps\n",
      7,
      "RAW",
    );
    expect(rows().length).toBe(0);
  });

  it("keeps a row this build cannot route, instead of removing it as if it had drained", async () => {
    // A row written by a newer build and drained after a downgrade. Before
    // the exhaustive else, processRow returned normally and the row was
    // deleted — silent data loss.
    seed([
      {
        id: "future",
        mode: "task",
        payload_json: JSON.stringify({ mode: "task", text: "from a newer build" }),
        created_at: 1,
        attempts: 0,
        last_error: null,
      },
    ]);

    await drainQueue();

    expect(rows()).toHaveLength(1);
    expect(rows()[0].attempts).toBe(1);
    expect(rows()[0].last_error).toMatch(/Unsupported queued capture mode: task/);
  });
});

describe("dismissFailedRows", () => {
  const row = (id: string, payload: Record<string, unknown> | string, attempts = 10): Row => ({
    id,
    mode: typeof payload === "string" ? "idea" : String(payload.mode),
    payload_json: typeof payload === "string" ? payload : JSON.stringify(payload),
    created_at: 1,
    attempts,
    last_error: "401",
  });

  it("removes failed captures whose note is already saved", async () => {
    seed([
      row("idea", { mode: "idea", text: "a", filepath: "file:///a.md" }),
      row("journal", { mode: "journal", transcript: "", notes: "b", date: "2026-12-25", pendingEntryId: "e1" }),
    ]);
    await dismissFailedRows(["idea", "journal"]);
    expect(rows()).toEqual([]);
  });

  it("keeps every row that may hold the only copy, or can still be retried", async () => {
    seed([
      row("unsaved", { mode: "idea", text: "only copy" }),
      row("unsaved-journal", { mode: "journal", transcript: "", notes: "only copy", date: "2026-12-25" }),
      row("future", { mode: "task", filepath: "file:///t.md" }),
      row("unreadable", "not json"),
      row("waiting", { mode: "idea", text: "c", filepath: "file:///c.md" }, 9),
    ]);
    const ids = rows().map((r) => r.id);
    await dismissFailedRows(ids);
    expect(rows().map((r) => r.id)).toEqual(ids);
  });

  it("keeps a failed row the user was not shown", async () => {
    seed([row("new", { mode: "idea", text: "a", filepath: "file:///a.md" })]);
    await dismissFailedRows(["other"]);
    expect(rows()).toHaveLength(1);
  });
});

describe("drainQueue with AI off", () => {
  it("leaves rows queued with no attempts used", async () => {
    const { getSettings } = await import("./settings");
    const previous = await getSettings();
    const { enrichIdea } = await import("./llmClient");
    vi.mocked(enrichIdea).mockClear();
    await enqueue({ mode: "idea", text: "wait for me" });
    vi.mocked(getSettings).mockResolvedValue({ ...previous, aiEnabled: false });

    await drainQueue();

    expect(rows()).toHaveLength(1);
    expect(rows()[0].attempts).toBe(0);
    expect(enrichIdea).not.toHaveBeenCalled();
    vi.mocked(getSettings).mockResolvedValue(previous);
  });
});

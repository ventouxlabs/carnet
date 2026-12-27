import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./writer", () => ({
  writePerson: vi.fn(async () => ({ filepath: "file:///v/People/ada-lovelace.md" })),
  updateNote: vi.fn(async () => undefined),
  getModificationTime: vi.fn(async () => 42),
}));
vi.mock("./aiEnabled", () => ({ isAiEnabled: vi.fn(async () => true) }));
vi.mock("./personInPlace", () => ({
  enrichPersonInPlace: vi.fn(async () => ({ kind: "updated", markdown: "# P\n" })),
  RAW_NOTE_MARKER_FIELDS: ["rev", "status"],
}));
// ideaSaveFirst drags in the dispatcher → settings → expo-secure-store chain;
// only its two constants and the token generator are needed here.
vi.mock("./ideaSaveFirst", () => ({
  PENDING_ENRICH_STATUS: "pending-enrich",
  RAW_REV_FIELD: "rev",
  newRevToken: () => "rev-token",
}));

import {
  buildPersonRetryPayload,
  buildRawPersonMarkdown,
  enrichRawPersonInPlace,
  rawPersonBody,
  rawPersonStemSource,
  rewriteRawPerson,
  writeRawPerson,
} from "./personSaveFirst";
import { enrichPersonInPlace } from "./personInPlace";
import { isAiEnabled } from "./aiEnabled";
import { getModificationTime, updateNote, writePerson } from "./writer";

const NOW = new Date("2026-12-03T06:40:00.000Z");
const PERSON = {
  ocrResult: "Ada Lovelace\nAnalyst\nada@example.com",
  context: "met at the conference",
  tags: ["lead"],
  location: "47.2,10.1",
};

beforeEach(() => vi.clearAllMocks());

describe("rawPersonBody", () => {
  it("is the context then the card text, verbatim", () => {
    expect(rawPersonBody(PERSON)).toBe(
      "met at the conference\n\nAda Lovelace\nAnalyst\nada@example.com",
    );
  });
  it("omits whichever part is empty", () => {
    expect(rawPersonBody({ ocrResult: "  ", context: "only context" })).toBe("only context");
    expect(rawPersonBody({ ocrResult: "only card", context: "" })).toBe("only card");
  });
});

describe("buildRawPersonMarkdown", () => {
  it("writes a pending-enrich note with created, rev, tags and location", () => {
    const md = buildRawPersonMarkdown(PERSON, NOW, "r1");
    expect(md).toContain("created: 2026-12-03T06:40:00.000Z");
    expect(md).toContain("status: pending-enrich");
    expect(md).toContain("rev: r1");
    expect(md).toContain("location: 47.2,10.1");
    expect(md).toContain("lead");
    expect(md).toContain("met at the conference\n\nAda Lovelace");
  });
  it("gives a different rev token on every call by default's contract (explicit here)", () => {
    expect(buildRawPersonMarkdown(PERSON, NOW, "a")).not.toBe(buildRawPersonMarkdown(PERSON, NOW, "b"));
  });
});

describe("writeRawPerson with AI off", () => {
  it("writes a finished note with no pending status", async () => {
    vi.mocked(isAiEnabled).mockResolvedValueOnce(false);
    const { markdown } = await writeRawPerson(PERSON, NOW);
    expect(markdown).not.toContain("status:");
    expect(markdown).not.toContain("rev:");
    expect(markdown).toContain("met at the conference");
  });
});

describe("rawPersonStemSource", () => {
  it("uses the first non-blank line of the card text — usually the name", () => {
    expect(rawPersonStemSource({ ocrResult: "\n  Ada Lovelace\nAnalyst", context: "ctx" })).toBe("Ada Lovelace");
  });
  it("falls back to the context, then to empty", () => {
    expect(rawPersonStemSource({ ocrResult: "", context: "met at a bar" })).toBe("met at a bar");
    expect(rawPersonStemSource({ ocrResult: " ", context: " " })).toBe("");
  });
  it("caps a very long first line", () => {
    expect(rawPersonStemSource({ ocrResult: "x".repeat(200), context: "" })).toHaveLength(60);
  });
});

describe("writeRawPerson", () => {
  it("creates the note via writePerson (collision-suffixed, never overwriting)", async () => {
    const res = await writeRawPerson(PERSON, NOW);
    expect(writePerson).toHaveBeenCalledWith("Ada Lovelace", "", expect.stringContaining("pending-enrich"));
    expect(res).toMatchObject({ filepath: "file:///v/People/ada-lovelace.md", mtime: 42 });
    expect(res.markdown).toContain("status: pending-enrich");
  });
  it("writes into the pinned root when one is given", async () => {
    const root = { uri: "file:///work" } as never;
    await writeRawPerson(PERSON, NOW, root);
    expect(writePerson).toHaveBeenCalledWith("Ada Lovelace", "", expect.any(String), root);
  });
});

describe("rewriteRawPerson", () => {
  it("overwrites the existing note in place instead of writing a twin", async () => {
    const res = await rewriteRawPerson({ ...PERSON, filepath: "file:///v/People/ada.md" }, NOW);
    expect(updateNote).toHaveBeenCalledWith("file:///v/People/ada.md", expect.stringContaining("pending-enrich"));
    expect(writePerson).not.toHaveBeenCalled();
    expect(res.filepath).toBe("file:///v/People/ada.md");
    expect(getModificationTime).toHaveBeenCalledWith("file:///v/People/ada.md");
  });
});

describe("enrichRawPersonInPlace", () => {
  it("never carries the raw marker fields onto the result", async () => {
    await enrichRawPersonInPlace({
      filepath: "p.md",
      expectedMtime: 1,
      expectedContent: "raw",
      rawMarkdown: "---\nstatus: pending-enrich\n---\nx",
      person: PERSON,
    });
    expect(enrichPersonInPlace).toHaveBeenCalledWith(
      expect.objectContaining({
        filepath: "p.md",
        ocrResult: PERSON.ocrResult,
        context: PERSON.context,
        neverPreserve: ["rev", "status"],
        preserveFrontmatterFrom: "---\nstatus: pending-enrich\n---\nx",
        tags: ["lead"],
        location: "47.2,10.1",
      }),
    );
  });
});

describe("buildPersonRetryPayload", () => {
  it("targets the note on disk, with the baselines that guard the overwrite", () => {
    expect(
      buildPersonRetryPayload(PERSON, {
        filepath: "p.md",
        baselineMtime: 7,
        baselineContent: "raw",
        vaultContext: { profileId: "a", rootUri: "file:///a" } as never,
      }),
    ).toEqual({
      mode: "person",
      ocrResult: PERSON.ocrResult,
      context: PERSON.context,
      tags: ["lead"],
      location: "47.2,10.1",
      filepath: "p.md",
      baselineMtime: 7,
      baselineContent: "raw",
      vaultContext: { profileId: "a", rootUri: "file:///a" },
    });
  });
});

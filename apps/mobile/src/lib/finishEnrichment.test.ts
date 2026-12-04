// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./writer", async () => {
  // The real pure splicer — it is what decides what the model is shown.
  const md = await vi.importActual<typeof import("./writerMarkdown")>("./writerMarkdown");
  const paired = await vi.importActual<typeof import("./pairedMarkdownLinks")>("./pairedMarkdownLinks");
  return {
  stripInjectedAttachments: md.stripInjectedAttachments,
  getModificationTime: vi.fn(async () => 1000),
  readNote: vi.fn(async () => {
    throw new Error("not stubbed");
  }),
  // Real pure parser; storage-facing listPairedBinaries has separate tests.
  listPairedBinaries: vi.fn((body: string) => {
    const out: { subdir: string; filename: string; rel: string }[] = [];
    const seen = new Set<string>();
    for (const link of paired.pairedMarkdownLinks(body)) {
      const { rel, subdir, filename } = link;
      if (seen.has(rel)) continue;
      seen.add(rel);
      out.push({ subdir, filename, rel });
    }
    return out;
  }),
  };
});
// Fully mocked, not importActual: the real module reaches expo-modules-core,
// which needs a React Native runtime (`__DEV__`). Same approach as
// enhanceProse.test.ts's dispatcher mock.
vi.mock("./ideaSaveFirst", () => ({
  enrichIdeaInPlace: vi.fn(),
  PENDING_ENRICH_STATUS: "pending-enrich",
}));
vi.mock("./personInPlace", () => ({
  enrichPersonInPlace: vi.fn(),
  RAW_NOTE_MARKER_FIELDS: ["rev", "status"],
}));

import {
  finishPendingEnrichment,
  isPendingEnrich,
  isReEnrichableMode,
  reEnrichNoteInPlace,
} from "./finishEnrichment";
import { getModificationTime, readNote } from "./writer";
import { enrichIdeaInPlace } from "./ideaSaveFirst";
import { enrichPersonInPlace } from "./personInPlace";
import { keepsUserLines } from "./noteLineGuard";
import { extractFrontmatterField, splitFrontmatter } from "./frontmatter";

const mockMtime = vi.mocked(getModificationTime);
const mockReadNote = vi.mocked(readNote);
const mockEnrich = vi.mocked(enrichIdeaInPlace);
const mockPerson = vi.mocked(enrichPersonInPlace);

const PENDING = `---
created: 2026-08-08T13:54:22.852Z
status: pending-enrich
tags: [travel]
location: 47.20114,10.11660
---
Stroudsburg Pennsylvania and the Pocono Mountains region.
`;

beforeEach(() => {
  vi.clearAllMocks();
  mockMtime.mockResolvedValue(1000);
  mockReadNote.mockResolvedValue(PENDING);
  mockEnrich.mockResolvedValue({ kind: "updated", markdown: "# Enriched\n\nbody\n" });
  mockPerson.mockResolvedValue({ kind: "updated", markdown: "# Person\n" });
});

describe("isPendingEnrich", () => {
  it("detects a raw save-first capture", () => {
    expect(isPendingEnrich(PENDING)).toBe(true);
  });

  it("is false for an enriched note", () => {
    expect(isPendingEnrich("---\nstatus: seedling\n---\nbody")).toBe(false);
  });

  it("is false for a note with no frontmatter at all", () => {
    expect(isPendingEnrich("just prose")).toBe(false);
  });

  it("detects a raw capture v0.11.0 wrote with its photo embed above the frontmatter", () => {
    expect(isPendingEnrich(V011_PENDING_WITH_PHOTO)).toBe(true);
    // The no-tags variant: just the embed on top.
    expect(isPendingEnrich(`![](../Photos/sketch.png)\n\n${PENDING}`)).toBe(true);
  });
});

/** A raw Idea with a photo and tags as v0.11.0 wrote it: its body had no H1,
 * so the embed landed on top of the file, and the tag/location merges then
 * prepended a block of their own (legacyEmbedRepair.ts). */
const V011_PENDING_WITH_PHOTO = `---
tags: [travel]
location: 47.20114,10.11660
---
![](../Photos/sketch.png)

---
created: 2026-08-08T13:54:22.852Z
status: pending-enrich
rev: r1
---
Stroudsburg Pennsylvania and the Pocono Mountains region.
`;

describe("a v0.11.0 note with its embed above the frontmatter", () => {
  it("finishes enrichment with the note's tags, location, text and photo", async () => {
    mockReadNote.mockResolvedValue(V011_PENDING_WITH_PHOTO);
    const out = await finishPendingEnrichment({ body: V011_PENDING_WITH_PHOTO, filepath: "f.md" });
    expect(out.kind).toBe("updated");
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.tags).toEqual(["travel"]);
    expect(arg.location).toBe("47.20114,10.11660");
    expect(arg.text).toBe("Stroudsburg Pennsylvania and the Pocono Mountains region.");
    expect(arg.attachments).toEqual([
      { kind: "image", rel: "../Photos/sketch.png", filename: "sketch.png" },
    ]);
    // The fields to carry come from the repaired note; the conflict guard
    // compares against the bytes actually on disk, or it reports a phantom
    // conflict and the repair never lands.
    expect(extractFrontmatterField(arg.preserveFrontmatterFrom ?? "", "status")).toBe("pending-enrich");
    expect(arg.expectedContent).toBe(V011_PENDING_WITH_PHOTO);
  });

  it("finishes the no-tags variant — just the embed on top", async () => {
    const embedOnTop = `![](../Photos/sketch.png)\n\n${PENDING}`;
    mockReadNote.mockResolvedValue(embedOnTop);
    const out = await finishPendingEnrichment({ body: embedOnTop, filepath: "f.md" });
    expect(out.kind).toBe("updated");
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.tags).toEqual(["travel"]);
    expect(arg.text).toBe("Stroudsburg Pennsylvania and the Pocono Mountains region.");
    expect(arg.expectedContent).toBe(embedOnTop);
  });

  it("re-enriches with the note's tags and location", async () => {
    const enrichedV011 = `---\ntags: [travel]\nlocation: 47.20114,10.11660\n---\n![](../Photos/sketch.png)\n\n${ENRICHED.replace("tags: [travel]\nlocation: 47.20114,10.11660\n", "")}`;
    mockReadNote.mockResolvedValue(enrichedV011);
    await reEnrichNoteInPlace({ body: enrichedV011, filepath: "f.md", mode: "idea" });
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.tags).toEqual(["travel"]);
    expect(arg.location).toBe("47.20114,10.11660");
    expect(arg.text).toBe("Stroudsburg Pennsylvania and the Pocono Mountains region.");
    expect(arg.expectedContent).toBe(enrichedV011);
  });
});

describe("finishPendingEnrichment", () => {
  it("passes the detail route's frozen vault context to deferred enrichment", async () => {
    const vaultContext = { profileId: "a", rootUri: "file:///vault-a" };
    await finishPendingEnrichment({ body: PENDING, filepath: "f.md", vaultContext });
    expect(mockEnrich.mock.calls[0][0].vaultContext).toEqual(vaultContext);
  });

  it("enriches the raw text and returns the new markdown", async () => {
    const out = await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(out).toEqual({ kind: "updated", markdown: "# Enriched\n\nbody\n" });
    // The user's raw text is what goes to the model — not the frontmatter.
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.text).toBe("Stroudsburg Pennsylvania and the Pocono Mountains region.");
    expect(arg.text).not.toContain("status:");
  });

  it("preserves the tags and location the user set at capture", async () => {
    await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.tags).toEqual(["travel"]);
    expect(arg.location).toBe("47.20114,10.11660");
  });

  it("preserves the attachments the raw note already embeds", async () => {
    // A save-first raw note embeds its binaries before enrichment runs, so the
    // enriched overwrite has to be handed them back or they are dropped.
    const pendingWithImage = PENDING.replace(
      "Stroudsburg",
      "![](../Photos/sketch.png)\n\nStroudsburg",
    );
    mockReadNote.mockResolvedValue(pendingWithImage);
    await finishPendingEnrichment({ body: pendingWithImage, filepath: "f.md" });
    expect(mockEnrich.mock.calls[0][0].attachments).toEqual([
      { kind: "image", rel: "../Photos/sketch.png", filename: "sketch.png" },
    ]);
  });

  it("shows the model the raw text without the attachment lines it re-injects", async () => {
    const pendingWithAttachments =
      PENDING.replace("Stroudsburg", "![](../Photos/sketch.png)\n\nStroudsburg") +
      "\n## Files\n\n[spec.pdf](../Files/spec.pdf)\n";
    mockReadNote.mockResolvedValue(pendingWithAttachments);
    await finishPendingEnrichment({ body: pendingWithAttachments, filepath: "f.md" });
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.text).toBe("Stroudsburg Pennsylvania and the Pocono Mountains region.");
    expect(arg.attachments).toHaveLength(2);
  });

  it("extracts complete spaced and parenthesized attachment paths", async () => {
    const pending = PENDING.replace("Stroudsburg", "![](<../Photos/a photo (1).jpg>)\n\nStroudsburg") +
      "\n## Files\n\n[a spec (final).pdf](<../Files/a spec (final).pdf>)\n";
    mockReadNote.mockResolvedValue(pending);
    await finishPendingEnrichment({ body: pending, filepath: "f.md", mode: "note" });
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.text).toBe("Stroudsburg Pennsylvania and the Pocono Mountains region.");
    expect(arg.attachments).toEqual([
      { kind: "image", rel: "../Photos/a photo (1).jpg", filename: "a photo (1).jpg" },
      { kind: "file", rel: "../Files/a spec (final).pdf", filename: "a spec (final).pdf" },
    ]);
  });

  it("keeps authored Files prose in Note model input and line guard", async () => {
    const pending = PENDING + "\n## Files\n\nKeep the paper originals.\n\n[spec.pdf](../Files/spec.pdf)\n";
    mockReadNote.mockResolvedValue(pending);
    await finishPendingEnrichment({ body: pending, filepath: "f.md", mode: "note" });
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.text).toContain("Keep the paper originals.");
    expect(arg.attachments).toEqual([{ kind: "file", rel: "../Files/spec.pdf", filename: "spec.pdf" }]);
    expect(keepsUserLines(arg.text, arg.text)).toBe(true);
    expect(keepsUserLines(arg.text, "Stroudsburg Pennsylvania and the Pocono Mountains region.")).toBe(false);
  });

  it("refuses a pending note whose body is nothing but attachments", async () => {
    const onlyPhoto = PENDING.replace(
      "Stroudsburg Pennsylvania and the Pocono Mountains region.\n",
      "![](../Photos/sketch.png)\n",
    );
    mockReadNote.mockResolvedValue(onlyPhoto);
    const out = await finishPendingEnrichment({ body: onlyPhoto, filepath: "f.md" });
    expect(out).toEqual({ kind: "failed", reason: "This note has no text to enrich." });
    expect(mockEnrich).not.toHaveBeenCalled();
  });

  it("captures the mtime baseline BEFORE the model call", async () => {
    // Same ordering enhanceProse.ts uses: a baseline taken after the call would
    // match whatever a mid-flight edit produced, making the guard useless.
    const order: string[] = [];
    mockMtime.mockImplementation(async () => {
      order.push("mtime");
      return 1000;
    });
    mockEnrich.mockImplementation(async () => {
      order.push("enrich");
      return { kind: "updated", markdown: "x" };
    });
    await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(order).toEqual(["mtime", "enrich"]);
  });

  it("hands the on-disk note to both in-place paths so their frontmatter survives", async () => {
    // The prompts are fed the BODY only, so every frontmatter field (a Person
    // note's email/phone/company, an Idea's hand-added field) is invisible to
    // the model and comes back missing unless the source note goes along.
    const onDisk = ENRICHED.replace("---\n", "---\nemail: ada@example.com\n");
    mockReadNote.mockResolvedValue(onDisk);
    await reEnrichNoteInPlace({ body: ENRICHED, filepath: "p.md", mode: "person" });
    expect(mockPerson.mock.calls[0][0].preserveFrontmatterFrom).toBe(onDisk);
    await reEnrichNoteInPlace({ body: ENRICHED, filepath: "f.md", mode: "idea" });
    expect(mockEnrich.mock.calls[0][0].preserveFrontmatterFrom).toBe(onDisk);
  });

  it("prefers the file's CURRENT content over the caller's snapshot", async () => {
    mockReadNote.mockResolvedValue(
      PENDING.replace("Stroudsburg Pennsylvania", "EDITED ON DISK"),
    );
    await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(mockEnrich.mock.calls[0][0].text).toContain("EDITED ON DISK");
  });

  it("refuses a note that is not awaiting enrichment", async () => {
    mockReadNote.mockResolvedValue("---\nstatus: seedling\n---\nbody");
    const out = await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(out.kind).toBe("failed");
    expect(mockEnrich).not.toHaveBeenCalled();
  });

  it("surfaces a mid-flight conflict as a reason rather than clobbering", async () => {
    // This is the exact state the feature exists for: the queued drain already
    // conflicted once and dropped its row. A second conflict must not overwrite.
    mockEnrich.mockResolvedValue({ kind: "conflict" });
    const out = await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.reason).toMatch(/changed while/i);
  });

  it("never throws — a failed enrichment comes back as a reason", async () => {
    mockEnrich.mockResolvedValue({ kind: "failed", transient: true, reason: "network down" });
    const out = await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(out).toEqual({ kind: "failed", reason: "network down" });
  });

  it("never throws when the mtime read itself blows up", async () => {
    mockMtime.mockRejectedValue(new Error("SAF exploded"));
    const out = await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(out.kind).toBe("failed");
  });

  it("refuses a pending note whose body is empty", async () => {
    mockReadNote.mockResolvedValue("---\nstatus: pending-enrich\n---\n\n");
    const out = await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(out.kind).toBe("failed");
    expect(mockEnrich).not.toHaveBeenCalled();
  });
});

const ENRICHED = `---
created: 2026-08-08T13:54:22.852Z
status: seedling
tags: [travel]
location: 47.20114,10.11660
---
Stroudsburg Pennsylvania and the Pocono Mountains region.
`;

/** Same note, plus the two embed shapes injectAttachments emits: an image
 * under the H1 and a `## Files` link. */
const WITH_ATTACHMENTS = `---
created: 2026-08-08T13:54:22.852Z
status: seedling
tags: [travel]
location: 47.20114,10.11660
---
# Pocono notes

![](../Photos/sketch.png)

Stroudsburg Pennsylvania and the Pocono Mountains region.

## Files

[spec.pdf](../Files/spec.pdf)
`;

describe("isReEnrichableMode", () => {
  it("accepts the one-note-per-file text modes", () => {
    expect(isReEnrichableMode("idea")).toBe(true);
    expect(isReEnrichableMode("person")).toBe(true);
  });

  it("rejects journal — its day file holds many entries, not one note", () => {
    expect(isReEnrichableMode("journal")).toBe(false);
  });

  it("rejects the binary-backed modes, which reprocess via their own paths", () => {
    expect(isReEnrichableMode("photo")).toBe(false);
    expect(isReEnrichableMode("audio")).toBe(false);
  });
});

describe("reEnrichNoteInPlace", () => {
  it("threads the frozen context to Person re-enrichment", async () => {
    const vaultContext = { profileId: "a", rootUri: "file:///vault-a" };
    await reEnrichNoteInPlace({
      body: ENRICHED,
      filepath: "p.md",
      mode: "person",
      vaultContext,
    });
    expect(mockPerson.mock.calls[0][0].vaultContext).toEqual(vaultContext);
  });

  beforeEach(() => {
    mockReadNote.mockResolvedValue(ENRICHED);
  });

  it("re-enriches an already-enriched Idea — no pending gate", async () => {
    // finishPendingEnrichment refuses this exact note; this function must not.
    const out = await reEnrichNoteInPlace({ body: ENRICHED, filepath: "f.md", mode: "idea" });
    expect(out).toEqual({ kind: "updated", markdown: "# Enriched\n\nbody\n" });
    const arg = mockEnrich.mock.calls[0][0];
    expect(arg.text).toBe("Stroudsburg Pennsylvania and the Pocono Mountains region.");
    expect(arg.tags).toEqual(["travel"]);
    expect(arg.location).toBe("47.20114,10.11660");
  });

  it("refuses a journal note without reading or writing anything", async () => {
    // A day file holds many `## HH:MM` entries; a whole-file overwrite would
    // collapse them into one enrichment of the concatenated text.
    const out = await reEnrichNoteInPlace({ body: ENRICHED, filepath: "j.md", mode: "journal" });
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.reason).toMatch(/whole day's entries/i);
    expect(mockMtime).not.toHaveBeenCalled();
    expect(mockEnrich).not.toHaveBeenCalled();
    expect(mockPerson).not.toHaveBeenCalled();
  });

  it("dispatches a person note to enrichPersonInPlace", async () => {
    const out = await reEnrichNoteInPlace({ body: ENRICHED, filepath: "p.md", mode: "person" });
    expect(out).toEqual({ kind: "updated", markdown: "# Person\n" });
    expect(mockPerson).toHaveBeenCalledWith({
      filepath: "p.md",
      expectedMtime: 1000,
      expectedContent: ENRICHED,
      ocrResult: "Stroudsburg Pennsylvania and the Pocono Mountains region.",
      context: "",
      preserveFrontmatterFrom: ENRICHED,
      tags: ["travel"],
      location: "47.20114,10.11660",
      attachments: [],
    });
    expect(mockEnrich).not.toHaveBeenCalled();
  });

  it("carries the note's existing attachments back into the Idea enrichment", async () => {
    // Regression: the enriched write replaces the whole file, so an attachment
    // not handed to applyEnrichedIdea is stripped from the note and its binary
    // is orphaned on disk. The body's embeds are the only record of them.
    mockReadNote.mockResolvedValue(WITH_ATTACHMENTS);
    await reEnrichNoteInPlace({ body: WITH_ATTACHMENTS, filepath: "f.md", mode: "idea" });
    expect(mockEnrich.mock.calls[0][0].attachments).toEqual([
      { kind: "image", rel: "../Photos/sketch.png", filename: "sketch.png" },
      { kind: "file", rel: "../Files/spec.pdf", filename: "spec.pdf" },
    ]);
  });

  it("shows the Idea prompt the note without its attachment lines", async () => {
    mockReadNote.mockResolvedValue(WITH_ATTACHMENTS);
    await reEnrichNoteInPlace({ body: WITH_ATTACHMENTS, filepath: "f.md", mode: "idea" });
    expect(mockEnrich.mock.calls[0][0].text).toBe(
      "# Pocono notes\n\nStroudsburg Pennsylvania and the Pocono Mountains region.",
    );
  });

  it("shows the Person prompt the note without its attachment lines", async () => {
    mockReadNote.mockResolvedValue(WITH_ATTACHMENTS);
    await reEnrichNoteInPlace({ body: WITH_ATTACHMENTS, filepath: "p.md", mode: "person" });
    expect(mockPerson.mock.calls[0][0].ocrResult).toBe(
      "# Pocono notes\n\nStroudsburg Pennsylvania and the Pocono Mountains region.",
    );
  });

  it("refuses a note whose body is nothing but attachments", async () => {
    const onlyPhoto = "---\nstatus: seedling\n---\n![](../Photos/sketch.png)\n";
    mockReadNote.mockResolvedValue(onlyPhoto);
    const out = await reEnrichNoteInPlace({ body: onlyPhoto, filepath: "f.md", mode: "idea" });
    expect(out).toEqual({ kind: "failed", reason: "This note has no text to enrich." });
    expect(mockEnrich).not.toHaveBeenCalled();
  });

  it("carries the note's existing attachments back into the Person enrichment", async () => {
    // A Person note's card photo lives in exactly such an embed.
    mockReadNote.mockResolvedValue(WITH_ATTACHMENTS);
    await reEnrichNoteInPlace({ body: WITH_ATTACHMENTS, filepath: "p.md", mode: "person" });
    expect(mockPerson.mock.calls[0][0].attachments).toEqual([
      { kind: "image", rel: "../Photos/sketch.png", filename: "sketch.png" },
      { kind: "file", rel: "../Files/spec.pdf", filename: "spec.pdf" },
    ]);
  });

  it("refuses an unsupported mode without touching the file", async () => {
    const out = await reEnrichNoteInPlace({ body: ENRICHED, filepath: "ph.md", mode: "photo" });
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.reason).toMatch(/cannot be re-enriched/i);
    expect(mockMtime).not.toHaveBeenCalled();
    expect(mockEnrich).not.toHaveBeenCalled();
  });

  it("captures the mtime baseline BEFORE the model call", async () => {
    const order: string[] = [];
    mockMtime.mockImplementation(async () => {
      order.push("mtime");
      return 1000;
    });
    mockPerson.mockImplementation(async () => {
      order.push("enrich");
      return { kind: "updated", markdown: "x" };
    });
    await reEnrichNoteInPlace({ body: ENRICHED, filepath: "p.md", mode: "person" });
    expect(order).toEqual(["mtime", "enrich"]);
  });

  it("prefers the file's CURRENT content over the caller's snapshot", async () => {
    mockReadNote.mockResolvedValue(ENRICHED.replace("Stroudsburg Pennsylvania", "EDITED ON DISK"));
    await reEnrichNoteInPlace({ body: ENRICHED, filepath: "f.md", mode: "idea" });
    expect(mockEnrich.mock.calls[0][0].text).toContain("EDITED ON DISK");
  });

  it("falls back to the caller's snapshot when the file is unreadable", async () => {
    mockReadNote.mockRejectedValue(new Error("gone"));
    const out = await reEnrichNoteInPlace({ body: ENRICHED, filepath: "f.md", mode: "idea" });
    expect(out.kind).toBe("updated");
    expect(mockEnrich.mock.calls[0][0].text).toContain("Stroudsburg Pennsylvania");
  });

  it("refuses a note whose body is empty", async () => {
    mockReadNote.mockResolvedValue("---\nstatus: seedling\n---\n\n");
    const out = await reEnrichNoteInPlace({ body: "", filepath: "f.md", mode: "idea" });
    expect(out.kind).toBe("failed");
    expect(mockEnrich).not.toHaveBeenCalled();
  });

  it("surfaces a mid-flight conflict as a reason rather than clobbering", async () => {
    mockPerson.mockResolvedValue({ kind: "conflict" });
    const out = await reEnrichNoteInPlace({ body: ENRICHED, filepath: "p.md", mode: "person" });
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.reason).toMatch(/changed while/i);
  });

  it("never throws — a failed enrichment comes back as a reason", async () => {
    mockPerson.mockResolvedValue({ kind: "failed", transient: true, reason: "network down" });
    const out = await reEnrichNoteInPlace({ body: ENRICHED, filepath: "p.md", mode: "person" });
    expect(out).toEqual({ kind: "failed", reason: "network down" });
  });

  it("never throws when the mtime read itself blows up", async () => {
    mockMtime.mockRejectedValue(new Error("SAF exploded"));
    const out = await reEnrichNoteInPlace({ body: ENRICHED, filepath: "f.md", mode: "idea" });
    expect(out.kind).toBe("failed");
  });
});

// ── note mode (note-capture-mode Task 7) ─────────────────────────────────────

const CAPTURED_NOTE = `---
created: 2026-09-27
tags: [note, errands]
---
# Weekend errands

- [ ] call the dentist
`;

const SYNTHESIS = `---
created: 2026-09-13
tags: [synthesis]
question: "what have I been thinking about"
---
# what have I been thinking about

You wrote about kites.
`;

describe("note mode", () => {
  it("treats a captured note as re-enrichable — one note per file, like idea", () => {
    expect(isReEnrichableMode("note")).toBe(true);
  });

  it("re-enriches a captured note through the note prompt, never the Person prompt", async () => {
    mockReadNote.mockResolvedValue(CAPTURED_NOTE);
    const out = await reEnrichNoteInPlace({ body: CAPTURED_NOTE, filepath: "n.md", mode: "note" });
    expect(out.kind).toBe("updated");
    expect(mockEnrich.mock.calls[0][0].mode).toBe("note");
    expect(mockEnrich.mock.calls[0][0].tags).toEqual(["note", "errands"]);
    expect(mockPerson).not.toHaveBeenCalled();
  });

  it("threads the frozen vault context into a note re-enrich", async () => {
    mockReadNote.mockResolvedValue(CAPTURED_NOTE);
    const vaultContext = { profileId: "a", rootUri: "file:///vault-a" };
    await reEnrichNoteInPlace({ body: CAPTURED_NOTE, filepath: "n.md", mode: "note", vaultContext });
    expect(mockEnrich.mock.calls[0][0].vaultContext).toEqual(vaultContext);
  });

  it("refuses a saved Ask answer AFTER reading the disk, even if the caller's snapshot looked like a note", async () => {
    // RecentDetail gates on isSynthesisNote(body), but body is "" until the
    // note loads; this is the backstop, and it reads the CURRENT file.
    mockReadNote.mockResolvedValue(SYNTHESIS);
    const out = await reEnrichNoteInPlace({ body: CAPTURED_NOTE, filepath: "s.md", mode: "note" });
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.reason).toMatch(/saved answer/i);
    expect(mockReadNote).toHaveBeenCalledWith("s.md");
    expect(mockEnrich).not.toHaveBeenCalled();
    expect(mockPerson).not.toHaveBeenCalled();
  });

  it("judges a Note reply against the same stripped text the model saw", async () => {
    // A note with a photo: the reply drops the embed, as a model told to
    // return the user's lines would. The guard must not fall back over that
    // (the embed is re-injected afterwards); judged against the unstripped
    // body, it did, and the capture lost its checkboxes.
    const withPhoto = CAPTURED_NOTE.replace(
      "# Weekend errands\n",
      "# Weekend errands\n\n![](../Photos/receipt.jpg)\n",
    );
    mockReadNote.mockResolvedValue(withPhoto);
    await reEnrichNoteInPlace({ body: withPhoto, filepath: "n.md", mode: "note" });
    const shown = mockEnrich.mock.calls[0][0].text;
    expect(shown).toBe("# Weekend errands\n\n- [ ] call the dentist");
    const reply = "---\ncreated: 2026-09-27\ntags: [errands]\n---\n# Weekend errands\n\n- [ ] call the dentist\n";
    expect(keepsUserLines(shown, reply)).toBe(true);
    expect(keepsUserLines(splitFrontmatter(withPhoto).body, reply)).toBe(false);
    expect(mockEnrich.mock.calls[0][0].attachments).toEqual([
      { kind: "image", rel: "../Photos/receipt.jpg", filename: "receipt.jpg" },
    ]);
  });

  it("finishes a pending Note with the note prompt", async () => {
    await finishPendingEnrichment({ body: PENDING, filepath: "f.md", mode: "note" });
    expect(mockEnrich.mock.calls[0][0].mode).toBe("note");
  });

  it("finishes a pending note with no mode as an idea, exactly as before", async () => {
    await finishPendingEnrichment({ body: PENDING, filepath: "f.md" });
    expect(mockEnrich.mock.calls[0][0].mode).toBe("idea");
  });
});

describe("finishPendingEnrichment — a raw Person note", () => {
  it("enriches through the Person prompt, never the Idea one", async () => {
    await finishPendingEnrichment({ body: PENDING, filepath: "People/jane.md", mode: "person" });
    expect(mockPerson).toHaveBeenCalledTimes(1);
    expect(mockEnrich).not.toHaveBeenCalled();
    const arg = mockPerson.mock.calls[0][0];
    // The body is the card text + context the user entered.
    expect(arg.ocrResult).toContain("Stroudsburg Pennsylvania");
    expect(arg.preserveFrontmatterFrom).toBe(PENDING);
    // The raw marker must not be carried onto the enriched note.
    expect(arg.neverPreserve).toEqual(["rev", "status"]);
    expect(arg.tags).toEqual(["travel"]);
    expect(arg.location).toBe("47.20114,10.11660");
  });

  it("returns the enriched markdown on success", async () => {
    const out = await finishPendingEnrichment({
      body: PENDING,
      filepath: "People/jane.md",
      mode: "person",
    });
    expect(out).toEqual({ kind: "updated", markdown: "# Person\n" });
  });

  it("still refuses a Person note that is not pending", async () => {
    mockReadNote.mockResolvedValue("---\nkind: person\n---\n# Jane\n");
    const out = await finishPendingEnrichment({
      body: "",
      filepath: "People/jane.md",
      mode: "person",
    });
    expect(out.kind).toBe("failed");
    expect(mockPerson).not.toHaveBeenCalled();
  });
});

//
// Pure selection + budget packing for the retrospective query. No filesystem,
// no network, no React Native — mirrors the purity of frontmatter.ts and
// checklist.ts so the whole selection path is fixture-testable.

/** Hard cap on notes sent in one question. */
export const MAX_NOTES = 12;
/** Per-note character cap, so one long note cannot consume the bundle. */
export const PER_NOTE_CHARS = 2000;
/** Total character budget. Binding constraint by construction
 * (MAX_NOTES * PER_NOTE_CHARS = 24000 > 16000). Conservative on purpose: a
 * local Relais model may have a small context window. Tune here, one place. */
export const TOTAL_BUDGET_CHARS = 16000;

/** A note eligible to feed the synthesis, as seen on the Search screen. */
export interface RetrievalCandidate {
  uri: string;
  title: string;
  /** From a Phase-2 body scan — evidence of a real body hit, so it ranks
   * above an indexed title/tag/excerpt match. */
  fromBodyMatch: boolean;
}

/** A note actually included in the bundle, after the budget bound. */
export interface SelectedNote {
  uri: string;
  title: string;
  body: string;
  /** True when `body` was cut at PER_NOTE_CHARS — surfaced in the prompt so
   * the model knows it is reasoning over a fragment. */
  truncated: boolean;
}

/** Body matches first, then indexed results in the order Search displays
 * them. Deduped by uri, first occurrence wins. Invents no ranking — that is
 * decision 2 in the PRD and the reason this feature stays small. */
export function orderCandidates(
  bodyMatches: readonly RetrievalCandidate[],
  indexed: readonly RetrievalCandidate[],
): RetrievalCandidate[] {
  const seen = new Set<string>();
  const out: RetrievalCandidate[] = [];
  for (const c of [...bodyMatches, ...indexed]) {
    if (seen.has(c.uri)) continue;
    seen.add(c.uri);
    out.push(c);
  }
  return out;
}

/** Cap the read set before any IO is spent. */
export function pickForRead(ordered: readonly RetrievalCandidate[]): RetrievalCandidate[] {
  return ordered.slice(0, MAX_NOTES);
}

/** Apply both character caps. A candidate whose body was not read (deleted
 * mid-scan, permission revoked) — or whose body is empty once stripped, as a
 * frontmatter-only note is — is skipped, matching buildNoteIndex and
 * searchNoteBodies. Skipping the empty ones is not just tidiness: a packed
 * note is counted in disclosureLine's "top N of M", so keeping one that
 * contributes nothing overstates what the answer was built from.
 * Stops at the first note that would exceed the total. */
export function packBodies(
  picked: readonly RetrievalCandidate[],
  bodies: ReadonlyMap<string, string>,
): SelectedNote[] {
  const out: SelectedNote[] = [];
  let used = 0;
  for (const c of picked) {
    const raw = bodies.get(c.uri);
    if (!raw?.trim()) continue;
    const truncated = raw.length > PER_NOTE_CHARS;
    const body = truncated ? raw.slice(0, PER_NOTE_CHARS) : raw;
    if (used + body.length > TOTAL_BUDGET_CHARS) break;
    used += body.length;
    out.push({ uri: c.uri, title: c.title, body, truncated });
  }
  return out;
}

/** One run of answer text. `linkUri` present ⇒ render as a tappable link. */
export interface AnswerSegment {
  /** Display text. Citation labels may be shortened for readable prose. */
  text: string;
  linkUri?: string;
  /** Full selected-note title, retained for assistive technology. */
  accessibilityLabel?: string;
}

const WIKILINK = /\[\[([^\]]+)\]\]/g;

const normalizeTitle = (s: string): string => s.trim().toLowerCase();

/** A citation is prose, not a Sources list: a whole-sentence note title must
 * not consume the line. The full title remains available to the resolver,
 * accessibility service, and saved Sources section. */
export const MAX_CITATION_LABEL_CHARS = 56;

const ZWJ = "\u200d";
const CLUSTER_CONTINUATION = /^[\p{M}\u200d\u{1F3FB}-\u{1F3FF}]$/u;

/**
 * Produce a compact inline citation label without changing its identity.
 * Prefer a word boundary, but never emit an empty label for a single long
 * Unicode token. Terminal sentence punctuation is presentation noise when the
 * surrounding generated sentence supplies its own punctuation.
 */
export function citationLabel(title: string, limit = MAX_CITATION_LABEL_CHARS): string {
  const withoutTerminalPunctuation = title.trim().replace(/[.!?…]+$/u, "").trimEnd();
  const display = withoutTerminalPunctuation || title.trim();
  // Count and cut by code point, never UTF-16 unit, so an astral character
  // (emoji, CJK extension) is never split into a lone surrogate.
  const cps = Array.from(display);
  if (cps.length <= limit) return display;

  const boundary = cps.lastIndexOf(" ", limit);
  let end = boundary > 0 ? boundary : limit;
  // Don't separate a base character from what attaches to it: combining
  // marks, variation selectors, skin-tone modifiers, and ZWJ sequences.
  while (end > 1 && (CLUSTER_CONTINUATION.test(cps[end]) || cps[end - 1] === ZWJ)) end--;
  return `${cps.slice(0, end).join("").trimEnd()}…`;
}

/**
 * Split an answer into renderable segments, linkifying `[[title]]` ONLY when
 * the title resolves to a note that was actually in the retrieval set.
 *
 * SECURITY: the model is told to cite only supplied notes; this enforces it.
 * An invented citation renders as its literal source text (brackets included)
 * rather than becoming a link to nothing — the user can see the model made
 * something up instead of tapping into a dead end.
 */
export function resolveCitations(
  answer: string,
  retrievalSet: readonly SelectedNote[],
): AnswerSegment[] {
  const byTitle = new Map(retrievalSet.map((n) => [normalizeTitle(n.title), n]));
  const out: AnswerSegment[] = [];
  let last = 0;
  for (const m of answer.matchAll(WIKILINK)) {
    const start = m.index ?? 0;
    const note = byTitle.get(normalizeTitle(m[1]));
    if (start > last) out.push({ text: answer.slice(last, start) });
    if (note) {
      out.push({
        text: citationLabel(note.title),
        linkUri: note.uri,
        accessibilityLabel: note.title,
      });
    }
    else out.push({ text: m[0] }); // inert: keep the literal [[…]]
    last = start + m[0].length;
  }
  if (last < answer.length) out.push({ text: answer.slice(last) });
  return out;
}

/** A block marker only counts at a line start AND only when followed by
 * whitespace — which is what keeps `---` (rule), `#tag`, and `*emphasis*` out
 * of its jaws. Indentation is captured separately so nested bullets keep their
 * shape. */
const LEADING_BLOCK_MARKER = /^([ \t]*)(#{1,6}[ \t]+|[-*][ \t]+)/;

/**
 * Flatten leading block markdown into something that reads correctly as plain
 * running text: headings lose their `#`s, `-`/`*` bullets become `• `, and
 * numbered lists are left exactly as they are (`1. ` already reads fine).
 *
 * This is the RENDER-side half of a two-layer guard. buildRetrospectivePrompt
 * forbids headings and lists outright, but a prompt is a request — an
 * instruction-following model mostly honors it, and this feature is explicitly
 * built to also run against a small local model (Relais), which sometimes
 * won't. AskScreen renders resolveCitations' flat segments as inline Text runs
 * with no block-level renderer, so an unhonored request puts a literal "## " on
 * the one screen whose entire value proposition is looking trustworthy.
 *
 * Display only — never apply this to what gets written to the vault. Obsidian
 * renders `- ` and `## ` natively, so flattening them into the saved note would
 * degrade the file the user keeps in exchange for nothing.
 */
export function normalizeLeadingMarkdown(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line.replace(LEADING_BLOCK_MARKER, (_match, indent: string, marker: string) =>
        marker[0] === "#" ? indent : `${indent}• `,
      ),
    )
    .join("\n");
}

/**
 * The disclosure the answer screen shows when it was built from fewer notes
 * than the user had on screen. Null when nothing was withheld.
 *
 * `sent` MUST be the packed count (packBodies' output), not the picked count:
 * packing drops notes that could not be read and stops at TOTAL_BUDGET_CHARS,
 * so 12 picked routinely becomes 9 sent. `total` is the deduped candidate
 * count (orderCandidates' output), not the raw list — otherwise a note that
 * matched both the body scan and the index is counted twice and the ratio
 * overstates what was withheld.
 *
 * A partial answer that does not admit its partiality is the specific failure
 * this feature has to avoid: the user cannot tell "your notes don't say much
 * about this" from "the 38 notes holding the answer were never read."
 */
export function disclosureLine(sent: number, total: number): string | null {
  if (sent >= total) return null;
  return `Synthesized from the top ${sent} of ${total} matches.`;
}

/**
 * Assemble the saved note. `today` is injected rather than read from the
 * clock so the test is deterministic — same reason prompts.ts's todayLocal
 * exists separately from its callers.
 */
export function buildSynthesisNote(
  question: string,
  answer: string,
  sources: readonly SelectedNote[],
  today: string,
): string {
  // Collapse embedded newlines/CR/tabs FIRST, before escaping. A raw newline
  // would otherwise land inside the frontmatter block as its own line (e.g.
  // "coffee\ntags: [injected]" would inject a second `tags:` field) and
  // would also break the single-line `# ` heading below. extractFrontmatterField
  // (frontmatter.ts) parses line-by-line and never unescapes, so encoding the
  // newline as literal "\n" text is not an option — it would read back as a
  // literal backslash-n, not a real line break.
  const oneLineQuestion = question.replace(/\s+/g, " ").trim();
  const safeQuestion = oneLineQuestion.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const sourceList = sources.map((s) => `- [[${s.title}]]`).join("\n");
  return [
    "---",
    `created: ${today}`,
    "tags: [synthesis]",
    `question: "${safeQuestion}"`,
    "---",
    `# ${oneLineQuestion}`,
    "",
    answer.trim(),
    "",
    "## Sources",
    "",
    sourceList,
    "",
  ].join("\n");
}

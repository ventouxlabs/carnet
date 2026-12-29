/**
 * Pure markdown helpers shared between mobile + desktop capture screens.
 * Environment-bound code (storage, networking) stays per-platform; this is
 * just string parsing.
 */

import type { IdeaStatus } from "./types";

export const IDEA_STATUSES: readonly IdeaStatus[] = [
  "seedling",
  "developing",
  "mature",
];

/**
 * Parse the `status:` frontmatter field. Tolerates optional double or single
 * quotes around the value (Claude sometimes adds them defensively even though
 * the prompt template doesn't).
 */
export function parseStatusFromMarkdown(markdown: string): IdeaStatus | null {
  const match = markdown.match(/^status:\s*['"]?(\w+)['"]?/m);
  const value = match?.[1];
  if (value === "seedling" || value === "developing" || value === "mature") {
    return value;
  }
  return null;
}

/** An opening `---` line through its closing `---` line, plus blank lines after. */
const FRONTMATTER_BLOCK = /^---\r?\n(?:[\s\S]*?\r?\n)??---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/;

/** Remove embeds (`![alt](target)`, `![[target]]`) and unwrap links to their words. */
export function unwrapLinks(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1");
}

/**
 * Drop inline formatting marks, keeping the words a reader would see. Code spans
 * are set aside first so their contents (`__init__`) are left alone, and
 * underscores count only at word edges so file_names and URLs survive.
 */
export function stripInline(text: string): string {
  const code: string[] = [];
  return text
    .replace(/`([^`]+)`/g, (_, inner: string) => `\u0000${code.push(inner) - 1}\u0000`)
    .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, "$1")
    .replace(/~~(\S(?:.*?\S)?)~~/g, "$1")
    .replace(/(^|[\s(])\*([^\s*](?:[^*]*[^\s*])?)\*(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/(^|[\s(])_([^\s_](?:[^_]*[^\s_])?)_(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/\u0000(\d+)\u0000/g, (_, n: string) => code[Number(n)] ?? "");
}

const plainTitle = (line: string): string => stripInline(unwrapLinks(line)).trim();

/**
 * Derive a short title from a captured note's markdown. A leading frontmatter
 * block is skipped, so a raw note with no H1 is never titled "---". Prefers the
 * first H1; otherwise returns the FIRST body line truncated to 60 chars — which is `""` when
 * the body is empty or begins with a blank line.
 *
 * Returning `""` there is deliberate and load-bearing, not a gap: callers chain
 * a better fallback off the falsy value rather than accepting a placeholder
 * from here — `deriveTitle(body).trim() || stem` in `karakeepNoteExport`,
 * `deriveTitle(text) || "Idea"` in `notificationQuickIdea`. Substituting
 * something truthy here silently steals those fallbacks.
 */
export function deriveTitle(markdown: string): string {
  const body = markdown.replace(FRONTMATTER_BLOCK, "");
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("# ")) {
      return plainTitle(line.slice(2));
    }
  }
  return plainTitle(body.split("\n", 1)[0] ?? "").slice(0, 60).trimEnd();
}

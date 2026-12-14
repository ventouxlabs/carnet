/**
 * Dataview inline-query prefixes shared by the inline-span and code-block
 * sanitizer rules. `=` (DQL) and `$=` (DataviewJS) are ALWAYS included; custom
 * prefixes (Dataview lets a vault configure its own) only add to them.
 *
 * Matching is literal `startsWith` — no regex is ever built from user text.
 * Pure and total.
 */

/** Inserted before a live query so it no longer starts with a prefix. Lives
 * here (not in sanitizeInlineCode) so prefix validation can see it. */
export const INERT_MARKER = "inert: ";

export const DEFAULT_INLINE_QUERY_PREFIXES: readonly string[] = ["=", "$="];

export const MAX_PREFIX_LENGTH = 8;

export interface SanitizeOptions {
  /** Extra Dataview inline-query prefixes; invalid entries are dropped. */
  inlineQueryPrefixes?: readonly string[];
}

function isValidPrefix(prefix: unknown): prefix is string {
  if (typeof prefix !== "string") return false;
  if (prefix.trim() === "" || prefix.length > MAX_PREFIX_LENGTH) return false;
  if (/\s/.test(prefix) || prefix.includes("`")) return false;
  // The marker must break the match, or a second pass would not be a no-op.
  return !INERT_MARKER.startsWith(prefix);
}

/** The valid, de-duplicated custom prefixes of an untrusted value (a persisted
 * blob, an imported file, a form field). Never throws; non-arrays give []. */
export function sanitizeCustomPrefixes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isValidPrefix))];
}

/** Defaults first, then the valid, de-duplicated custom prefixes. */
export function resolveInlineQueryPrefixes(options?: SanitizeOptions): readonly string[] {
  const custom = options?.inlineQueryPrefixes;
  if (!Array.isArray(custom) || custom.length === 0) return DEFAULT_INLINE_QUERY_PREFIXES;
  const all = new Set<string>(DEFAULT_INLINE_QUERY_PREFIXES);
  for (const p of custom) if (isValidPrefix(p)) all.add(p);
  return [...all];
}

/** True when `text`, ignoring leading whitespace, starts with any prefix. */
export function startsWithQueryPrefix(text: string, prefixes: readonly string[]): boolean {
  const trimmed = text.trimStart();
  return prefixes.some((p) => trimmed.startsWith(p));
}

import type { CaptureMode } from "./storage";

/** Named starting points other screens can hand to Search via the `preset`
 * route param (e.g. a Home "Journal" shortcut chip). */
export type SearchPreset = "journal";

export interface SearchPresetFilters {
  mode: CaptureMode | null;
  query: string;
}

/** Filters a preset applies on arrival. Unknown values (a stale deep link)
 * resolve to null so Search just opens unfiltered. */
export function presetFilters(preset: unknown): SearchPresetFilters | null {
  if (preset === "journal") return { mode: "journal", query: "" };
  return null;
}

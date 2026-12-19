import { describe, expect, it } from "vitest";
import { presetFilters } from "./searchPreset";
import { askSubtitle, bodyMatchesHeading, resultsHeading, searchEmptyMessage } from "./searchCopy";
import { formatUpdatedLabel } from "./refreshLabel";

describe("presetFilters", () => {
  it("maps journal to the journal mode", () => {
    expect(presetFilters("journal")).toEqual({ mode: "journal", query: "" });
  });
  it("ignores unknown presets", () => {
    expect(presetFilters("nope")).toBeNull();
    expect(presetFilters(undefined)).toBeNull();
  });
});

describe("search copy", () => {
  it("covers the empty states", () => {
    expect(searchEmptyMessage({ hasQuery: true, hasFilters: false })).toMatch(/Search inside notes/);
    expect(searchEmptyMessage({ hasQuery: false, hasFilters: true })).toMatch(/filters/);
    expect(searchEmptyMessage({ hasQuery: false, hasFilters: false })).toMatch(/No notes yet/);
  });
  it("builds headings and the Ask subtitle", () => {
    expect(resultsHeading(1, false)).toBe("1 note");
    expect(resultsHeading(4, true)).toBe("Matching titles and tags (4)");
    expect(bodyMatchesHeading(2)).toBe("Found inside notes (2)");
    expect(askSubtitle(1)).toMatch(/this note/);
    expect(askSubtitle(3)).toMatch(/these 3 notes/);
  });
});

describe("formatUpdatedLabel", () => {
  it("formats local HH:mm and hides when unknown", () => {
    const d = new Date(2026, 0, 2, 7, 5);
    expect(formatUpdatedLabel(d.getTime())).toBe("Updated 07:05");
    expect(formatUpdatedLabel(null)).toBeNull();
    expect(formatUpdatedLabel(0)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { defaultTodoViewPreferences } from "./todoView";
import { countTodosByStatus, hasNarrowingFilters, todoEmptyMessage, todoModeLabel } from "./todoCopy";
import type { NoteIndex } from "./vault";

const index: NoteIndex = {
  builtAt: 1,
  notes: [
    { uri: "a", subdir: "Ideas", title: "A", createdOrDate: 1, tags: ["x"], mode: "idea", excerpt: "",
      todos: [{ text: "one", checked: false }, { text: "two", checked: true }] },
    { uri: "b", subdir: "People", title: "B", createdOrDate: 2, tags: [], mode: "person", excerpt: "",
      todos: [{ text: "three", checked: false }] },
  ],
};

describe("todoCopy", () => {
  it("uses Contact for person", () => {
    expect(todoModeLabel("person")).toBe("Contact");
  });
  it("counts per status, ignoring the status filter", () => {
    expect(countTodosByStatus(index, defaultTodoViewPreferences())).toEqual({ open: 2, completed: 1, all: 3 });
    expect(countTodosByStatus(index, { ...defaultTodoViewPreferences(), modes: ["idea"] }))
      .toEqual({ open: 1, completed: 1, all: 2 });
  });
  it("picks empty messages", () => {
    const v = defaultTodoViewPreferences();
    expect(todoEmptyMessage(0, v)).toMatch(/No tasks yet/);
    expect(todoEmptyMessage(3, { ...v, query: "z" })).toMatch(/search/);
    expect(todoEmptyMessage(3, v)).toMatch(/All done/);
  });
  it("only counts query/mode/tag as narrowing", () => {
    expect(hasNarrowingFilters(defaultTodoViewPreferences())).toBe(false);
    expect(hasNarrowingFilters({ ...defaultTodoViewPreferences(), tags: ["x"] })).toBe(true);
  });
});

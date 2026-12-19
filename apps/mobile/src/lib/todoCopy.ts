import type { CaptureMode } from "./storage";
import type { TodoViewPreferences } from "./todoView";
import type { AggregatedTodo, NoteIndex } from "./vault";
import { normalizeTag } from "./frontmatter";

/** Plain labels for the mode filter chips ("person" notes are Contacts
 * everywhere else in the app). */
export function todoModeLabel(mode: CaptureMode): string {
  switch (mode) {
    case "idea": return "Idea";
    case "note": return "Note";
    case "journal": return "Journal";
    case "person": return "Contact";
    case "photo": return "Photo";
    case "audio": return "Audio";
    default: return mode;
  }
}

/** True when anything other than the default view is applied. */
export function hasActiveTodoFilters(view: TodoViewPreferences): boolean {
  return view.query.trim().length > 0 || view.status !== "open" ||
    view.modes.length > 0 || view.tags.length > 0 || view.sort !== "newest" || view.groupBySource;
}

/** Filters (not status) hide todos — drives the empty-state "Reset view". */
export function hasNarrowingFilters(view: TodoViewPreferences): boolean {
  return view.query.trim().length > 0 || view.modes.length > 0 || view.tags.length > 0;
}

export function todoEmptyMessage(totalTodos: number, view: TodoViewPreferences): string {
  if (totalTodos === 0) return 'No tasks yet. Start a line with "- [ ]" in any note to add one.';
  if (view.query.trim()) return "No tasks match your search.";
  if (view.modes.length || view.tags.length) return "No tasks match these filters.";
  if (view.status === "completed") return "Nothing completed yet.";
  return "All done — no open tasks.";
}

export interface TodoStatusCounts { open: number; completed: number; all: number }

/** Counts per status segment, honouring mode/tag/query filters but not status. */
export function countTodosByStatus(index: NoteIndex, view: TodoViewPreferences): TodoStatusCounts {
  const query = view.query.trim().toLowerCase();
  const tags = new Set(view.tags.map(normalizeTag).filter(Boolean));
  let open = 0;
  let completed = 0;
  for (const note of index.notes) {
    if (view.modes.length && !view.modes.includes(note.mode)) continue;
    if (tags.size && !note.tags.some((tag) => tags.has(normalizeTag(tag)))) continue;
    for (const line of note.todos ?? []) {
      if (query && !line.text.toLowerCase().includes(query) && !note.title.toLowerCase().includes(query)) continue;
      if (line.checked) completed++; else open++;
    }
  }
  return { open, completed, all: open + completed };
}

export function toggleSnackbarMessage(todo: AggregatedTodo): string {
  // `todo.checked` is the pre-toggle state.
  return todo.checked ? "Marked as not done" : "Marked as done";
}

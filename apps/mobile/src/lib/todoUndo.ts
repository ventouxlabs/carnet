import { updateNoteIfUnchanged } from "./writer";

export type TodoUndoResult = "restored" | "changed" | "failed";

/** Put a note back exactly as it was before a checkbox toggle. Goes through
 * the normal vault write path and only writes if the file still holds what the
 * toggle produced (`after`), so an edit that synced in meanwhile is never
 * overwritten. */
export async function undoTodoToggle(
  uri: string,
  before: string,
  after: string,
): Promise<TodoUndoResult> {
  try {
    const res = await updateNoteIfUnchanged(uri, before, null, after);
    return res.ok ? "restored" : "changed";
  } catch {
    return "failed";
  }
}

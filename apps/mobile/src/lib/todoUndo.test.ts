import { describe, expect, it, vi } from "vitest";

const guarded = vi.hoisted(() => vi.fn());
vi.mock("./writer", () => ({ updateNoteIfUnchanged: guarded }));
import { undoTodoToggle } from "./todoUndo";

describe("undoTodoToggle", () => {
  it("writes the exact prior content, guarded on the post-toggle content", async () => {
    guarded.mockResolvedValueOnce({ ok: true });
    const before = "# A\r\n\r\n- [ ] x  \n";
    expect(await undoTodoToggle("u", before, "# A\r\n\r\n- [x] x  \n")).toBe("restored");
    expect(guarded).toHaveBeenCalledWith("u", before, null, "# A\r\n\r\n- [x] x  \n");
  });
  it("reports changed when the file moved on", async () => {
    guarded.mockResolvedValueOnce({ ok: false, reason: "conflict" });
    expect(await undoTodoToggle("u", "a", "b")).toBe("changed");
  });
  it("reports failed on a write error", async () => {
    guarded.mockRejectedValueOnce(new Error("boom"));
    expect(await undoTodoToggle("u", "a", "b")).toBe("failed");
  });
});

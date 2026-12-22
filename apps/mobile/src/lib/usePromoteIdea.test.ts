// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./dispatcher", () => ({ promoteIdea: vi.fn() }));
vi.mock("./promoteIdeaOnDisk", () => ({ promoteIdeaOnDisk: vi.fn() }));
vi.mock("./writer", () => ({ slugify: vi.fn() }));

import { promoteIdea } from "./dispatcher";
import { promoteIdeaOnDisk } from "./promoteIdeaOnDisk";
import { slugify } from "./writer";
import { usePromoteIdea, type PromoteIdeaDeps } from "./usePromoteIdea";

function setup(over: Partial<PromoteIdeaDeps> = {}) {
  const deps: PromoteIdeaDeps = {
    currentStatus: "seedling",
    pendingIdea: { slug: "old", markdown: "# Old\n", model: "m" },
    setPendingIdea: vi.fn(),
    response: null,
    setResponse: vi.fn(),
    setOmniModel: vi.fn(),
    setError: vi.fn(),
    savedFilepath: null,
    ...over,
  };
  return { deps, ...renderHook(() => usePromoteIdea(deps)) };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(slugify).mockImplementation((s) => s.toLowerCase());
  vi.mocked(promoteIdea).mockResolvedValue({ markdown: "# New\n", model: "m2" } as never);
});

describe("usePromoteIdea", () => {
  it("replaces the preview with the promoted markdown", async () => {
    const { result, deps } = setup();
    await act(() => result.current.promote("developing"));
    expect(promoteIdea).toHaveBeenCalledWith("# Old\n", "developing");
    expect(deps.setPendingIdea).toHaveBeenCalledWith({ slug: "new", markdown: "# New\n", model: "m2" });
    expect(promoteIdeaOnDisk).not.toHaveBeenCalled();
    expect(result.current.promoting).toBe(false);
  });

  it("does nothing for the current status", async () => {
    const { result } = setup();
    await act(() => result.current.promote("seedling"));
    expect(promoteIdea).not.toHaveBeenCalled();
  });

  it("reports a conflict with the file on disk", async () => {
    vi.mocked(promoteIdeaOnDisk).mockResolvedValue({ conflict: true } as never);
    const { result, deps } = setup({ savedFilepath: "f.md" });
    await act(() => result.current.promote("developing"));
    expect(deps.setError).toHaveBeenLastCalledWith(expect.stringContaining("changed on disk"));
  });

  it("surfaces a failure and stops promoting", async () => {
    vi.mocked(promoteIdea).mockRejectedValue(new Error("boom"));
    const { result, deps } = setup();
    await act(() => result.current.promote("developing"));
    expect(deps.setError).toHaveBeenLastCalledWith("boom");
    expect(result.current.promoting).toBe(false);
  });
});

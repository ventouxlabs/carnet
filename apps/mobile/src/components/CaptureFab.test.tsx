// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";

import { carnetLight } from "../lib/theme";

vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("../lib/fabHint", () => ({
  shouldShowFabHint: vi.fn(async () => true),
  dismissFabHint: vi.fn(async () => {}),
}));

vi.mock("../lib/useAiEnabled", () => ({ useAiEnabled: () => true }));

import { CaptureFab } from "./CaptureFab";
import { dismissFabHint, shouldShowFabHint } from "../lib/fabHint";

function renderFab(onCapture = vi.fn()) {
  render(
    <PaperProvider theme={carnetLight}>
      <CaptureFab onCapture={onCapture} />
    </PaperProvider>,
  );
  return onCapture;
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("CaptureFab", () => {
  it("labels the FAB and the labelled More chip", async () => {
    renderFab();
    expect(await screen.findByText("New idea")).toBeTruthy();
    expect(screen.getByText("More")).toBeTruthy();
  });

  it("shows the Hold-for-more hint once, and persists dismissal on first use", async () => {
    const onCapture = renderFab();
    expect(await screen.findByText("Hold for more")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Capture an idea (long-press for more modes)"));
    expect(onCapture).toHaveBeenCalledWith({ kind: "capture", mode: "idea" });
    expect(dismissFabHint).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Hold for more")).toBeNull();
  });

  it("stays hidden once dismissed", async () => {
    vi.mocked(shouldShowFabHint).mockResolvedValueOnce(false);
    renderFab();
    await waitFor(() => expect(shouldShowFabHint).toHaveBeenCalled());
    expect(screen.queryByText("Hold for more")).toBeNull();
  });
});

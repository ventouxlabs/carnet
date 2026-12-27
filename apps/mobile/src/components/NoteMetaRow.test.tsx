// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";

import { carnetLight } from "../lib/theme";
import { NoteMetaRow } from "./NoteMetaRow";

// The switch reader pulls in native settings storage; answer from the signal.
vi.mock("../lib/aiEnabled", async () => {
  const { lastKnownAiEnabled } = await import("../lib/aiEnabledSignal");
  return { isAiEnabled: async () => lastKnownAiEnabled() };
});

afterEach(cleanup);

describe("NoteMetaRow", () => {
  it("centres the untappable chips on the same line as the tappable tag chips", () => {
    render(
      <PaperProvider theme={carnetLight}>
        <NoteMetaRow
          theme={carnetLight}
          mode="idea"
          tags={["sports"]}
          location={null}
          pendingEnrich
          fallbackProviderId="local"
          capturedAt="today"
          onTagPress={vi.fn()}
          onLocationPress={vi.fn()}
        />
      </PaperProvider>,
    );
    for (const label of ["Idea", "pending", "via local"]) {
      const pill = screen.getByText(label).parentElement!;
      expect(getComputedStyle(pill).alignSelf).toBe("center");
    }
  });
});

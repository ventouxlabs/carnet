// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";

import { carnetLight } from "../lib/theme";

vi.mock("../voice/VoiceButton", () => ({ VoiceButton: () => null }));
type ScanCallback = (result: { text: string; ocr: { kind: "ok" } }) => void;
const scanCallbacks: ScanCallback[] = [];
vi.mock("./CardScannerModal", () => ({
  CardScannerModal: ({ onResult }: { onResult: ScanCallback }) => {
    scanCallbacks.push(onResult);
    return null;
  },
}));
// Reaches the LLM client and Expo native modules; only its hint is used here.
vi.mock("../lib/useAiEnabled", () => ({ useAiEnabled: () => true }));
vi.mock("../lib/cardScanOutcome", () => ({ cardScanHint: () => null }));

import { ModeInput } from "./CaptureModeInput";

afterEach(cleanup);

describe("ModeInput, Contact mode", () => {
  it("drops the keyboard focus when the card scanner opens", () => {
    render(
      <PaperProvider theme={carnetLight}>
        <ModeInput
          mode="person"
          text=""
          onTextChange={vi.fn()}
          transcript=""
          onTranscriptChange={vi.fn()}
          ocrText=""
          onOcrChange={vi.fn()}
        />
      </PaperProvider>,
    );
    const field = screen.getByPlaceholderText("Card text — scan or type");
    field.focus();
    expect(document.activeElement).toBe(field);

    fireEvent.click(screen.getByText("Scan card"));

    expect(document.activeElement).not.toBe(field);
  });

  it("adds a scan to card text that arrived while the card was being read", () => {
    scanCallbacks.length = 0;
    const onOcrChange = vi.fn();
    const view = (ocrText: string) => (
      <PaperProvider theme={carnetLight}>
        <ModeInput
          mode="person"
          text=""
          onTextChange={vi.fn()}
          transcript=""
          onTranscriptChange={vi.fn()}
          ocrText={ocrText}
          onOcrChange={onOcrChange}
        />
      </PaperProvider>
    );
    const { rerender } = render(view(""));
    const confirmed = scanCallbacks[scanCallbacks.length - 1];
    rerender(view("STORED CARD"));

    act(() => confirmed({ text: "NEW CARD", ocr: { kind: "ok" } }));

    expect(onOcrChange).toHaveBeenCalledWith("STORED CARD\nNEW CARD");
  });
});

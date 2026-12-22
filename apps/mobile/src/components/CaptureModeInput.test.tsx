// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PaperProvider } from "react-native-paper";

import { carnetLight } from "../lib/theme";

vi.mock("../voice/VoiceButton", () => ({ VoiceButton: () => null }));
vi.mock("./CardScannerModal", () => ({ CardScannerModal: () => null }));
// Reaches the LLM client and Expo native modules; only its hint is used here.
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
});

import { useEffect, useRef, useState, type Ref } from "react";
import { useAiEnabled } from "../lib/useAiEnabled";
import { Keyboard, StyleSheet, View } from "react-native";
import { Button, HelperText, TextInput } from "react-native-paper";

import { VoiceButton, type VoiceButtonHandle } from "../voice/VoiceButton";
import { CardScannerModal } from "./CardScannerModal";
import { cardScanHint } from "../lib/cardScanOutcome";
import type { CaptureMode } from "../lib/storage";
import { isSaveFirstTextMode } from "../lib/saveFirstRouting";
import { caretProps, MIN_TAP_TARGET, useCarnetTheme } from "../lib/theme";

interface ModeInputProps {
  mode: CaptureMode;
  text: string;
  onTextChange: (v: string) => void;
  transcript: string;
  onTranscriptChange: (v: string) => void;
  ocrText: string;
  onOcrChange: (v: string) => void;
  /** Forwarded to the Idea/Journal VoiceButton so the parent can stop+flush
   * dictation before opening the attachment picker. */
  voiceRef?: Ref<VoiceButtonHandle>;
}

/** The distraction-free writing surface for each capture mode. Pure
 * presentational: all state (text/transcript/ocr) is owned by CaptureScreen
 * and threaded in — this component only renders inputs and forwards changes. */
export function ModeInput({
  mode,
  text,
  onTextChange,
  transcript,
  onTranscriptChange,
  ocrText,
  onOcrChange,
  voiceRef,
}: ModeInputProps) {
  const theme = useCarnetTheme();
  if (isSaveFirstTextMode(mode)) {
    return (
      <View style={styles.ideaBlock}>
        <View style={styles.voiceRow}>
          <VoiceButton
            ref={voiceRef}
            onTranscript={(t, isFinal) => {
              if (isFinal) {
                onTextChange(text ? `${text}\n${t}`.trim() : t);
              }
            }}
            idleHint="Tap to dictate"
          />
        </View>
        <TextInput
          {...caretProps(theme)}
          placeholder="What's on your mind?"
          mode="flat"
          multiline
          numberOfLines={8}
          value={text}
          onChangeText={onTextChange}
          autoFocus
          underlineColor="transparent"
          activeUnderlineColor="transparent"
          style={styles.fullBleedInput}
        />
      </View>
    );
  }
  if (mode === "journal") {
    return (
      <View style={styles.journalBlock}>
        <View style={styles.voiceRow}>
          <VoiceButton
            ref={voiceRef}
            onTranscript={(t, isFinal) => {
              if (isFinal) {
                onTranscriptChange(
                  transcript ? `${transcript}\n${t}`.trim() : t,
                );
              }
            }}
            idleHint="Tap to dictate"
          />
        </View>
        <TextInput
          {...caretProps(theme)}
          placeholder="Transcript — speak or type"
          mode="flat"
          multiline
          numberOfLines={6}
          value={transcript}
          onChangeText={onTranscriptChange}
          autoFocus
          underlineColor="transparent"
          activeUnderlineColor="transparent"
          style={styles.fullBleedInput}
        />
        <TextInput
          {...caretProps(theme)}
          placeholder="Additional notes"
          mode="flat"
          multiline
          numberOfLines={3}
          value={text}
          onChangeText={onTextChange}
          underlineColor="transparent"
          activeUnderlineColor="transparent"
          style={styles.fullBleedInputSecondary}
        />
      </View>
    );
  }
  return (
    <PersonInput
      ocrText={ocrText}
      onOcrChange={onOcrChange}
      context={text}
      onContextChange={onTextChange}
    />
  );
}

interface PersonInputProps {
  ocrText: string;
  onOcrChange: (v: string) => void;
  context: string;
  onContextChange: (v: string) => void;
}

function PersonInput({
  ocrText,
  onOcrChange,
  context,
  onContextChange,
}: PersonInputProps) {
  const theme = useCarnetTheme();
  const [scannerVisible, setScannerVisible] = useState(false);
  const aiOn = useAiEnabled();
  const [hint, setHint] = useState<string | null>(null);
  // The scanner keeps the callback from when the scan was confirmed, and reading
  // a card takes seconds: append to the text as it is by then.
  const ocrTextRef = useRef(ocrText);
  useEffect(() => {
    ocrTextRef.current = ocrText;
  }, [ocrText]);

  const open = async () => {
    setHint(null);
    // The autofocused card field would leave the keyboard over Capture.
    Keyboard.dismiss();
    setScannerVisible(true);
  };

  return (
    <View style={styles.personBlock}>
      {/* Reading a card is a vision-model call. */}
      {aiOn ? (
        <Button icon="camera" mode="contained-tonal" onPress={open} contentStyle={styles.minTap}>
          Scan card
        </Button>
      ) : null}
      {hint && (
        <HelperText type="info" visible>
          {hint}
        </HelperText>
      )}
      <TextInput
        {...caretProps(theme)}
        placeholder={aiOn ? "Card text — scan or type" : "Card text"}
        mode="flat"
        multiline
        numberOfLines={4}
        value={ocrText}
        onChangeText={onOcrChange}
        autoFocus
        underlineColor="transparent"
        activeUnderlineColor="transparent"
        style={styles.fullBleedInput}
      />
      <View style={styles.voiceRow}>
        <VoiceButton
          onTranscript={(t, isFinal) => {
            if (isFinal) {
              onContextChange(context ? `${context}\n${t}`.trim() : t);
            }
          }}
          idleHint="Tap to dictate meeting context"
        />
      </View>
      <TextInput
        {...caretProps(theme)}
        placeholder="Meeting context"
        mode="flat"
        multiline
        numberOfLines={3}
        value={context}
        onChangeText={onContextChange}
        underlineColor="transparent"
        activeUnderlineColor="transparent"
        style={styles.fullBleedInputSecondary}
      />
      <CardScannerModal
        visible={scannerVisible}
        onResult={({ text, ocr }) => {
          const current = ocrTextRef.current;
          if (text) onOcrChange(current ? `${current}\n${text}`.trim() : text);
          // Restores the specific PR #29 diagnostic: a blank provider URL or
          // vision model now says so (and says the image survived), instead of
          // the generic "scan again to retry" that could never work.
          setHint(cardScanHint(ocr));
        }}
        onClose={() => setScannerVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Distraction-free writing surface: no card, no outline, no underline —
  // the text sits directly on the screen background.
  fullBleedInput: { backgroundColor: "transparent", fontSize: 18, paddingHorizontal: 0 },
  fullBleedInputSecondary: { backgroundColor: "transparent", paddingHorizontal: 0 },
  ideaBlock: { gap: 12 },
  journalBlock: { gap: 12 },
  voiceRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  personBlock: { gap: 12 },
  minTap: { minHeight: MIN_TAP_TARGET },
});

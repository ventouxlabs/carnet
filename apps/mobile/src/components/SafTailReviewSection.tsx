import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Button, Dialog, HelperText, Portal, Text } from "react-native-paper";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";

import type { RootStackParamList } from "../../App";
import { getSettings } from "../lib/settings";
import { useCarnetTheme } from "../lib/theme";
import {
  resolveNoteEntry,
  scanPossibleSafStaleTails,
  type PossibleSafTailCandidate,
  type PossibleSafTailScan,
} from "../lib/vault";
import { captureVaultContext, type VaultContext } from "../lib/vaultContext";
import { resolveContextRoot } from "../lib/vaultRoot";

function readSummary(scan: PossibleSafTailScan): string {
  const read = scan.scanned - scan.unreadable;
  return `${read} note${read === 1 ? "" : "s"} checked; ${scan.unreadable} skipped because they could not be read.`;
}

function resultSummary(scan: PossibleSafTailScan): string {
  if (scan.scanned === 0) return "No notes found in this vault. 0 notes checked; 0 skipped.";
  if (scan.scanned === scan.unreadable) {
    return `Scan incomplete: no notes could be read. ${readSummary(scan)}`;
  }
  const found = scan.candidates.length;
  return `${scan.unreadable > 0 ? "Partial scan: " : "Scan complete: "}${readSummary(scan)} ${
    found > 0
      ? `${found} note${found === 1 ? " may" : "s may"} have leftover text.`
      : "No possible leftover text found in the notes checked."
  }`;
}

async function activeContext(): Promise<VaultContext> {
  return captureVaultContext(await getSettings());
}

const sameVault = (a: VaultContext, b: VaultContext): boolean =>
  a.profileId === b.profileId && a.rootUri === b.rootUri;

/**
 * Settings → Leftover text: a manual, read-only check for notes damaged by the
 * SAF truncation bug fixed in October 2026 (lib/safTailDetector.ts). Only vaults
 * written by an older Carnet can need it, so it lives here and not on Home. It
 * never runs by itself and never edits, caches or repairs a note.
 */
export function SafTailReviewSection() {
  const theme = useCarnetTheme();
  const { height: windowHeight } = useWindowDimensions();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [result, setResult] = useState<{ scan: PossibleSafTailScan; context: VaultContext } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [failed, setFailed] = useState(false);
  const [dialogVisible, setDialogVisible] = useState(false);
  // State does not update until React re-renders, so only a ref stops two
  // same-tick presses from starting duplicate SAF walks.
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** Results belong to one vault: drop them once another becomes active. */
  const stillActive = useCallback(async (context: VaultContext): Promise<boolean> => {
    const active = sameVault(await activeContext(), context);
    if (!mountedRef.current) return false;
    if (!active) {
      setResult(null);
      setDialogVisible(false);
    }
    return active;
  }, []);

  const scan = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setScanning(true);
    setFailed(false);
    try {
      const context = await activeContext();
      const next = await scanPossibleSafStaleTails(resolveContextRoot(context));
      if (!(await stillActive(context))) return;
      setResult({ scan: next, context });
      if (next.candidates.length > 0) setDialogVisible(true);
    } catch (e: unknown) {
      console.warn("[SafTailReview] scan failed:", e instanceof Error ? e.message : String(e));
      if (mountedRef.current) setFailed(true);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setScanning(false);
    }
  }, [stillActive]);

  const review = useCallback(async (context: VaultContext) => {
    if (await stillActive(context)) setDialogVisible(true);
  }, [stillActive]);

  const openNote = useCallback(
    async (candidate: PossibleSafTailCandidate, context: VaultContext) => {
      if (!(await stillActive(context))) return;
      const entry = await resolveNoteEntry(candidate.uri);
      if (!entry || !(await stillActive(context))) return;
      setDialogVisible(false);
      navigation.navigate("RecentDetail", { entry, vaultContext: context });
    },
    [navigation, stillActive],
  );

  return (
    <View style={{ marginTop: theme.carnet.spacing.lg }}>
      <Text variant="titleMedium" style={{ paddingTop: theme.carnet.spacing.sm }}>
        Leftover text
      </Text>
      <HelperText type="info" visible>
        Carnet versions before 0.12 could leave old text at the end of a note after an edit made it
        shorter. This looks for notes that may be affected. It does not change any files.
      </HelperText>
      {result ? <HelperText type="info" visible>{resultSummary(result.scan)}</HelperText> : null}
      {failed ? (
        <HelperText type="error" visible>
          The check could not finish. Make sure Carnet can still open your capture folder.
        </HelperText>
      ) : null}
      <View style={[styles.actions, { gap: theme.carnet.spacing.sm }]}>
        <Button mode="text" compact disabled={scanning} onPress={() => void scan()}>
          {scanning ? "Checking…" : result ? "Check again" : "Check notes"}
        </Button>
        {result && result.scan.candidates.length > 0 ? (
          <Button
            mode="text"
            compact
            onPress={() => void review(result.context).catch(() => undefined)}
          >
            Review
          </Button>
        ) : null}
      </View>

      <Portal>
        <Dialog
          visible={dialogVisible && result !== null}
          onDismiss={() => setDialogVisible(false)}
          style={{ borderRadius: theme.carnet.radius.sheet, maxHeight: windowHeight - theme.carnet.spacing.xxxl }}
        >
          <Dialog.Title>Possible leftover text</Dialog.Title>
          <Dialog.Content style={{ gap: theme.carnet.spacing.md }}>
            <Text variant="bodyMedium">
              These are conservative hints from a read-only scan. Carnet did not change
              any files. Open each note and decide whether it needs editing.
            </Text>
            <Text variant="bodySmall">{result ? readSummary(result.scan) : ""}</Text>
          </Dialog.Content>
          <Dialog.ScrollArea style={{ maxHeight: windowHeight * 0.35, flexShrink: 1 }}>
            <ScrollView
              testID="saf-tail-candidates"
              contentContainerStyle={{ gap: theme.carnet.spacing.md, paddingVertical: theme.carnet.spacing.md }}
            >
              {result?.scan.candidates.map((candidate) => (
                <View key={candidate.uri} style={styles.row}>
                  <Text variant="bodySmall" style={styles.name} numberOfLines={1}>
                    {`${candidate.subdir}/${candidate.name}`}
                  </Text>
                  <Button
                    compact
                    onPress={() => void openNote(candidate, result.context).catch(() => undefined)}
                  >
                    Open note
                  </Button>
                </View>
              ))}
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button onPress={() => setDialogVisible(false)}>Close</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row" },
  row: { flexDirection: "row", alignItems: "center" },
  name: { flex: 1 },
});

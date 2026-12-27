import { Keyboard, StyleSheet, View } from "react-native";
import { useAiEnabled } from "../lib/useAiEnabled";
import { useAiShown } from "../lib/useAiShown";
import {
  ActivityIndicator,
  Banner,
  Button,
  Card,
  Chip,
  HelperText,
  IconButton,
  Modal,
  Portal,
  Text,
} from "react-native-paper";

import { TagInput } from "./TagInput";
import { SavedLocationHint } from "./SavedLocationHint";
import { LocationChip } from "./LocationChip";
import { PlacesEditor } from "./PlacesEditor";
import { MIN_TAP_TARGET, useCarnetTheme } from "../lib/theme";
import type { PickedAttachment } from "../lib/attachments";
import type { Place } from "../lib/writer";
import { IDEA_STATUSES, type IdeaStatus } from "@carnet/shared";

interface CaptureActionBarProps {
  /** One quiet summary line for what's staged behind the "+" sheet (tags /
   * attachments / location) — empty string hides the text but keeps the
   * layout slot so Save doesn't shift. */
  metaSummary: string;
  onOpenMeta: () => void;
  onSubmit: () => void;
  canSubmit: boolean;
  /** Plain-language reason Save is disabled; shown only while it is. */
  disabledHint?: string;
  queueDepth: number;
  error: string | null;
}

/** The distraction-free input's single action bar: metadata tucked behind
 * "+" (never blocks writing), Save as the one filled CTA, plus the
 * queue-depth and error helper lines beneath it. Presentational —
 * CaptureScreen owns all the state and threads it in. */
export function CaptureActionBar({
  metaSummary,
  onOpenMeta,
  onSubmit,
  canSubmit,
  disabledHint,
  queueDepth,
  error,
}: CaptureActionBarProps) {
  const theme = useCarnetTheme();
  const aiShown = useAiShown();
  return (
    <>
      <View style={styles.actionBar}>
        <IconButton
          icon="plus-circle-outline"
          size={28}
          style={styles.plusButton}
          onPress={() => {
            // Dismiss the keyboard first: in dark mode a still-open keyboard
            // renders over the near-black sheet and makes it look like the
            // tap did nothing (QA finding).
            Keyboard.dismiss();
            onOpenMeta();
          }}
          accessibilityLabel="Add tags, location or files"
        />
        {metaSummary ? (
          <Text
            variant="labelSmall"
            style={[styles.metaSummary, { color: theme.colors.onSurfaceVariant }]}
            onPress={onOpenMeta}
            numberOfLines={1}
          >
            {metaSummary}
          </Text>
        ) : (
          <View style={styles.metaSummary} />
        )}
        <Button
          mode="contained"
          onPress={onSubmit}
          disabled={!canSubmit}
          contentStyle={styles.sendContent}
        >
          Save
        </Button>
      </View>
      {!canSubmit && disabledHint ? (
        <HelperText type="info" visible>
          {disabledHint}
        </HelperText>
      ) : null}
      {aiShown && queueDepth > 0 && (
        <HelperText type="info" visible>
          {queueDepth} note{queueDepth > 1 ? "s" : ""} saved, waiting to be
          tidied up — that happens automatically.
        </HelperText>
      )}
      {error && (
        <HelperText type="error" visible>
          {error}
        </HelperText>
      )}
    </>
  );
}

interface CaptureSubmittingViewProps {
  /** Names which backend the "tidying up the note…" label attributes the
   * work to, so it never claims a hardcoded provider while a local backend
   * enriches. */
  llmBackend: "omniroute" | "local";
  /** The active (non-local) provider's display name, used when `llmBackend`
   * is "omniroute" — despite the field's name, that branch fires for ANY
   * remote provider (Groq, OpenAI, OpenRouter, a real OmniRoute), so the
   * label must come from the caller rather than being hardcoded here. */
  providerLabel: string;
  onEditInstead: () => void;
}

/** The "submitting" phase: a spinner plus the non-blocking Edit escape hatch
 * (go back to an editable draft instead of waiting out the enrichment now in
 * flight). Presentational — CaptureScreen owns the in-flight request. */
export function CaptureSubmittingView({
  llmBackend,
  providerLabel,
  onEditInstead,
}: CaptureSubmittingViewProps) {
  // With AI off there is only a disk write to wait for, and nothing to abandon.
  if (!useAiEnabled()) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator animating size="large" />
        <Text variant="bodyMedium" style={styles.loadingText}>Saving…</Text>
      </View>
    );
  }
  return (
    <View style={styles.loading}>
      <ActivityIndicator animating size="large" />
      <Text variant="bodyMedium" style={styles.loadingText}>
        {llmBackend === "local"
          ? "Saving your note and tidying it up on this device…"
          : `Saving your note and tidying it up with ${providerLabel}…`}
      </Text>
      <Button
        mode="text"
        onPress={onEditInstead}
        contentStyle={styles.minTap}
        accessibilityLabel="Edit before tidying up"
      >
        Edit
      </Button>
    </View>
  );
}

interface CaptureMetaSheetProps {
  visible: boolean;
  onDismiss: () => void;
  tags: string[];
  onTagsChange: (tags: string[]) => void;
  knownTags: string[];
  location: string | null;
  onLocationChange: (location: string | null) => void;
  /** Places are Journal only — the section is hidden for Idea/Person. */
  showPlaces: boolean;
  places: Place[];
  onPlacesChange: (places: Place[]) => void;
  /** Attachments are Idea/Journal only — hidden for Person captures. */
  showAttachments: boolean;
  pending: PickedAttachment[];
  /** Attachments already written to disk from an earlier submit in this same
   * capture (e.g. the user tapped Edit mid-enrichment) — `pending` only ever
   * holds picker items still awaiting persist, so without this the sheet
   * showed no attachment at all and a user would reasonably re-attach,
   * creating a real duplicate. Not removable here: removing one would need
   * to unlink it from the file already on disk, which this sheet has no way
   * to do. */
  savedAttachments?: { filename: string; kind: "image" | "file" }[];
  onAddAttachment: (imagesOnly: boolean) => void;
  onRemoveAttachment: (index: number) => void;
}

/** The "+" metadata bottom sheet: tags, location, (Journal) named places, and
 * (Idea/Journal) staged attachments. Purely presentational — CaptureScreen owns all the state and
 * threads it in. */
export function CaptureMetaSheet({
  visible,
  onDismiss,
  tags,
  onTagsChange,
  knownTags,
  location,
  onLocationChange,
  showPlaces,
  places,
  onPlacesChange,
  showAttachments,
  pending,
  savedAttachments = [],
  onAddAttachment,
  onRemoveAttachment,
}: CaptureMetaSheetProps) {
  const theme = useCarnetTheme();
  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={onDismiss}
        contentContainerStyle={[
          styles.metaSheet,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.outline,
            borderTopLeftRadius: theme.carnet.radius.sheet,
            borderTopRightRadius: theme.carnet.radius.sheet,
            padding: theme.carnet.spacing.lg,
            gap: theme.carnet.spacing.md,
          },
        ]}
      >
        <Text variant="titleMedium">{showAttachments ? "Add tags, place or files" : "Add tags or place"}</Text>
        <TagInput tags={tags} onChange={onTagsChange} knownTags={knownTags} />
        <LocationChip location={location} onChange={onLocationChange} />
        {showPlaces && <PlacesEditor places={places} onChange={onPlacesChange} />}
        {showAttachments && (
          <View style={styles.attachBlock}>
            <View style={styles.attachRow}>
              <Button
                icon="image"
                mode="contained-tonal"
                contentStyle={styles.minTap}
                onPress={() => onAddAttachment(true)}
              >
                Image
              </Button>
              <Button
                icon="paperclip"
                mode="contained-tonal"
                contentStyle={styles.minTap}
                onPress={() => onAddAttachment(false)}
              >
                File
              </Button>
            </View>
            {(savedAttachments.length > 0 || pending.length > 0) && (
              <View style={styles.chipRow}>
                {savedAttachments.map((a, i) => (
                  <Chip key={`saved-${a.filename}-${i}`} icon={a.kind === "image" ? "image" : "file"} compact>
                    {a.filename} · saved
                  </Chip>
                ))}
                {pending.map((p, i) => (
                  <Chip
                    key={`${p.filename}-${i}`}
                    icon={p.kind === "image" ? "image" : "file"}
                    onClose={() => onRemoveAttachment(i)}
                    compact
                  >
                    {p.filename}
                  </Chip>
                ))}
              </View>
            )}
          </View>
        )}
        <Button mode="text" onPress={onDismiss} contentStyle={styles.minTap}>
          Done
        </Button>
      </Modal>
    </Portal>
  );
}

interface CapturePreviewCardProps {
  /** `Ideas/x.md • model` — the target filename + enriching model line. */
  subtitle: string;
  previewMarkdown: string;
  /** Status chips are Idea-only. */
  showStatusRow: boolean;
  currentStatus: string | null;
  onPromote: (status: IdeaStatus) => void;
  /** A status change is in flight; chips show a spinner and ignore taps. */
  promoting?: boolean;
  showSource: boolean;
  onToggleSource: () => void;
  onSave: () => void;
  /** Throw the preview away without saving. Omit once the note is on disk. */
  onDiscard?: () => void;
  error: string | null;
}

/** The blocking-preview card (enrich → preview → Save) for Idea (opt-in),
 * Journal, and Person. Presentational — CaptureScreen owns the pending data
 * and the save/promote handlers. */
export function CapturePreviewCard({
  subtitle,
  previewMarkdown,
  showStatusRow,
  currentStatus,
  onPromote,
  promoting = false,
  showSource,
  onToggleSource,
  onSave,
  onDiscard,
  error,
}: CapturePreviewCardProps) {
  return (
    <Card style={styles.previewCard}>
      <Card.Title title="Preview" subtitle={subtitle} />
      <Card.Content>
        {showStatusRow && (
          <View style={styles.statusRow}>
            <Text variant="labelMedium">Status</Text>
            {IDEA_STATUSES.map((s) => (
              <Chip
                key={s}
                selected={currentStatus === s}
                disabled={promoting}
                onPress={() => onPromote(s)}
                style={styles.statusChip}
              >
                {s}
              </Chip>
            ))}
            {promoting && <ActivityIndicator animating size="small" />}
          </View>
        )}
        <Text selectable style={showSource ? styles.previewSource : styles.previewRendered}>
          {previewMarkdown}
        </Text>
      </Card.Content>
      <Card.Actions>
        {onDiscard ? (
          <Button mode="text" onPress={onDiscard} contentStyle={styles.minTap}>
            Discard
          </Button>
        ) : null}
        <Button mode="text" onPress={onToggleSource} contentStyle={styles.minTap}>
          {showSource ? "Show formatted" : "Show Markdown"}
        </Button>
        <Button onPress={onSave} mode="contained" contentStyle={styles.minTap}>
          Save
        </Button>
      </Card.Actions>
      {error && (
        <Card.Content>
          <HelperText type="error" visible>
            {error}
          </HelperText>
        </Card.Content>
      )}
    </Card>
  );
}

interface CaptureSavedCardProps {
  /** Permanent enrichment failure — raw note kept, Re-enrich offered. */
  degradedReason: string | null;
  /** Info line (queued offline, or conflict-kept-your-version). */
  enrichNotice: string | null;
  savedFilepath: string | null;
  /** Enrichment hasn't run yet (saved offline) or failed — offer it. Always optional:
   * the note is already saved and can be opened and edited as it is. */
  canEnrich: boolean;
  onReEnrich: () => void;
  onDone: () => void;
}

/** The save-first "Saved to vault" confirmation card, shown only when the Idea
 * landed in a degraded (permanent failure) or notice (queued/conflict) state.
 * Presentational — CaptureScreen owns the outcome state and the re-enrich flow. */
export function CaptureSavedCard({
  degradedReason,
  enrichNotice,
  savedFilepath,
  canEnrich,
  onReEnrich,
  onDone,
}: CaptureSavedCardProps) {
  return (
    <Card style={styles.previewCard}>
      <Card.Title title="Saved" />
      <Card.Content>
        {degradedReason ? (
          <Banner visible icon="alert" actions={[]} style={styles.degradedBanner}>
            {`Your note is saved. Tidying it up didn't work (${degradedReason}). Tap Re-enrich to try again, or just edit it in Obsidian.`}
          </Banner>
        ) : null}
        {enrichNotice ? (
          <Banner visible icon="information" actions={[]} style={styles.degradedBanner}>
            {enrichNotice}
          </Banner>
        ) : null}
        <Text variant="bodySmall" selectable style={styles.previewRendered}>
          {savedFilepath ?? ""}
        </Text>
        <SavedLocationHint filepath={savedFilepath} />
      </Card.Content>
      <Card.Actions>
        {canEnrich ? (
          <Button mode="text" onPress={onReEnrich} contentStyle={styles.minTap}>
            {degradedReason ? "Re-enrich" : "Enrich"}
          </Button>
        ) : null}
        <Button mode="contained" onPress={onDone} contentStyle={styles.minTap}>
          Done
        </Button>
      </Card.Actions>
    </Card>
  );
}

const styles = StyleSheet.create({
  metaSheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderWidth: 1 },
  attachBlock: { gap: 8 },
  attachRow: { flexDirection: "row", gap: 8 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  previewCard: { marginTop: 8 },
  previewSource: { fontFamily: "monospace", fontSize: 12, marginTop: 12 },
  previewRendered: { fontSize: 13, lineHeight: 20, marginTop: 12 },
  statusRow: { flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" },
  statusChip: { minHeight: MIN_TAP_TARGET, justifyContent: "center" },
  minTap: { minHeight: MIN_TAP_TARGET },
  plusButton: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET },
  degradedBanner: { marginBottom: 8 },
  actionBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
    minHeight: MIN_TAP_TARGET,
  },
  metaSummary: { flex: 1 },
  sendContent: { paddingHorizontal: 16, minHeight: MIN_TAP_TARGET },
  loading: { paddingVertical: 64, alignItems: "center", gap: 12 },
  loadingText: { opacity: 0.8 },
});

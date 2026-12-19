import { StyleSheet, View } from "react-native";
import { Button, IconButton, Portal, Text } from "react-native-paper";

import { DiscardEditsDialog } from "./DiscardEditsDialog";
import { NoteIssueBanner } from "./NoteIssueBanner";
import { TagInput } from "./TagInput";
import { WysiwygEditor, type WysiwygEditorRef } from "./WysiwygEditor";
import { ACTION_COPY, TAGS_AND_DETAILS_LABEL } from "../lib/noteActionCopy";
import { MIN_TAP_TARGET, type CarnetTheme } from "../lib/theme";
import type { Root } from "../lib/vaultRoot";

interface RichNoteEditorProps {
  theme: CarnetTheme;
  editorRef: React.RefObject<WysiwygEditorRef | null>;
  /** Body-only seed: frontmatter is split off before the editor ever sees it. */
  seed: string;
  rootOverride?: Root;
  editError: string | null;
  onDismissError: () => void;
  saving: boolean;
  tags: string[];
  onTagsChange: (next: string[]) => void;
  knownTags: string[];
  onInsertImage: () => void;
  onCancel: () => void;
  onSave: () => void;
  discardVisible: boolean;
  onKeepEditing: () => void;
  onDiscard: () => void;
}

/**
 * Full-screen rich (WYSIWYG) note editing surface.
 *
 * Takes the whole screen so TenTap's formatting toolbar can dock above the
 * keyboard. Frontmatter is split off and reattached on save, so the editor only
 * shows the body — the path/attachments cards aren't needed here, and the
 * scrolling card layout would trap the toolbar in a small box.
 */
export function RichNoteEditor({
  theme,
  editorRef,
  seed,
  rootOverride,
  editError,
  onDismissError,
  saving,
  tags,
  onTagsChange,
  knownTags,
  onInsertImage,
  onCancel,
  onSave,
  discardVisible,
  onKeepEditing,
  onDiscard,
}: RichNoteEditorProps) {
  return (
    <View style={[styles.richRoot, { backgroundColor: theme.colors.background }]}>
      {editError ? (
        <NoteIssueBanner
          message={`${ACTION_COPY.save.failed}: ${editError}`}
          onRetry={onSave}
          onDismiss={onDismissError}
        />
      ) : null}
      <View
        style={[styles.richBar, { borderBottomColor: theme.colors.outlineVariant }]}
      >
        <Text variant="titleMedium">Editing · Rich text</Text>
        <View style={styles.richBarActions}>
          <IconButton
            icon="image-plus"
            size={22}
            style={styles.tap}
            onPress={onInsertImage}
            disabled={saving}
            accessibilityLabel="Insert image"
          />
          <Button onPress={onCancel} disabled={saving} style={styles.tap}>
            Cancel
          </Button>
          <Button
            mode="contained"
            onPress={onSave}
            loading={saving}
            disabled={saving}
            style={styles.tap}
          >
            Save
          </Button>
        </View>
      </View>
      <View style={styles.richTags}>
        <TagInput
          tags={tags}
          onChange={onTagsChange}
          knownTags={knownTags}
          label={TAGS_AND_DETAILS_LABEL}
        />
      </View>
      <View style={styles.richEditor}>
        <WysiwygEditor ref={editorRef} value={seed} rootOverride={rootOverride} />
      </View>
      <Portal>
        <DiscardEditsDialog
          theme={theme}
          visible={discardVisible}
          onKeepEditing={onKeepEditing}
          onDiscard={onDiscard}
        />
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  // Full-screen rich-edit layout. The toolbar docks at the top of the editor
  // (Android edge-to-edge can't lift it above the keyboard — see WysiwygEditor).
  richRoot: { flex: 1 },
  richBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // IconButton defaults to 40dp and Button to ~40dp; the floor is 48 (DESIGN.md).
  tap: { minWidth: MIN_TAP_TARGET, minHeight: MIN_TAP_TARGET, justifyContent: "center" },
  richBarActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  richTags: { paddingHorizontal: 16, paddingBottom: 4 },
  richEditor: { flex: 1 },
});

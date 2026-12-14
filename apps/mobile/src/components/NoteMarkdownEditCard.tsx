import { StyleSheet, View } from "react-native";
import { Button, Card, Text, TextInput } from "react-native-paper";
import Markdown from "react-native-markdown-display";

import { MarkdownToolbar } from "./MarkdownToolbar";
import type { FormatKind, Sel } from "../lib/markdownEdit";
import type { RichEditorBlocker } from "../lib/richEditorGuard";
import { markdownStyle } from "../lib/markdownStyle";
import { caretProps, type CarnetTheme } from "../lib/theme";
import { stripFrontmatter, stripPairedBinaryLinks } from "../lib/writer";

const FALLBACK_NOTICE: Record<RichEditorBlocker, string> = {
  table:
    "This note has a table, which the rich text editor would delete. Editing as Markdown instead.",
  html: "This note has HTML or comments, which the rich text editor would strip. Editing as Markdown instead.",
  "reference-link":
    "This note has reference-style links, which the rich text editor would rewrite. Editing as Markdown instead.",
  footnote:
    "This note has footnotes, which the rich text editor would corrupt. Editing as Markdown instead.",
  wikilink:
    "This note has [[wikilinks]], which the rich text editor would break. Editing as Markdown instead.",
  callout:
    "This note has a callout, which the rich text editor would break. Editing as Markdown instead.",
  entity:
    "This note has HTML entities, which the rich text editor would rewrite. Editing as Markdown instead.",
  "long-fence":
    "This note has a nested or tilde code fence, which the rich text editor would rewrite. Editing as Markdown instead.",
  "bare-url":
    "This note has bare links, which the rich text editor would rewrite. Editing as Markdown instead.",
  "list-indent":
    "This note has list indentation the rich text editor would change. Editing as Markdown instead.",
};

interface NoteMarkdownEditCardProps {
  theme: CarnetTheme;
  /** Full note markdown, frontmatter included — this editor edits raw bytes. */
  draft: string;
  onDraftChange: (next: string) => void;
  /** Transient caret override applied right after a toolbar action. */
  forceSelection: Sel | null;
  onSelectionChange: (next: Sel) => void;
  /** Called when the user types or moves the caret — hands it back to the IME. */
  onCaretReleased: () => void;
  preview: boolean;
  onTogglePreview: () => void;
  /** The preview toggle only exists on the markdown-only path. */
  showPreviewToggle: boolean;
  /** Say why a rich-editor user landed here instead. */
  richFallback: RichEditorBlocker | null;
  saving: boolean;
  saveDisabled: boolean;
  onFormat: (kind: FormatKind) => void;
  onInsertImage: () => void;
  onCancel: () => void;
  onSave: () => void;
}

/**
 * The scrolling markdown-source editor. Reached only when the rich editor is
 * gated off: the WYSIWYG path renders full-screen via RichNoteEditor instead.
 */
export function NoteMarkdownEditCard({
  theme,
  draft,
  onDraftChange,
  forceSelection,
  onSelectionChange,
  onCaretReleased,
  preview,
  onTogglePreview,
  showPreviewToggle,
  richFallback,
  saving,
  saveDisabled,
  onFormat,
  onInsertImage,
  onCancel,
  onSave,
}: NoteMarkdownEditCardProps) {
  return (
    <Card style={styles.card}>
      <Card.Title title="Editing" subtitle="Markdown + frontmatter" />
      <Card.Content>
        <>
          {richFallback ? (
            <Text variant="bodySmall" style={styles.notice}>
              {FALLBACK_NOTICE[richFallback]}
            </Text>
          ) : null}
          <MarkdownToolbar
            onFormat={onFormat}
            onInsertImage={onInsertImage}
            disabled={saving}
          />
          <TextInput
            {...caretProps(theme)}
            mode="outlined"
            multiline
            numberOfLines={16}
            value={draft}
            onChangeText={(t) => {
              onDraftChange(t);
              // User is typing — stop forcing the caret so the IME owns it.
              if (forceSelection) onCaretReleased();
            }}
            selection={forceSelection ?? undefined}
            onSelectionChange={(e) => {
              onSelectionChange(e.nativeEvent.selection);
              if (forceSelection) onCaretReleased();
            }}
            style={styles.editor}
            autoCorrect={false}
            autoCapitalize="none"
          />
          {preview ? (
            <View
              style={[
                styles.editPreview,
                { borderTopColor: theme.colors.outlineVariant },
              ]}
            >
              <Markdown style={markdownStyle(theme)}>
                {stripPairedBinaryLinks(stripFrontmatter(draft))}
              </Markdown>
            </View>
          ) : null}
        </>
      </Card.Content>
      <Card.Actions>
        {showPreviewToggle ? (
          <Button
            mode="text"
            icon={preview ? "eye-off" : "eye"}
            onPress={onTogglePreview}
          >
            {preview ? "Hide preview" : "Preview"}
          </Button>
        ) : null}
        <Button onPress={onCancel}>Cancel</Button>
        <Button mode="contained" onPress={onSave} disabled={saveDisabled}>
          Save
        </Button>
      </Card.Actions>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 4 },
  notice: { marginBottom: 8 },
  editor: {
    fontFamily: "monospace",
    minHeight: 320,
  },
  // borderTopColor comes from the theme at the usage site (outlineVariant).
  editPreview: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});

import { StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";

import { ACTION_COPY } from "../lib/noteActionCopy";
import { MIN_TAP_TARGET, type CarnetTheme } from "../lib/theme";

interface NoteEditActionBarProps {
  theme: CarnetTheme;
  saving: boolean;
  saveDisabled: boolean;
  /** Save error text, shown right beside the Save button so it can't be missed. */
  error: string | null;
  onCancel: () => void;
  onSave: () => void;
}

/**
 * Cancel / Save pinned above the scrolling markdown editor. They used to sit
 * at the bottom of a long card, below the keyboard and easy to miss; the save
 * error also lived in a banner scrolled out of view.
 */
export function NoteEditActionBar({
  theme,
  saving,
  saveDisabled,
  error,
  onCancel,
  onSave,
}: NoteEditActionBarProps) {
  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: theme.colors.background,
          borderBottomColor: theme.colors.outlineVariant,
        },
      ]}
    >
      <Button onPress={onCancel} disabled={saving} style={styles.btn}>
        Cancel
      </Button>
      <View style={styles.errorWrap}>
        {error ? (
          <Text
            variant="bodySmall"
            numberOfLines={3}
            accessibilityRole="alert"
            style={{ color: theme.colors.error }}
          >
            {`${ACTION_COPY.save.failed}: ${error}`}
          </Text>
        ) : null}
      </View>
      <Button
        mode="contained"
        onPress={onSave}
        loading={saving}
        disabled={saving || saveDisabled}
        style={styles.btn}
      >
        Save
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  btn: { minHeight: MIN_TAP_TARGET, justifyContent: "center" },
  errorWrap: { flex: 1 },
});

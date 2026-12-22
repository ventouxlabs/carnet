import { Button, Dialog, Text } from "react-native-paper";

import type { CarnetTheme } from "../lib/theme";

interface DiscardFolderDialogProps {
  theme: CarnetTheme;
  visible: boolean;
  onKeepEditing: () => void;
  onDiscard: () => void;
}

/** Asked before a vault switch or removal would drop a capture folder that was
 * picked or typed but not saved. Callers wrap it in their own <Portal>. */
export function DiscardFolderDialog({
  theme,
  visible,
  onKeepEditing,
  onDiscard,
}: DiscardFolderDialogProps) {
  return (
    <Dialog
      visible={visible}
      onDismiss={onKeepEditing}
      style={{ borderRadius: theme.carnet.radius.sheet }}
    >
      <Dialog.Title>Discard unsaved folder?</Dialog.Title>
      <Dialog.Content>
        <Text variant="bodyMedium">
          The capture folder has not been saved. Changing the active vault discards it.
        </Text>
      </Dialog.Content>
      <Dialog.Actions>
        <Button onPress={onKeepEditing}>Keep editing</Button>
        <Button onPress={onDiscard} textColor={theme.colors.error}>
          Discard folder
        </Button>
      </Dialog.Actions>
    </Dialog>
  );
}

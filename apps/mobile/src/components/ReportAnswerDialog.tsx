import { Button, Dialog, Text } from "react-native-paper";

import type { CarnetTheme } from "../lib/theme";

interface ReportAnswerDialogProps {
  theme: CarnetTheme;
  visible: boolean;
  onCancel: () => void;
  onOpenForm: () => void;
}

/** Says where a report goes before leaving the app: the form is public, and an
 * answer is built from private notes. Callers wrap it in their own <Portal>. */
export function ReportAnswerDialog({
  theme,
  visible,
  onCancel,
  onOpenForm,
}: ReportAnswerDialogProps) {
  return (
    <Dialog
      visible={visible}
      onDismiss={onCancel}
      style={{ borderRadius: theme.carnet.radius.sheet }}
    >
      <Dialog.Title>Report this answer?</Dialog.Title>
      <Dialog.Content>
        <Text variant="bodyMedium">
          This opens a public form on GitHub in your browser, and you need a GitHub account.
          Your question, the answer and your notes are not included.
        </Text>
      </Dialog.Content>
      <Dialog.Actions>
        <Button onPress={onCancel}>Cancel</Button>
        <Button onPress={onOpenForm}>Open form</Button>
      </Dialog.Actions>
    </Dialog>
  );
}

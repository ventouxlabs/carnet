import { Banner } from "react-native-paper";

interface NoteIssueBannerProps {
  message: string;
  onRetry?: () => void;
  onDismiss: () => void;
}

/** The note screen's single error banner: dismissible, with Retry when the
 * failed action can be re-run. */
export function NoteIssueBanner({ message, onRetry, onDismiss }: NoteIssueBannerProps) {
  const actions = [
    ...(onRetry ? [{ label: "Retry", onPress: onRetry }] : []),
    { label: "Dismiss", onPress: onDismiss },
  ];
  return (
    <Banner visible icon="alert" actions={actions}>
      {message}
    </Banner>
  );
}

import { Linking, StyleSheet, View } from "react-native";
import { List, Text } from "react-native-paper";

import { PRIVACY_POLICY_URL } from "../lib/externalLinks";
import { spacing } from "../lib/theme";

interface AboutSectionProps {
  onError: (message: string) => void;
}

/** Settings → About. Google Play requires the privacy policy to be reachable
 * from inside the app, not only from the store page. */
export function AboutSection({ onError }: AboutSectionProps) {
  const openPolicy = () => {
    Linking.openURL(PRIVACY_POLICY_URL).catch(() =>
      onError(`Couldn't open a browser. The policy is at ${PRIVACY_POLICY_URL}`),
    );
  };

  return (
    <View style={styles.section}>
      <Text variant="titleMedium" style={styles.title}>
        About
      </Text>
      <List.Item
        title="Privacy policy"
        description="Opens in your browser"
        left={(p) => <List.Icon {...p} icon="shield-account-outline" />}
        right={(p) => <List.Icon {...p} icon="open-in-new" />}
        accessibilityRole="link"
        onPress={openPolicy}
        style={styles.row}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: spacing.lg },
  title: { paddingHorizontal: 0, paddingTop: 8 },
  row: { paddingHorizontal: 0 },
});

/**
 * Tag browser. Lists the vault's tags with note counts; tapping one opens
 * Search pre-filtered to that tag (the single browse surface). (A per-tag
 * note list used to live here behind a `tag` param; nothing navigates with it
 * any more, so it was removed.)
 *
 * The index is read cache-first (instant); pull-to-refresh forces a rebuild so
 * tags added since the last scan show up.
 */
import { useCallback, useRef, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { ActivityIndicator, Divider, List, Snackbar, Text, useTheme } from "react-native-paper";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";

import type { RootStackParamList } from "../../App";
import {
  deriveTagIndex,
  getTagIndex,
  refreshTagIndex,
  type TagIndexEntry,
} from "../lib/vault";
import { refreshActiveVault } from "../lib/vaultRefreshService";
import { useVaultIndexUpdates } from "../lib/useVaultDataChanges";
import { getSettings } from "../lib/settings";
import { captureVaultContext, type VaultContext } from "../lib/vaultContext";
import { DEFAULT_VAULT_PROFILE_ID } from "../lib/vaultProfiles";
import { resolveContextRoot } from "../lib/vaultRoot";
import { formatUpdatedLabel } from "../lib/refreshLabel";

type Props = NativeStackScreenProps<RootStackParamList, "TagBrowser">;

export default function TagBrowserScreen({ navigation }: Props) {
  const theme = useTheme();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [tagEntries, setTagEntries] = useState<TagIndexEntry[]>([]);
  const [builtAt, setBuiltAt] = useState<number | null>(null);
  const vaultContextRef = useRef<VaultContext | null>(null);

  const apply = useCallback(
    async (index: Awaited<ReturnType<typeof getTagIndex>>) => {
      setTagEntries(index.tags);
      setBuiltAt(index.builtAt);
    },
    [],
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoading(true);
      void getSettings().then((settings) => captureVaultContext(settings)).then((context) => {
        vaultContextRef.current = context;
        return getTagIndex(context.profileId, resolveContextRoot(context))
          .then((index) => (active ? apply(index) : undefined))
          .then(() => refreshActiveVault(context))
          .then((index) => (active && index ? apply(deriveTagIndex(index)) : undefined));
      })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }, [apply]),
  );

  // A foreground refresh or a queue drain that finishes while this screen is open.
  useVaultIndexUpdates(
    vaultContextRef,
    useCallback((index) => void apply(deriveTagIndex(index)), [apply]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const context = vaultContextRef.current;
      await apply(
        await (context
          ? refreshTagIndex(context.profileId, resolveContextRoot(context))
          : refreshTagIndex(DEFAULT_VAULT_PROFILE_ID)),
      );
    } catch (e: unknown) {
      // A failed rebuild previously just stopped the spinner and showed
      // stale tags with no signal (and escaped as an unhandled rejection).
      const msg = e instanceof Error ? e.message : String(e);
      setRefreshError(`Refresh failed — showing cached tags: ${msg}`);
    } finally {
      setRefreshing(false);
    }
  }, [apply]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  const isEmpty = tagEntries.length === 0;
  const updatedLabel = formatUpdatedLabel(builtAt);

  return (
    <View style={styles.screen}>
      <ScrollView
        testID="tags-scroll"
        contentContainerStyle={isEmpty ? styles.center : styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {isEmpty && (
          <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
            No tags yet — add tags when you capture.
          </Text>
        )}

        {!isEmpty && updatedLabel && (
          <Text variant="labelSmall" style={[styles.updated, { color: theme.colors.onSurfaceVariant }]}>
            {updatedLabel}
          </Text>
        )}

        {tagEntries.map((entry, index) => (
            <View key={entry.tag}>
              {index > 0 && <Divider />}
              <List.Item
                title={`#${entry.tag}`}
                // Land in Search pre-filtered — one browse surface for
                // "notes carrying this tag" instead of a parallel list here.
                onPress={() => navigation.navigate("Search", { tag: entry.tag })}
                left={(props) => <List.Icon {...props} icon="tag-outline" />}
                right={() => (
                  <Text variant="labelLarge" style={[styles.count, { color: theme.colors.primary }]}>
                    {entry.count}
                  </Text>
                )}
              />
            </View>
          ))}
      </ScrollView>

      {/* Outside the ScrollView, so a long tag list cannot push it off screen. */}
      <Snackbar
        visible={refreshError !== null}
        onDismiss={() => setRefreshError(null)}
        duration={5000}
      >
        {refreshError ?? ""}
      </Snackbar>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { paddingVertical: 8 },
  updated: { paddingHorizontal: 16, paddingBottom: 4 },
  count: { alignSelf: "center", fontVariant: ["tabular-nums"] },
});

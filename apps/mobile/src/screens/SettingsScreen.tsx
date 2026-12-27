import { useEffect, useRef, useState } from "react";
import { useAiEnabled } from "../lib/useAiEnabled";
import { type LayoutChangeEvent, Platform, ScrollView, StyleSheet, View } from "react-native";
import { StorageAccessFramework } from "expo-file-system/legacy";
import {
  Banner,
  Button,
  HelperText,
  List,
  SegmentedButtons,
  Snackbar,
  Switch,
  Text,
  TextInput,
  Portal,
} from "react-native-paper";

import type { RootStackParamList } from "../../App";
import {
  dismissMigrationBanner,
  getSettings,
  hasKarakeepApiKey,
  saveSettings,
  savePersistedOnly,
  setKarakeepApiKey,
  shouldShowMigrationBanner,
  type Settings,
  withVaultProfileState,
} from "../lib/settings";
import {
  activeVaultProfile,
  addVaultProfile,
  normaliseVaultProfileState,
  removeVaultProfile,
  setActiveVaultProfile,
  setActiveVaultRoot,
  type VaultProfileState,
} from "../lib/vaultProfiles";
import { captureVaultContext } from "../lib/vaultContext";
import {
  apiKeyFieldLabel,
  apiKeyFieldPlaceholder,
  captureFolderLabel,
  errorMessage,
  formStateFromSettings,
  type FormState,
} from "../lib/settingsForm";
import {
  clearApiKey,
  persistNotificationHint,
  reconcileInitialNotificationState,
  saveSettingsWithKeys,
  toggleNotification,
} from "../lib/settingsPersistence";
import { migratePreVaultNotes } from "../lib/vaultMigration";
import { folderAfterProfileChange, hasPendingFolder } from "../lib/pendingCaptureFolder";
import { DiscardFolderDialog } from "../components/DiscardFolderDialog";
import { PromptOverridesSection } from "../components/PromptOverridesSection";
import { AboutSection } from "../components/AboutSection";
import { DiagnosticsSection } from "../components/DiagnosticsSection";
import { SafTailReviewSection } from "../components/SafTailReviewSection";
import { SettingsTransferSection } from "../components/SettingsTransferSection";
import { LlmProviderSection } from "../components/LlmProviderSection";
import { caretProps, spacing, useCarnetTheme } from "../lib/theme";
import {
  useThemePreference,
  type ThemePreference,
} from "../lib/themePreference";
import * as captureNotification from "../lib/captureNotification";
import { VoiceSetupCheck } from "../voice/VoiceSetupCheck";

/** Folder label without Android's name for the phone's own storage. */
const folderName = (uri: string) => captureFolderLabel(uri).replace(/^primary:/, "");

type Props = { route?: { params?: RootStackParamList["Settings"] } };

export default function SettingsScreen({ route }: Props = {}) {
  const theme = useCarnetTheme();
  const themePreference = useThemePreference();
  const [form, setForm] = useState<FormState | null>(null);
  /** Karakeep key state — the key is never read into render state; we only
   * track whether one is configured and any newly-typed replacement. LLM
   * provider keys are NOT tracked here — LlmProviderSection owns its own key
   * state end-to-end via providerKeys.ts. */
  const [karakeepKeyConfigured, setKarakeepKeyConfigured] =
    useState<boolean>(false);
  const [pendingKarakeepKey, setPendingKarakeepKey] = useState<string>("");
  const [saved, setSaved] = useState(false);
  const [showBanner, setShowBanner] = useState(false);
  /** Surfaced via Snackbar when the SAF folder picker fails, or when
   * LlmProviderSection reports a failed IO operation. Previous behavior
   * wrote "error: ..." into the path field, which then got persisted on
   * Save as a broken capture folder. */
  const [pickerError, setPickerError] = useState<string | null>(null);
  /** Snackbar text for the pre-vault migration sweep (see vaultMigration.ts) —
   * separate from `pickerError` so a migration outcome (success or partial
   * failure) never gets mistaken for a picker error, and separate from
   * `saved` so it can outlive that Snackbar's shorter duration. */
  const [migrationMessage, setMigrationMessage] = useState<string | null>(
    null,
  );
  const [vaultProfiles, setVaultProfiles] = useState<VaultProfileState | null>(null);
  const [newVaultName, setNewVaultName] = useState("");
  const [newVaultRoot, setNewVaultRoot] = useState("");
  const [addingVault, setAddingVault] = useState(false);
  const aiOn = useAiEnabled();
  const scrollRef = useRef<ScrollView>(null);
  /** Opened from "Pick a folder": hold the page at Storage while the sections
   * above it load and push it down, until the user scrolls for themselves. */
  const followStorageRef = useRef(route?.params?.focus === "storage");
  /** Set while asking whether a vault change may drop an unsaved folder. */
  const [discardThen, setDiscardThen] = useState<{ run: () => void } | null>(null);

  useEffect(() => {
    void (async () => {
      const [s, hasKkKey, banner] = await Promise.all([
        getSettings(),
        hasKarakeepApiKey(),
        shouldShowMigrationBanner(),
      ]);
      // Source-of-truth for the notification toggle is native
      // SharedPreferences (BootReceiver reads it) — reconcileInitialNotificationState
      // decides the value; force-stop happens here if it says the invisible-
      // notification case (native ON, permission revoked) applies.
      let initialNotificationEnabled = s.persistentNotificationEnabled;
      const nativeAvailable = captureNotification.isAvailable();
      if (nativeAvailable) {
        try {
          const enabledNative = await captureNotification.isEnabled();
          const permissionGranted = enabledNative
            ? await captureNotification.permissionIsGranted()
            : false;
          const reconciled = reconcileInitialNotificationState({
            jsHint: initialNotificationEnabled,
            nativeAvailable,
            enabledNative,
            permissionGranted,
          });
          // Ordering is load-bearing: stop() first, THEN assign the
          // reconciled value. If stop() rejects, the catch below must keep
          // the JS-side hint (not silently adopt `reconciled.value`) —
          // otherwise the toggle would render OFF while the native service
          // is still running, with no UI path left to turn it off (ON would
          // just hit the same denied permission again).
          if (reconciled.shouldStopNative) {
            await captureNotification.stop();
          }
          initialNotificationEnabled = reconciled.value;
        } catch {
          // Native module read failed — keep the JS-side value as the hint.
        }
      }
      const normalizedVaultProfiles = normaliseVaultProfileState({
        profiles: s.vaultProfiles,
        activeProfileId: s.activeVaultProfileId,
        legacyCaptureFolderPath: s.captureFolderPath,
      });
      // A native notification reply may arrive while the JS runtime is cold.
      // Mirror the selected routing context before rendering it as active so
      // native receipt-time capture never has to guess a vault.
      try {
        const active = activeVaultProfile(normalizedVaultProfiles);
        await captureNotification.clearVaultContext();
        await captureNotification.setVaultContext(active.id, active.rootUri);
      } catch {
        // The regular UI can still use Settings/AsyncStorage. A later profile
        // save retries this best-effort native mirror; Drive Inbox fails closed
        // until that mirror is available.
      }
      setForm(formStateFromSettings(s, initialNotificationEnabled));
      setVaultProfiles(normalizedVaultProfiles);
      setKarakeepKeyConfigured(hasKkKey);
      setShowBanner(banner);
    })();
  }, []);

  if (!form) {
    return (
      <View style={styles.loading}>
        <Text>Loading…</Text>
      </View>
    );
  }

  // Written at once, like the provider list: Save is not needed for it.
  const toggleAi = async (next: boolean) => {
    try {
      await savePersistedOnly({ ...(await getSettings()), aiEnabled: next });
    } catch (e: unknown) {
      setPickerError(errorMessage(e, "Couldn't change AI features"));
    }
  };

  const update = (patch: Partial<FormState>) => {
    setForm({ ...form, ...patch });
  };

  // API keys are intentionally NOT in form state — saveSettingsWithKeys
  // threads the currently-stored keys through so saveSettings doesn't wipe
  // them, then writes any newly-typed key. See settingsPersistence.ts for
  // the guarded-end-to-end rationale (this is the ONLY way to enter config
  // in a no-.env app).
  const save = async () => {
    // Native SharedPreferences and AsyncStorage cannot share a transaction.
    // Invalidate native routing BEFORE this Save can change the active root;
    // until the post-save snapshot commits, a Drive Inbox reply fails closed
    // instead of using the old vault. This is intentionally done for every
    // Save: the short no-route window is harmless even when only API settings
    // changed, and eliminates a fragile field-by-field race decision.
    try {
      // Read first so a transient settings failure cannot clear a known-good
      // native mirror without an authoritative snapshot to restore from.
      captureVaultContext(await getSettings());
      await captureNotification.clearVaultContext();
    } catch (e: unknown) {
      setPickerError(errorMessage(e, "Couldn't safely prepare Drive Inbox routing"));
      return;
    }
    const result = await saveSettingsWithKeys(
      form,
      { karakeep: pendingKarakeepKey },
      { getSettings, saveSettings, setKarakeepApiKey },
    );
    // Apply keysWritten BEFORE checking `ok` — key writes are sequential, so
    // a later one can reject after earlier ones already succeeded. Skipping
    // this on failure would leave an actually-stored key showing as
    // unconfigured with its typed value stuck in the field.
    if (result.keysWritten.karakeep) {
      setPendingKarakeepKey("");
      setKarakeepKeyConfigured(true);
    }
    // Always read back after saveSettingsWithKeys, including its error path:
    // a later key write can fail after the settings blob already committed. We
    // may restore only the context that is CURRENTLY durable, never the prior
    // one blindly.
    let routingError: string | null = null;
    try {
      const persisted = await getSettings();
      // The folder just saved belongs to the active profile; a later profile
      // change must not write the pre-save root back over it.
      setVaultProfiles(normaliseVaultProfileState({
        profiles: persisted.vaultProfiles,
        activeProfileId: persisted.activeVaultProfileId,
        legacyCaptureFolderPath: persisted.captureFolderPath,
      }));
      const vaultContext = captureVaultContext(persisted);
      await captureNotification.setVaultContext(vaultContext.profileId, vaultContext.rootUri);
    } catch (e: unknown) {
      // Native context remains cleared. Do not restore priorVaultContext here:
      // Settings may already point at a different root despite a later key
      // write failure, and restoring it would misroute a car reply.
      routingError = errorMessage(e, "Drive Inbox routing is unavailable until Settings can resync");
    }
    if (!result.ok) {
      setPickerError(routingError ?? result.error);
      return;
    }
    if (routingError) {
      setPickerError(routingError);
      return;
    }
    setSaved(true);

    if (form.captureFolderPath.trim()) void sweepPreVaultNotes();
  };

  // Pre-vault migration (#172): sweeps on EVERY save or folder pick that leaves a real
  // vault folder configured, not just the first — migratePreVaultNotes is
  // cheap and self-guarding when there's nothing to do (empty internal
  // root, or source === target when no folder is configured), so this is
  // also the retry path for a note a PRIOR sweep failed to move (a
  // transient read error, a revoked SAF grant that's since been re-granted,
  // etc.) — those notes must not stay invisible forever just because the
  // first attempt already ran once.
  const sweepPreVaultNotes = async () => {
    try {
      const migration = await migratePreVaultNotes();
      if (migration.migrated > 0 || migration.failed > 0) {
        const parts: string[] = [];
        if (migration.migrated > 0) {
          parts.push(
            `Moved ${migration.migrated} earlier capture${migration.migrated === 1 ? "" : "s"} into ${migration.targetUri ? folderName(migration.targetUri) : "your vault"}`,
          );
        }
        if (migration.failed > 0) {
          parts.push(
            `${migration.failed} couldn't be moved and stayed on-device`,
          );
        }
        setMigrationMessage(parts.join(" — "));
      }
    } catch (e: unknown) {
      setMigrationMessage(
        errorMessage(e, "Couldn't check for earlier captures to migrate"),
      );
    }
  };

  // Clear flips UI state only AFTER the keychain write confirms — a reject
  // must not show "cleared" while the key is still stored.
  const clearKarakeepKey = async () => {
    const result = await clearApiKey(setKarakeepApiKey);
    if (result.ok) {
      setKarakeepKeyConfigured(false);
      setPendingKarakeepKey("");
    } else {
      setPickerError(result.error);
    }
  };

  /** Reload the visible form after its import transaction has made settings
   * durable. Native routing is published only from this read-back snapshot. */
  const reloadImportedSettings = async () => {
    const settings = await getSettings();
    const vaultContext = captureVaultContext(settings);
    setForm(formStateFromSettings(settings, settings.persistentNotificationEnabled));
    setVaultProfiles(normaliseVaultProfileState({
      profiles: settings.vaultProfiles,
      activeProfileId: settings.activeVaultProfileId,
      legacyCaptureFolderPath: settings.captureFolderPath,
    }));
    await captureNotification.setVaultContext(vaultContext.profileId, vaultContext.rootUri);
  };

  /** The transfer section delegates its durable write here because a vault
   * import has the same cross-store transaction boundary as profile switching:
   * clear native routing before AsyncStorage can point at a new vault, restore
   * only after a failed write proves the old snapshot remains durable, then
   * publish the read-back imported snapshot. */
  const importSettings = async (current: Settings, imported: Settings) => {
    const priorContext = captureVaultContext(current);
    // savePersistedOnly normalises a legacy `captureFolderPath` into the
    // active profile root. That can change receipt routing even when the
    // pre-write imported profile array appears unchanged, so every import
    // must fail closed before it persists any imported settings.
    await captureNotification.clearVaultContext();
    try {
      await savePersistedOnly(imported);
    } catch (e: unknown) {
      // The import write rejected, so `current` remains the only known
      // durable routing snapshot. Restore it best-effort; never guess.
      try {
        await captureNotification.setVaultContext(priorContext.profileId, priorContext.rootUri);
      } catch {
        // Native remains fail-closed if restoration itself is unavailable.
      }
      throw e;
    }
    // A persistence success may still be followed by a failed read or native
    // publish. In either case the imported root is durable, so leave native
    // routing cleared rather than restoring the old vault.
    await reloadImportedSettings();
  };

  /**
   * Atomic toggle for the persistent capture notification. Turning ON
   * requires POST_NOTIFICATIONS grant — if denied, the toggle stays off
   * and the user sees a snackbar. Turning OFF stops the service
   * immediately. Form state is updated only after the native call
   * succeeds so the UI never lies about what's actually running.
   */
  const handleToggleNotification = async (next: boolean) => {
    if (!form) return;
    const result = await toggleNotification(next, captureNotification);
    if (!result.ok) {
      setPickerError(result.error);
      return;
    }
    setForm({ ...form, persistentNotificationEnabled: next });
    await persistNotificationHint(next, { getSettings, savePersistedOnly });
  };

  const handleDismissBanner = async () => {
    await dismissMigrationBanner();
    setShowBanner(false);
  };

  /**
   * Open Android's Storage Access Framework folder picker. Returns a
   * `content://...tree/...` URI the OS has granted persistent permission
   * to. Typically the user picks their Syncthing-watched folder so
   * captures land where the workstation can see them.
   *
   * iOS has no SAF equivalent; the text field is the only path there.
   * Carnet is Android-first per the README.
   */
  const pickCaptureFolder = async () => {
    if (!form || !vaultProfiles) return;
    if (Platform.OS !== "android") return;
    let picked: string;
    try {
      const res = await StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!res.granted || !res.directoryUri) return;
      picked = res.directoryUri;
    } catch (e: unknown) {
      // Surface via Snackbar — do NOT write the error into the path field
      // (that would persist a broken capture folder on the next Save).
      setPickerError(errorMessage(e, "Folder picker failed"));
      return;
    }
    // A pick takes effect at once. Waiting for Save at the end of the page lost
    // the folder whenever someone left first, and notes stayed in the sandbox.
    // Other unsaved fields stay unsaved.
    const readProfiles = async () => {
      const s = await getSettings();
      return normaliseVaultProfileState({
        profiles: s.vaultProfiles,
        activeProfileId: s.activeVaultProfileId,
        legacyCaptureFolderPath: s.captureFolderPath,
      });
    };
    let landed = false;
    try {
      // Read again: a vault switch or addition may have finished after this
      // handler was rendered, and its result must not be written over.
      const current = await readProfiles();
      const previous = activeVaultProfile(current).rootUri;
      await persistVaultProfiles(setActiveVaultRoot(current, picked));
      landed = true;
      setMigrationMessage(
        previous && previous !== picked
          ? `Notes now save to ${folderName(picked)}. Notes already in ${folderName(previous)} stay there.`
          : `Notes now save to ${folderName(picked)}`,
      );
    } catch (e: unknown) {
      // The write may have landed before the failure (native routing comes
      // after it), so report and show what is durable.
      try {
        const durable = await readProfiles();
        setVaultProfiles(durable);
        landed = activeVaultProfile(durable).rootUri === picked;
      } catch {
        // Keep the last known profiles.
      }
      setPickerError(errorMessage(e, landed ? "Folder saved" : "Couldn't save the folder"));
    }
    // Also replaces typed text; after a failure it stays as a draft for Save.
    setForm((current) => current && { ...current, captureFolderPath: picked });
    if (landed) void sweepPreVaultNotes();
  };

  /** New profiles need their own SAF picker: their root must be the granted
   * tree URI, not the display-only label shown by captureFolderLabel(). */
  const pickNewVaultFolder = async () => {
    if (Platform.OS !== "android") return;
    try {
      const res = await StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (res.granted && res.directoryUri) {
        setNewVaultRoot(res.directoryUri);
      }
    } catch (e: unknown) {
      setPickerError(errorMessage(e, "Folder picker failed"));
    }
  };

  const persistVaultProfiles = async (next: VaultProfileState) => {
    const settings = await getSettings();
    const prior = captureVaultContext(settings);
    const active = activeVaultProfile(next);
    const changesActiveContext = prior.profileId !== active.id || prior.rootUri !== active.rootUri;
    if (changesActiveContext) {
      // Clear first: after the following persistence succeeds no native reply
      // can still carry the old profile while the new root is durable.
      await captureNotification.clearVaultContext();
    }
    try {
      await savePersistedOnly(withVaultProfileState(settings, next));
    } catch (e: unknown) {
      if (changesActiveContext) {
        // Persistence failed, so the known old Settings snapshot remains the
        // safe routing target. Best-effort restoration avoids needless drops.
        try {
          await captureNotification.setVaultContext(prior.profileId, prior.rootUri);
        } catch {
          // Leave native routing unavailable rather than guessing.
        }
      }
      throw e;
    }
    if (changesActiveContext) {
      try {
        await captureNotification.setVaultContext(active.id, active.rootUri);
      } catch (e: unknown) {
        // The new settings are durable; restoring `prior` now would send a
        // reply to the wrong vault. Keep the cleared native state and surface
        // the failure instead.
        throw new Error(errorMessage(e, "Vault changed, but Drive Inbox routing is unavailable"));
      }
    }
    // This comes only after the durable native transition, so UI-active and
    // receipt-time routing cannot disagree.
    setVaultProfiles(next);
    setForm((current) => current && vaultProfiles
      ? { ...current, captureFolderPath: folderAfterProfileChange(current.captureFolderPath, vaultProfiles, next) }
      : current);
  };

  /** Run `change` now, or only after the user agrees to lose the unsaved folder. */
  const confirmFolderDiscard = (change: () => void) => {
    if (vaultProfiles && hasPendingFolder(form.captureFolderPath, vaultProfiles)) {
      setDiscardThen({ run: change });
      return;
    }
    change();
  };

  const switchVault = async (profileId: string) => {
    if (!vaultProfiles) return;
    try {
      await persistVaultProfiles(setActiveVaultProfile(vaultProfiles, profileId));
      setSaved(true);
    } catch (e: unknown) {
      setPickerError(errorMessage(e, "Couldn't switch vault"));
    }
  };

  const addVault = async () => {
    if (!vaultProfiles) return;
    const name = newVaultName.trim();
    if (!name) {
      setPickerError("Give the new vault a name.");
      return;
    }
    try {
      const id = `vault-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const next = addVaultProfile(vaultProfiles, {
        id,
        name,
        rootUri: newVaultRoot.trim(),
        createdAt: Date.now(),
      });
      await persistVaultProfiles(next);
      setNewVaultName("");
      setNewVaultRoot("");
      setAddingVault(false);
      setSaved(true);
    } catch (e: unknown) {
      setPickerError(errorMessage(e, "Couldn't add vault"));
    }
  };

  const removeVault = async (profileId: string) => {
    if (!vaultProfiles) return;
    try {
      await persistVaultProfiles(removeVaultProfile(vaultProfiles, profileId));
      setSaved(true);
    } catch (e: unknown) {
      setPickerError(errorMessage(e, "Couldn't remove vault"));
    }
  };

  const keepStorageInView = (e: LayoutChangeEvent) => {
    if (!followStorageRef.current) return;
    scrollRef.current?.scrollTo({ y: e.nativeEvent.layout.y, animated: false });
  };

  return (
    <View style={styles.screen}>
      <ScrollView
        ref={scrollRef}
        testID="settings-scroll"
        contentContainerStyle={styles.content}
        onScrollBeginDrag={() => {
          followStorageRef.current = false;
        }}
      >
        <Banner
          visible={showBanner}
          actions={[
            {
              label: "OK, got it",
              onPress: handleDismissBanner,
            },
          ]}
          icon="information"
        >
          navetted has been replaced by OmniRoute. Configure your OmniRoute key
          below to continue capturing.
        </Banner>

        {/* Appearance — light/dark follows the OS unless pinned here. Applies
            instantly (no Save tap); persisted via themePreference, not the
            settings blob, so App.tsx can read it at cold start. */}
        <Text variant="titleMedium">Appearance</Text>
        <SegmentedButtons
          value={themePreference.preference}
          onValueChange={(v) =>
            themePreference.setPreference(v as ThemePreference)
          }
          buttons={[
            { value: "system", label: "System", icon: "theme-light-dark" },
            { value: "light", label: "Light", icon: "white-balance-sunny" },
            { value: "dark", label: "Dark", icon: "weather-night" },
          ]}
          style={{ marginBottom: spacing.sm }}
        />

        <View style={styles.notificationSection}>
          <List.Item
            title="AI features"
            description={
              aiOn
                ? "Captures are tidied by the provider you set up below"
                : "Off — captures are saved just as you write them"
            }
            left={(p) => <List.Icon {...p} icon="auto-fix" />}
            right={() => (
              <Switch
                accessibilityLabel="AI features"
                value={aiOn}
                onValueChange={(next) => void toggleAi(next)}
              />
            )}
            style={styles.notificationRow}
          />
          <HelperText type="info" visible>
            Optional. Needs your own AI provider or API key. Turning this off keeps the
            provider and keys you saved.
          </HelperText>
        </View>

        {aiOn ? <LlmProviderSection theme={theme} onError={setPickerError} /> : null}

        <Text
          variant="titleMedium"
          style={styles.sectionTitle}
          onLayout={keepStorageInView}
        >
          Storage
        </Text>
        {vaultProfiles && vaultProfiles.profiles.length > 1 && (
          <>
            <HelperText type="info" visible>
              Vault profiles only register folders in Carnet. Removing one never deletes or moves its files.
            </HelperText>
            {vaultProfiles.profiles.map((profile) => (
              <List.Item
                key={profile.id}
                title={profile.name}
                description={captureFolderLabel(profile.rootUri) || "App sandbox folder"}
                onPress={() => {
                  // Re-selecting the active vault keeps the draft, so no prompt.
                  if (profile.id === vaultProfiles.activeProfileId) void switchVault(profile.id);
                  else confirmFolderDiscard(() => void switchVault(profile.id));
                }}
                right={() => profile.id === vaultProfiles.activeProfileId ? <Text>Active</Text> : null}
              />
            ))}
            <Button
              mode="text"
              compact
              onPress={() => confirmFolderDiscard(() => void removeVault(vaultProfiles.activeProfileId))}
            >
              Remove active profile
            </Button>
          </>
        )}
        <HelperText type="info" visible>
          Where notes are saved — point this at your Syncthing-watched vault
          folder so captures sync to your workstation.
        </HelperText>
        <TextInput
          {...caretProps(theme)}
          label="Capture folder"
          mode="outlined"
          autoCapitalize="none"
          autoCorrect={false}
          value={captureFolderLabel(form.captureFolderPath)}
          onChangeText={(v) => update({ captureFolderPath: v })}
          placeholder="(app sandbox folder by default)"
        />
        <HelperText type="info" visible>
          Tap Pick folder to choose through the Android system picker — that
          grants Carnet access to the folder, and is the reliable way to use
          shared storage (e.g. a Syncthing folder). A typed path only works
          where the app can already read, which on current Android it usually
          can&apos;t. Carnet creates Ideas/, Journal/, Notes/, People/, Photos/
          directly inside the chosen folder — pick the folder you want those to
          live in, not the parent.
        </HelperText>
        {vaultProfiles && hasPendingFolder(form.captureFolderPath, vaultProfiles) && (
          <HelperText type="error" visible>
            Not saved yet. Tap Save at the bottom of this page.
          </HelperText>
        )}
        <View style={styles.folderRow}>
          <Button
            mode="text"
            icon="folder-open"
            compact
            onPress={pickCaptureFolder}
            style={styles.folderBtn}
          >
            Pick folder
          </Button>
          {form.captureFolderPath.length > 0 && (
            <Button
              mode="text"
              compact
              onPress={() => update({ captureFolderPath: "" })}
              style={styles.folderBtn}
            >
              Reset to default
            </Button>
          )}
        </View>
        {vaultProfiles && (
          <Button
            mode="text"
            icon={addingVault ? "close" : "plus"}
            compact
            onPress={() => setAddingVault((open) => !open)}
            style={styles.folderBtn}
          >
            {addingVault ? "Cancel adding a vault" : "Add another vault"}
          </Button>
        )}
        {vaultProfiles && addingVault && (
          <>
            <TextInput
              {...caretProps(theme)}
              label="New vault name"
              accessibilityLabel="New vault name"
              mode="outlined"
              value={newVaultName}
              onChangeText={setNewVaultName}
            />
            <TextInput
              {...caretProps(theme)}
              label="New vault folder"
              accessibilityLabel="New vault folder"
              mode="outlined"
              autoCapitalize="none"
              autoCorrect={false}
              value={newVaultRoot}
              onChangeText={setNewVaultRoot}
              placeholder="(app sandbox folder by default)"
            />
            {Platform.OS === "android" && (
              <Button
                mode="text"
                icon="folder-open"
                compact
                onPress={() => void pickNewVaultFolder()}
              >
                Pick new vault folder
              </Button>
            )}
            <Button mode="text" compact onPress={() => void addVault()}>
              Add vault profile
            </Button>
          </>
        )}

        <View style={styles.notificationSection}>
          <Text variant="titleMedium" style={styles.promptSectionTitle}>
            Karakeep
          </Text>
          <HelperText type="info" visible>
            Export notes to a self-hosted Karakeep instance. Leave the URL blank
            to hide the "Send to Karakeep" action.
          </HelperText>
          <TextInput
            {...caretProps(theme)}
            label="Karakeep URL"
            mode="outlined"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={form.karakeepUrl}
            onChangeText={(v) => update({ karakeepUrl: v })}
          />
          <HelperText type="info" visible>
            Karakeep base URL — must start with https:// (e.g.
            https://karakeep.example.com). The /api/v1 path is added automatically.
          </HelperText>

          <TextInput
            {...caretProps(theme)}
            label={apiKeyFieldLabel(
              "Karakeep API key",
              karakeepKeyConfigured,
              pendingKarakeepKey.length,
            )}
            mode="outlined"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            placeholder={apiKeyFieldPlaceholder(
              karakeepKeyConfigured,
              "Generate in Karakeep → User Settings → API Keys",
            )}
            value={pendingKarakeepKey}
            onChangeText={setPendingKarakeepKey}
          />
          <HelperText type="info" visible>
            Stored in the secure keychain. The existing key is never shown again.
          </HelperText>
          {karakeepKeyConfigured && (
            <Button
              mode="text"
              compact
              onPress={clearKarakeepKey}
              style={styles.clearKey}
            >
              Clear key
            </Button>
          )}
        </View>

        <View style={styles.notificationSection}>
          <Text variant="titleMedium" style={styles.promptSectionTitle}>
            {aiOn ? "AI behavior" : "Notes and audio"}
          </Text>
          <List.Item
            title="Auto-transcribe audio on save"
            description={
              form.autoTranscribeOnSave
                ? "Every audio capture is transcribed on-device automatically"
                : "Off — tap Transcribe per note instead"
            }
            left={(p) => <List.Icon {...p} icon="text-recognition" />}
            right={() => (
              <Switch
                value={form.autoTranscribeOnSave}
                onValueChange={(next) =>
                  update({ autoTranscribeOnSave: next })
                }
              />
            )}
            style={styles.notificationRow}
          />
          <HelperText type="info" visible>
            Runs on this device; no AI provider is needed.
          </HelperText>
          {aiOn ? (
            <>
              <List.Item
                title="Preview ideas before saving"
                description={
                  form.previewBeforeSave
                    ? "Idea captures wait for enrichment, then you review + Save"
                    : "Off — ideas save instantly and enrich in the background"
                }
                left={(p) => <List.Icon {...p} icon="eye-check" />}
                right={() => (
                  <Switch
                    value={form.previewBeforeSave}
                    onValueChange={(next) => update({ previewBeforeSave: next })}
                  />
                )}
                style={styles.notificationRow}
              />
              <HelperText type="info" visible>
                Default off: an idea is written to your vault the moment you tap Save,
                and the AI structures it afterwards. Turn on to vet the AI's version
                before it lands. Contacts always preview regardless of this setting.
              </HelperText>
              <List.Item
                title="Reuse existing vault tags"
                description={
                  form.useExistingTagsForAutoTag
                    ? "Auto-tagging prefers tags your vault already uses"
                    : "Off — tags are suggested from the content alone"
                }
                left={(p) => <List.Icon {...p} icon="tag-multiple" />}
                right={() => (
                  <Switch
                    value={form.useExistingTagsForAutoTag}
                    onValueChange={(next) =>
                      update({ useExistingTagsForAutoTag: next })
                    }
                  />
                )}
                style={styles.notificationRow}
              />
              <HelperText type="info" visible>
                Shows the AI the tags already in your vault so it reuses "dev" instead
                of adding "development" alongside it. It can still create a new tag
                when nothing fits.
              </HelperText>
            </>
          ) : null}
          <List.Item
            title="Rich text editor (beta)"
            description={
              form.richEditorOptIn
                ? "On — saving can rewrite parts of a note"
                : "Off — notes are edited as Markdown"
            }
            left={(p) => <List.Icon {...p} icon="format-text" />}
            right={() => (
              <Switch
                accessibilityLabel="Rich text editor (beta)"
                value={form.richEditorOptIn}
                onValueChange={(next) => update({ richEditorOptIn: next })}
              />
            )}
            style={styles.notificationRow}
          />
          <HelperText type="info" visible>
            Experimental. An edited save can change underscores, {"<"} and &amp; signs,
            math, custom checkboxes and some links. Leave off for notes you care about.
          </HelperText>
          <TextInput
            {...caretProps(theme)}
            label="Extra Dataview inline prefixes, comma-separated"
            accessibilityLabel="Extra Dataview inline prefixes, comma-separated"
            mode="outlined"
            autoCapitalize="none"
            autoCorrect={false}
            value={form.dataviewPrefixesText}
            onChangeText={(v) => update({ dataviewPrefixesText: v })}
          />
          <HelperText type="info" visible>
            Only if your vault sets a custom Dataview inline prefix (e.g. dv:).
            "=" and "$=" are always covered.
          </HelperText>
        </View>

        <View style={styles.notificationSection}>
          <Text variant="titleMedium" style={styles.promptSectionTitle}>
            Voice input
          </Text>
          <HelperText type="info" visible>
            On-device dictation needs Google's English voice model. Check whether
            it's installed and pull it from inside the app — no Play Store trip.
          </HelperText>
          <VoiceSetupCheck />
        </View>

        {/* Absent from the Google Play build, which leaves the native module out
            (plugins/releaseChannel.js), and from Expo Go. */}
        {captureNotification.isAvailable() ? (
          <View style={styles.notificationSection}>
            <Text variant="titleMedium" style={styles.promptSectionTitle}>
              Capture surfaces
            </Text>
            <List.Item
              title="Persistent capture notification"
              description={
                form.persistentNotificationEnabled
                  ? "Always-on quick-capture row in the notification shade"
                  : "Off — turn on for one-tap capture from anywhere"
              }
              left={(p) => <List.Icon {...p} icon="bell-ring-outline" />}
              right={() => (
                <Switch
                  value={form.persistentNotificationEnabled}
                  onValueChange={handleToggleNotification}
                />
              )}
              style={styles.notificationRow}
            />
          </View>
        ) : null}

        {aiOn ? (
          <PromptOverridesSection
            overrides={form.promptOverrides}
            onChange={(next) => update({ promptOverrides: next })}
          />
        ) : null}

        <SettingsTransferSection
          onImportSettings={importSettings}
          onError={setPickerError}
        />

        <DiagnosticsSection />

        <SafTailReviewSection />

        <AboutSection onError={setPickerError} />

        <Button mode="contained" onPress={save} style={styles.save}>
          Save
        </Button>
      </ScrollView>

      {/* Outside the ScrollView: inside it, a Snackbar sits at the bottom of the
          page content, off screen until the user scrolls all the way down. */}
      <Snackbar
        visible={saved}
        onDismiss={() => setSaved(false)}
        duration={2500}
      >
        Settings saved
      </Snackbar>

      <Snackbar
        visible={pickerError !== null}
        onDismiss={() => setPickerError(null)}
        duration={5000}
      >
        {pickerError ?? ""}
      </Snackbar>

      <Snackbar
        visible={migrationMessage !== null}
        onDismiss={() => setMigrationMessage(null)}
        duration={6000}
      >
        {migrationMessage ?? ""}
      </Snackbar>

      <Portal>
        <DiscardFolderDialog
          theme={theme}
          visible={discardThen !== null}
          onKeepEditing={() => setDiscardThen(null)}
          onDiscard={() => {
            setDiscardThen(null);
            discardThen?.run();
          }}
        />
      </Portal>
    </View>
  );
}


const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  screen: { flex: 1 },
  content: { padding: 16, gap: 4 },
  save: { marginTop: 12 },
  clearKey: { alignSelf: "flex-start", marginTop: 4 },
  folderRow: { flexDirection: "row", gap: 8, marginTop: 4, flexWrap: "wrap" },
  folderBtn: { alignSelf: "flex-start" },
  notificationSection: { marginTop: 16 },
  notificationRow: { paddingHorizontal: 0 },
  sectionTitle: { paddingHorizontal: 0, paddingTop: 16 },
  promptSectionTitle: { paddingHorizontal: 0, paddingTop: 8 },
});

/**
 * The Settings "Capture folder" field is a draft until Save: it belongs to the
 * profile that was active when it was picked or typed. These helpers keep that
 * draft across profile changes that leave the active profile alone, and never
 * carry it over to a different one.
 */

import { activeVaultProfile, type VaultProfileState } from "./vaultProfiles";

/** True when the field differs from the active profile's saved root. */
export function hasPendingFolder(formPath: string, saved: VaultProfileState): boolean {
  return formPath.trim() !== activeVaultProfile(saved).rootUri;
}

/** What the field should show once `next` has replaced `prior`. */
export function folderAfterProfileChange(
  formPath: string,
  prior: VaultProfileState,
  next: VaultProfileState,
): string {
  const active = activeVaultProfile(next);
  const keepDraft =
    activeVaultProfile(prior).id === active.id && hasPendingFolder(formPath, prior);
  return keepDraft ? formPath : active.rootUri;
}

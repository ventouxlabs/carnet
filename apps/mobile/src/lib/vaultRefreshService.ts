import { getSettings } from "./settings";
import { captureVaultContext, type VaultContext } from "./vaultContext";
import { loadCachedNoteIndex, refreshNoteIndex, type NoteIndex } from "./vault";
import { resolveContextRoot } from "./vaultRoot";
import { createVaultRefreshCoordinator } from "./vaultRefreshCoordinator";
import { publishVaultDataChange } from "./vaultDataChanges";

import { noteIndexKey } from "./vaultStorageKeys";

const coordinator = createVaultRefreshCoordinator(Date.now);

/** Reconcile the profile active when this call begins. Never throws to UI callers.
 *
 * Open screens hear about it (vaultDataChanges.ts) once per scan that actually
 * ran: a throttled call changed nothing, and a call that joined a running scan
 * leaves the announcement to the call that started it. */
export async function refreshActiveVault(context?: VaultContext): Promise<NoteIndex | null> {
  const captured = context ?? captureVaultContext(await getSettings());
  const root = resolveContextRoot(captured);
  let scanned = false;
  await coordinator.refresh(noteIndexKey(captured.profileId, root.uri), async () => {
    await refreshNoteIndex(captured.profileId, root);
    scanned = true;
  });
  if (scanned) publishVaultDataChange({ vaults: [captured], queue: false });
  return loadCachedNoteIndex(captured.profileId, root);
}

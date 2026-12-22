/**
 * "Something a screen may be showing has changed" — one signal for the two
 * background jobs that finish while a screen is already open: a vault refresh
 * (vaultRefreshService.ts) and a capture-queue drain (queue.ts). Screens load
 * on navigation focus, and neither job causes a focus event, so without this an
 * open screen kept its old contents until the user left and came back.
 *
 * A bare ping, not a payload: the index cache and the queue stay the single
 * source of truth and a listener re-reads them. Listeners must only READ — one
 * that started a refresh or a drain in response could feed itself.
 */
import type { VaultContext } from "./vaultContext";

export interface VaultDataChange {
  /** Vaults whose cached note index may have changed. Empty = queue only. */
  vaults: readonly VaultContext[];
  /** True when queue rows were added, removed or marked failed. */
  queue: boolean;
}

type Listener = (change: VaultDataChange) => void;
const listeners = new Set<Listener>();

/** Returns the unsubscribe function. */
export function subscribeVaultDataChanges(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Call only after the change is in storage — listeners read it back at once. */
export function publishVaultDataChange(change: VaultDataChange): void {
  for (const listener of [...listeners]) {
    try {
      listener(change);
    } catch {
      // A broken listener must not fail a refresh or a drain, nor its siblings.
    }
  }
}

/** Profile AND root: replacing a profile's folder keeps the id, not the vault. */
export function changeCoversVault(
  change: VaultDataChange,
  context: VaultContext,
): boolean {
  return change.vaults.some(
    (vault) => vault.profileId === context.profileId && vault.rootUri === context.rootUri,
  );
}

export interface VaultReloader {
  /** Re-read and apply, unless a write is open (then: once it closes). */
  reload: () => Promise<void>;
  /** Hold reloads while the screen shows an optimistic edit the storage does not
   * have yet, and drop any read already under way. Returns the release. */
  beginWrite: () => () => void;
}

/**
 * Re-read one screen's data after a change. A result is applied only when it is
 * still the newest read, the screen still shows the same vault (contexts compare
 * by identity: each screen load captures a fresh one), and no write is open.
 */
export function createVaultReloader<T>(
  getContext: () => VaultContext | null,
  load: (context: VaultContext) => Promise<T | null>,
  apply: (data: T) => void,
): VaultReloader {
  let ticket = 0;
  let owed = false;
  let writes = 0;

  const reload = async (): Promise<void> => {
    owed = true;
    if (writes > 0) return;
    const mine = ++ticket;
    const context = getContext();
    const data = context ? await load(context).catch(() => null) : null;
    if (mine !== ticket) return; // a newer read or a write took over
    owed = false;
    if (data !== null && getContext() === context) apply(data);
  };

  return {
    reload,
    beginWrite: () => {
      writes += 1;
      ticket += 1;
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        writes -= 1;
        if (writes === 0 && owed) void reload();
      };
    },
  };
}

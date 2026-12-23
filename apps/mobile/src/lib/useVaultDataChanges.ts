/** React bindings for {@link subscribeVaultDataChanges}. */
import { useCallback, useEffect, useRef, type RefObject } from "react";

import { loadCachedNoteIndex, type NoteIndex } from "./vault";
import {
  changeCoversVault,
  createVaultReloader,
  subscribeVaultDataChanges,
  type VaultReloader,
} from "./vaultDataChanges";
import type { VaultContext } from "./vaultContext";
import { resolveContextRoot } from "./vaultRoot";
import { readNote } from "./writer";

/**
 * Repaint an open screen from the cached note index when a refresh or a drain
 * changes the vault it is showing. Cache-only, so it never starts a vault scan.
 * `contextRef` is the vault on screen (null while there is none).
 */
export function useVaultIndexUpdates(
  contextRef: RefObject<VaultContext | null>,
  apply: (index: NoteIndex) => void,
): VaultReloader {
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  }, [apply]);

  const mountedRef = useRef(false);
  const reloaderRef = useRef<VaultReloader | null>(null);
  reloaderRef.current ??= createVaultReloader(
    () => (mountedRef.current ? contextRef.current : null),
    async (context) => loadCachedNoteIndex(context.profileId, resolveContextRoot(context)),
    (index) => applyRef.current(index),
  );
  const reloader = reloaderRef.current;

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribeVaultDataChanges((change) => {
      const context = contextRef.current;
      if (context && changeCoversVault(change, context)) void reloader.reload();
    });
    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, [contextRef, reloader]);

  return reloader;
}

/** Run `onChange` whenever queue rows are added, removed or marked failed. */
export function useQueueChanges(onChange: () => void): void {
  useEffect(
    () =>
      subscribeVaultDataChanges((change) => {
        if (change.queue) onChange();
      }),
    [onChange],
  );
}

/**
 * Re-read an open note when a refresh or a drain changes its vault — e.g. the
 * drain enriched the very note on screen. While `blocked` (the note is being
 * edited, or an action is rewriting it) nothing is replaced; the re-read waits
 * until that ends. A failed read leaves the note as it is.
 *
 * Returns a `beginWrite` for a write too brief to be worth a busy state.
 */
export function useOpenNoteUpdates(args: {
  filepath: string;
  vaultContext: VaultContext;
  blocked: boolean;
  onContent: (content: string) => void;
}): VaultReloader["beginWrite"] {
  const { filepath, vaultContext, blocked } = args;
  const onContentRef = useRef(args.onContent);
  useEffect(() => {
    onContentRef.current = args.onContent;
  });

  const reloaderRef = useRef<VaultReloader | null>(null);
  useEffect(() => {
    let mounted = true;
    const reloader = createVaultReloader(
      () => (mounted ? vaultContext : null),
      () => readNote(filepath),
      (content) => onContentRef.current(content),
    );
    reloaderRef.current = reloader;
    const unsubscribe = subscribeVaultDataChanges((change) => {
      if (changeCoversVault(change, vaultContext)) void reloader.reload();
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [filepath, vaultContext]);

  // After the effect above on purpose: it opens the write on that reloader.
  useEffect(
    () => (blocked ? reloaderRef.current?.beginWrite() : undefined),
    [blocked, filepath, vaultContext],
  );

  return useCallback(() => reloaderRef.current?.beginWrite() ?? (() => undefined), []);
}

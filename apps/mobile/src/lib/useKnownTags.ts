/** Tag autocomplete suggestions from the active vault's tag index, reloaded
 * each time the screen regains focus. */

import { useEffect, useRef, useState } from "react";

import { getSettings } from "./settings";
import { getTagIndex } from "./vault";
import { captureVaultContext, type VaultContext } from "./vaultContext";
import { resolveContextRoot } from "./vaultRoot";

interface FocusSource {
  addListener: (event: "focus", cb: () => void) => () => void;
}

export function useKnownTags(navigation: FocusSource): string[] {
  const [knownTags, setKnownTags] = useState<string[]>([]);
  // The autocomplete index belongs to one vault. Its identity guard prevents
  // a slow A read from repainting the suggestions after focus returns under B.
  const tagVaultContextRef = useRef<VaultContext | null>(null);

  useEffect(() => {
    let active = true;
    let request = 0;
    const reloadTags = (): void => {
      // Clear A's values before awaiting B's settings/index reads. The
      // autocomplete is optional, so an empty list is safer than cross-vault
      // suggestions while the new profile loads.
      tagVaultContextRef.current = null;
      setKnownTags([]);
      const ticket = ++request;
      void getSettings()
        .then((settings) => captureVaultContext(settings))
        .then((context) => {
          if (!active) return;
          tagVaultContextRef.current = context;
          return getTagIndex(context.profileId, resolveContextRoot(context))
            .then((index) => ({ context, index }));
        })
        .then((result) => {
          if (
            active && result && request === ticket &&
            tagVaultContextRef.current === result.context
          ) {
            const { index } = result;
            setKnownTags(index.tags.map((entry) => entry.tag));
          }
        })
        .catch(() => {});
    };
    reloadTags();
    const unsubscribe = navigation.addListener("focus", reloadTags);
    return () => {
      active = false;
      tagVaultContextRef.current = null;
      unsubscribe();
    };
  }, [navigation]);

  return knownTags;
}

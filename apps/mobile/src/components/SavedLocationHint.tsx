import { HelperText } from "react-native-paper";

import { isInternalVaultPath } from "../lib/vaultRoot";

/** Says where a just-saved note really is. Without a picked folder it is in the
 * app sandbox, so telling people to open it in Obsidian would be wrong. */
export function SavedLocationHint({ filepath }: { filepath: string | null }) {
  return (
    <HelperText type="info" visible>
      {filepath && isInternalVaultPath(filepath)
        ? "This note is only inside Carnet. It won't sync, and uninstalling deletes it. To change that, pick a folder in Settings → Storage."
        : "Your note is in your vault folder. Open it in Obsidian to read or edit it."}
    </HelperText>
  );
}

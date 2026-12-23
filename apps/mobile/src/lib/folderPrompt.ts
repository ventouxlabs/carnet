/**
 * The Home prompt that asks for a capture folder. Until one is picked, notes
 * live in the app sandbox: sync tools cannot read them and uninstalling
 * deletes them. "Not now" is remembered so people who want that are not nagged.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

export const FOLDER_PROMPT_DISMISSED_KEY = "carnet.folderPromptDismissed";

export async function shouldPromptForFolder(rootUri: string): Promise<boolean> {
  if (rootUri.trim()) return false;
  try {
    return (await AsyncStorage.getItem(FOLDER_PROMPT_DISMISSED_KEY)) === null;
  } catch {
    // An extra prompt is cheaper than silently leaving notes in the sandbox.
    return true;
  }
}

export async function dismissFolderPrompt(): Promise<void> {
  try {
    await AsyncStorage.setItem(FOLDER_PROMPT_DISMISSED_KEY, "1");
  } catch {
    // Best-effort: the prompt comes back on the next launch.
  }
}

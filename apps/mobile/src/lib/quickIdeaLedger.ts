/**
 * Which file each notification reply was written to. Android redelivers a reply
 * when it stops the app before the headless task finishes, and without this the
 * redelivery writes the same words a second time.
 *
 * Holds a path and a fingerprint, never the note's words.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY = "carnet:quickidea:written";
/** Redelivery follows within minutes, so only the newest replies matter. */
const KEEP = 20;

export interface QuickIdeaWrite {
  id: string;
  filepath: string;
  /** Of the bytes first written: a different one means the note has changed. */
  fingerprint: string;
}

/** FNV-1a plus length: enough to notice a changed note. */
export function fingerprint(markdown: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < markdown.length; i++) {
    hash = Math.imul(hash ^ markdown.charCodeAt(i), 0x01000193);
  }
  return `${markdown.length}-${(hash >>> 0).toString(36)}`;
}

async function load(): Promise<QuickIdeaWrite[]> {
  try {
    const parsed: unknown = JSON.parse((await AsyncStorage.getItem(KEY)) ?? "[]");
    return Array.isArray(parsed) ? (parsed as QuickIdeaWrite[]) : [];
  } catch {
    return [];
  }
}

export async function findQuickIdeaWrite(id: string): Promise<QuickIdeaWrite | null> {
  return (await load()).find((entry) => entry.id === id) ?? null;
}

export async function recordQuickIdeaWrite(entry: QuickIdeaWrite): Promise<void> {
  const others = (await load()).filter((e) => e.id !== entry.id);
  await AsyncStorage.setItem(KEY, JSON.stringify([...others, entry].slice(-KEEP)));
}

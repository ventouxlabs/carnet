/**
 * Keeps the queue drain off saved raw Journal entries while Capture has one open,
 * a day file is being edited, or a Karakeep export is about to write one back.
 *
 * Unlike a note, a day-file entry has no baseline to guard it: the drain replaces
 * whatever is between the entry's markers. If that happens while the user is
 * rewriting the words, Save no longer finds the entry and adds a second one; if a
 * slow reply lands after Save, it replaces the new words with the old ones. The
 * other two write a whole day file from an earlier copy, which would bring the raw
 * entry back after its queue row is gone.
 *
 * In memory: it only has to outlive the screen or export that took it.
 */

import { useEffect } from "react";

let holders = 0;
let taken = 0;

/** Hold the drain off raw Journal entries until the returned function is called. */
export function holdJournalEntries(): () => void {
  holders += 1;
  taken += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
  };
}

/** Null while an entry is held. Otherwise a check that stays true only until the
 * next hold, even if that hold has been released again by the time it is asked. */
export function watchJournalHold(): (() => boolean) | null {
  if (holders > 0) return null;
  const at = taken;
  return () => taken === at;
}

/** Hold for as long as `active` is true and the screen is mounted. */
export function useJournalEntryHold(active: boolean): void {
  useEffect(() => (active ? holdJournalEntries() : undefined), [active]);
}

import { isAiOn } from "./aiAccess";
import { getSettings } from "./settings";

/** The stored switch, for non-UI code. An unreadable store counts as on, which
 * keeps the previous behaviour; dispatcher.ts re-reads before any request. */
export async function isAiEnabled(): Promise<boolean> {
  try {
    return isAiOn(await getSettings());
  } catch {
    return true;
  }
}

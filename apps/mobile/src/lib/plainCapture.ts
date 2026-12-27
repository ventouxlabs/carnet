/**
 * What a capture writes when AI features are off: the user's own words and
 * files, as a finished note. No pending status, marker or queue row.
 */
import { confirmSaveJournal, type ConfirmSaveResult } from "./captureConfirmSave";
import type { AttachmentRef, Place } from "./writer";
import type { Root } from "./vaultRoot";

export function savePlainJournal(input: {
  date: string;
  text: string;
  refs: AttachmentRef[];
  tags: string[];
  location: string | null;
  places: Place[];
  root?: Root;
}): Promise<ConfirmSaveResult> {
  const { text, ...rest } = input;
  return confirmSaveJournal({
    ...rest,
    markdown: `---\ndate: ${input.date}\ntags: [journal]\n---\n\n${text}\n`,
  });
}

/** A shared or taken image with no vision description. `unavailable` adds the
 * line that says a description was meant to be there. */
export function imageStub(input: {
  kind: "shared-image" | "photo";
  slug: string;
  context: string;
  unavailable: boolean;
}): string {
  const shared = input.kind === "shared-image";
  const what = input.unavailable ? `## What's in this\n(Vision enrichment unavailable — see image.)\n\n` : "";
  return (
    `---\ncreated: ${new Date().toISOString()}\nkind: ${input.kind}\n` +
    `tags: [${shared ? "shared, image" : "photo"}]\n---\n` +
    `# ${shared ? "Shared image" : "Photo"} ${input.slug}\n\n${what}` +
    `## Context\n${input.context || "(none provided)"}`
  );
}

/** A shared link or text kept as it arrived. Callers must sanitize: the text
 * comes from another app. */
export function linkStub(input: { slug: string; url: string; text: string; context: string }): string {
  const { slug, url, text, context } = input;
  return (
    `---\ncreated: ${new Date().toISOString()}\nkind: ${url ? "shared-link" : "shared-text"}\n` +
    `tags: [shared]\n---\n# ${url ? "Shared link" : "Shared text"} ${slug}\n\n` +
    `${url ? `## Source\n<${url}>\n\n` : ""}` +
    `${text && text !== url ? `## Excerpt\n${text}\n\n` : ""}` +
    `## Context\n${context || "(none provided)"}`
  );
}

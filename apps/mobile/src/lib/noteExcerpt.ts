/**
 * Plain-text card previews (PURE — no filesystem access).
 *
 * Cards show two lines of prose, so Markdown syntax is noise there: a journal
 * day would otherwise preview as "## Notes - Walked the canal - Ran into Maya".
 */

const HEADING = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const FENCE = /^\s*(?:`{3,}|~{3,})/;
const BULLET = /^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/;
const QUOTE = /^\s*(?:>\s?)+(?:\[![^\]]+\][-+]?\s*)?/;

/** Drop inline syntax, keeping the words a reader would see. */
function stripInline(text: string): string {
  return text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, "$1")
    .replace(/~~(\S(?:.*?\S)?)~~/g, "$1")
    .replace(/(^|[\s(])\*([^\s*](?:[^*]*[^\s*])?)\*(?=[\s).,;:!?]|$)/g, "$1$2");
}

/** Remove embeds (`![alt](target)`, `![[target]]`) and unwrap links. */
function unwrapLinks(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
}

/**
 * The first `max` characters of a note's prose as one line of plain text.
 *
 * `body` must already be free of frontmatter. Section headings are dropped (the
 * first H1 duplicates the card title, and "Notes" or "14:30" says nothing about
 * the content); list items are separated by a middle dot so they do not run
 * together. A note made only of headings below its title falls back to those,
 * so its card is not left blank.
 */
export function plainExcerpt(body: string, max: number): string {
  const headings: string[] = [];
  let text = "";
  let fenced = false;
  let seenTitle = false;

  for (const line of unwrapLinks(body).split(/\r?\n/)) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      text += ` ${line}`;
      continue;
    }
    if (RULE.test(line)) continue;
    const heading = HEADING.exec(line);
    if (heading) {
      const isTitle = !seenTitle && /^\s{0,3}#\s/.test(line);
      if (isTitle) seenTitle = true;
      else headings.push(stripInline(heading[1]));
      continue;
    }
    const unquoted = line.replace(QUOTE, "");
    const words = stripInline(unquoted.replace(BULLET, "")).trim();
    if (!words) continue;
    text += BULLET.test(unquoted) && text ? ` · ${words}` : ` ${words}`;
  }

  return (text.trim() ? text : headings.join(" · "))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

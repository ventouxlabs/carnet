/** Plain-language copy for Search's list states and group headings. */

export function searchEmptyMessage(opts: { hasQuery: boolean; hasFilters: boolean }): string {
  if (opts.hasQuery) {
    return "No titles or tags match. Try Search inside notes to look through the full text.";
  }
  if (opts.hasFilters) return "Nothing matches these filters — remove one to see more.";
  return "No notes yet — capture something first.";
}

/** Heading above the indexed (title/tag/excerpt) results. */
export function resultsHeading(count: number, hasQuery: boolean): string {
  const noun = count === 1 ? "note" : "notes";
  return hasQuery ? `Matching titles and tags (${count})` : `${count} ${noun}`;
}

/** Heading above full-text body matches. */
export function bodyMatchesHeading(count: number): string {
  return `Found inside notes (${count})`;
}

/** Subtitle explaining what the Ask button does with the shown notes. */
export function askSubtitle(count: number): string {
  return count === 1
    ? "Sends this note's text to your AI provider to answer a question."
    : `Sends the text of these ${count} notes to your AI provider to answer a question.`;
}

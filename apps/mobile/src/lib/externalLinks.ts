/** Web pages Carnet opens in the browser. Nothing from the vault goes in them. */
const REPO_URL = "https://github.com/ventouxlabs/carnet";

export const PRIVACY_POLICY_URL = `${REPO_URL}/blob/main/PRIVACY.md`;

const REPORT_BODY = [
  "What was wrong with the answer (offensive, harmful, misleading)?",
  "",
  "",
  "Which AI provider and model did you use?",
  "",
  "",
  "This page is public. Please leave out private notes and API keys.",
].join("\n");

/** A new-issue form for an AI answer. It takes no arguments on purpose: the page
 * is public, so the question and the answer must never be filled in for the user. */
export function answerReportUrl(): string {
  const title = encodeURIComponent("Report an AI answer");
  return `${REPO_URL}/issues/new?title=${title}&body=${encodeURIComponent(REPORT_BODY)}`;
}

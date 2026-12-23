import { describe, expect, it } from "vitest";
import { PRIVACY_POLICY_URL, answerReportUrl } from "./externalLinks";

describe("externalLinks", () => {
  it("points at the published privacy policy", () => {
    expect(PRIVACY_POLICY_URL).toBe(
      "https://github.com/ventouxlabs/carnet/blob/main/PRIVACY.md",
    );
  });

  it("builds a report form with a fixed title and a warning that it is public", () => {
    const url = new URL(answerReportUrl());
    expect(url.origin + url.pathname).toBe(
      "https://github.com/ventouxlabs/carnet/issues/new",
    );
    expect(url.searchParams.get("title")).toBe("Report an AI answer");
    expect(url.searchParams.get("body")).toContain("This page is public.");
  });
});

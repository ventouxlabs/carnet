import { describe, expect, it } from "vitest";

import { plainExcerpt } from "./noteExcerpt";

const excerpt = (body: string) => plainExcerpt(body, 200);

describe("plainExcerpt", () => {
  it("drops headings and separates list items", () => {
    expect(
      excerpt("# A canal walk\n\n## Notes\n- Walked the canal\n- Ran into Maya\n\n## 14:30\nHome early.\n"),
    ).toBe("Walked the canal · Ran into Maya Home early.");
  });

  it.each([
    ["- [ ] Buy tape\n- [x] Call Sam", "Buy tape · Call Sam"],
    ["> [!note] Keep this\n> and this", "Keep this and this"],
    ["One\n\n---\n\n***\nTwo", "One Two"],
    ["1. First\n2. Second", "1. First 2. Second"],
    ["**Bold**, *soft*, ~~gone~~ and `code`", "Bold, soft, gone and code"],
    ["See [[Maya Lindqvist]] and [[Ideas/x|the plan]]", "See Maya Lindqvist and the plan"],
    ["![[photo.jpg]] ![](../Photos/a.jpg) Text", "Text"],
  ])("cleans %j", (body, expected) => {
    expect(excerpt(body)).toBe(expected);
  });

  it.each([
    "2 * 3 * 4 = 24",
    "snake_case and __init__",
    "#tag at the start",
    "a - b and C# notes",
    "-5 degrees",
  ])("leaves ordinary text alone: %s", (body) => {
    expect(excerpt(body)).toBe(body);
  });

  it("does not treat code comments as headings", () => {
    expect(excerpt("```sh\n# install\nnpm ci\n```")).toBe("# install npm ci");
  });

  it("falls back to section headings when there is no prose", () => {
    expect(excerpt("# Title\n\n## Parts\n## Tools\n")).toBe("Parts · Tools");
    expect(excerpt("# Title only\n")).toBe("");
  });

  it("caps the length after cleaning", () => {
    expect(plainExcerpt(`## Heading\n${"a".repeat(300)}`, 200)).toBe("a".repeat(200));
  });
});

import { describe, expect, it } from "vitest";

import { hasMarkdownTable } from "./markdownTable";

describe("hasMarkdownTable", () => {
  it.each([
    ["piped", "| a | b |\n|---|---|\n| 1 | 2 |"],
    ["no outer pipes", "a | b\n--- | ---\n1 | 2"],
    ["aligned", "| a | b |\n| :--- | ---: |"],
    ["single column", "| a |\n|---|\n| 1 |"],
    ["quoted", "> | a | b |\n> |---|---|"],
    ["indented in a list", "- item\n\n  | a | b |\n  |---|---|"],
    ["CRLF", "| a | b |\r\n|---|---|\r\n"],
  ])("finds a %s table", (_name, markdown) => {
    expect(hasMarkdownTable(markdown)).toBe(true);
  });

  it.each([
    ["plain text", "just a | pipe in a sentence"],
    ["horizontal rule", "text\n\n---\n\nmore"],
    ["setext heading with a pipe", "a | b\n---"],
    ["delimiter with no header row", "\n|---|---|"],
    ["task list", "- [ ] one\n- [x] two"],
  ])("ignores %s", (_name, markdown) => {
    expect(hasMarkdownTable(markdown)).toBe(false);
  });
});

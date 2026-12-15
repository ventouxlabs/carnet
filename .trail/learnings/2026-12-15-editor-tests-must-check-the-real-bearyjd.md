---
title: "Editor tests must check the real editor, which lacks parts the test stand-in has"
author: Bearyjd
date: 2026-12-15
branch: fix/rich-editor-horizontal-rule
cost: { minutes: 11, tokens: 298513 }
id: l-99d572f2
scope: repo
status: active
src: agent
touches:
  - docs/session-handoffs/2026-12-15-overnight.md
  - TODO.md
  - docs/smoke-test.md
  - apps/mobile/src/components/NoteMarkdownEditCard.tsx
  - apps/mobile/src/lib/markdownRoundTrip.test.ts
  - apps/mobile/src/lib/richEditorGuard.test.ts
  - apps/mobile/src/lib/richEditorGuard.ts
  - apps/mobile/src/lib/wysiwygRestore.test.ts
  - apps/mobile/src/lib/wysiwygRestore.ts
  - apps/mobile/src/lib/dataviewPrefixThreading.test.ts
---

## Decided
- Register the horizontal rule node in the rich editor. Without it, every `---` and `***` was deleted on an edited save, including journal entry separators (seen on a Pixel, 2026-12-15).
- Pin the source and the committed bundle in a test, because the round-trip tests cannot see the difference.
## Tried and ruled out
- Trusting the round-trip tests: they stand in tiptap's StarterKit, which has the rule node; TenTapStartKit does not.
- Sending such notes to the Markdown editor instead: journal days would all lose rich editing.
In the code: `apps/mobile/editor-web/MarkdownEditor.tsx`, `apps/mobile/src/lib/editorBundle.horizontalRule.test.ts`, `markdownRoundTrip.test.ts`. Rebuild with `editor:build`.
## Watch out
- `***` is rewritten as `---` on an edited save.

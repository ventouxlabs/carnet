---
title: Notes with tables must not open in the rich text editor
author: Bearyjd
date: 2026-12-14
branch: fix/rich-editor-table-guard
cost: { minutes: 9, tokens: 395539 }
id: l-e6ffbb81
scope: repo
status: active
src: agent
touches:
  - package-lock.json
  - apps/mobile/editor-web/generated/editorHtml.js
  - apps/mobile/package.json
  - ".github/actions/android-toolchain/action.yml"
  - apps/mobile/src/lib/markdownItVersion.test.ts
  - package.json
  - renovate.json
  - apps/mobile/app.json
  - fastlane/metadata/android/en-US/changelogs/10.txt
  - packages/shared/package.json
---

## Decided
- A note containing a Markdown table opens in the plain Markdown editor, with a one-line notice. The rich editor has no table node, so saving from it deletes the table silently, even with no edits (seen on a Pixel, same in v0.12.0).
- The detector errs towards "has a table": a false positive only loses rich editing, a false negative loses the user's data.
- Title derivation skips frontmatter inside the shared helper, because several callers pass whole files and raw offline notes have no H1.
In the code: `apps/mobile/src/lib/markdownTable.ts`, `useNoteEditSession.ts` (`richEditing`), `packages/shared/src/markdown.ts` (`deriveTitle`).
## Watch out
- The rich editor also rewrites raw HTML (a script block is dropped), reference links and bare URLs on save. Those are not guarded.

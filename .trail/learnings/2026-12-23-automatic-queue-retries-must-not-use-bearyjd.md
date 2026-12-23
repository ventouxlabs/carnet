---
title: "Automatic queue retries must not use up a capture's attempts or run over an open journal edit"
author: Bearyjd
date: 2026-12-23
branch: docs/open-work-reconcile
id: l-8ce1f6f5
scope: repo
status: active
src: agent
touches:
  - apps/mobile/src/lib/queue.ts
  - apps/mobile/src/lib/queueRetry.ts
  - apps/mobile/src/lib/journalEntryHold.ts
  - apps/mobile/src/lib/wysiwygRestore.ts
---

## Decided
- A retry nobody asked for waits longer each time and never counts towards the 10 attempts. Otherwise one idle session with a misbehaving provider uses them up in about 20 minutes, and the capture is then stuck for good.
- Raw journal entries are held back from those retries while the entry or its day file is being edited or exported. Finishing one mid-edit either duplicates the entry or lets Save put the unfinished marker back with nothing left in the queue.
- When the rich editor saves, plain words that look like domains (README.md, example.com) go back to plain text if the note had them that way.
## Tried and ruled out
- Slowing down only on timeouts and server errors: malformed replies and failed vault writes still used up the attempts.
- Restoring only what the Markdown parser calls a link: the editor's own autolinker also links bare domains and .md names, and splits words at dashes, ellipses and curly quotes as well as spaces.
## Watch out
- Editor tests that build the editor directly do not trigger that autolinker; seed through setContent or the shipped bundle.
- A queue key that cannot be read is not the same as a lost one. Keep the captures when the read fails or the entry is corrupt; drop them only when they fail to open with a working key.
In the code: `queue.ts` (`drainQueue({ background: true })`), `queueRetry.ts`, `journalEntryHold.ts`, `wysiwygRestore.ts`.

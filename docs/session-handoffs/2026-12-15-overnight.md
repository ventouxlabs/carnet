# Overnight roadmap run — 2026-12-14 → 2026-12-15

Brief: `docs/session-handoffs/2026-12-14-overnight-roadmap-prompt.md` (not committed).
Roles: Fable planned (one pass, verified against `ff75b9a`), Opus orchestrated and decided
merges, and Sonnet wrote and reviewed. Every PR had a separate reviewer who saw only the diff
and the spec. Baseline was `ff75b9a` (v0.12.1); the run ended with `main` at the merge of
this handoff.

**No release was tagged.** The brief allows a tag only if the device checks ran. The test
phone (`57211FDCG0023C`) was not listed by `ssh tower adb devices` at launch or at any later
check, so no device step ran.

Run notes:
- About 7.5 hours were lost early on to a stalled permission prompt (an attempt to stage the
  workflow script on disk). Execution started after that.
- `alto` has no adb. The phone is reached through `ssh tower`; the
  `/home/user/bin/adb` path in the brief is on tower.

## Merged (14 PRs, all squash, no attribution trailers)

Every PR passed the local gates (`build:shared`, shared and mobile typecheck and tests,
mobile lint, `verify:capture-flow`) and a green `gate` check. Each was approved in review
round 1. None needed a fix round or Fable escalation. The reviewers left only minor findings,
listed below as follow-ups.

| PR | Roadmap item | What |
|----|--------------|------|
| #307 | 1 Rich editor data safety | `richEditorGuard.ts`: notes containing HTML, comments (including the app's own `carnet:pending` markers), reference links, footnotes, entities, 4-backtick fences, or 4-space/tab nested lists open in the Markdown editor, with a notice per reason. A fixture corpus and an invariant test check that every fixture is either blocked or round-trips unchanged. |
| #311 | 1 | An unedited Save in the rich editor never rewrites the file. A baseline is read after load, and if the output equals the baseline the original bytes are kept (`wysiwygBaseline.ts`). |
| #312 | 1 | Bare URLs, `www.`, emails, `<autolinks>` and the trailing newline are restored from the original (`wysiwygRestore.ts`), and the bare-url blocker is removed. |
| #314 | 1 | Escaped `[[wikilinks]]`, `![[embeds]]` and `> [!callouts]` are restored, so those notes are no longer blocked. |
| #302 | 2 Dark blockquote | Blockquote, hr, table and code borders in the preview use `surfaceVariant`/`outline` tokens instead of the library's light hex defaults. |
| #301 | 3 Offline-first | `dispatcherBlackhole.test.ts` pins the silently-unreachable provider path end to end and was added to `verify:capture-flow`. |
| #310 | 3 Offline-first | Pending-entry marker comments are hidden in the note preview and card excerpts. This is display only; write paths still see the markers. |
| #305 | 4 Reconciliation gap (note-capture R6) | The sanitizer no longer deletes prose that looks like an `on*=` attribute. Outside tags only the `=` is entity-encoded (`&#61;`), so output is not byte-identical: the fuzz oracle forbids any `on*=` literal. |
| #306 | 6 Citation labels | Labels are cut by code point and never split a surrogate pair, a combining mark or a ZWJ sequence. The 56-character cap itself shipped in #219. |
| #308 | 6 base64 / "wt" | Malformed base64 is rejected before a binary write opens the truncating stream. This is a JS-side check; the Kotlin patch is unchanged. |
| #309 | 6 Dataview prefixes | The sanitizer accepts custom Dataview inline query prefixes. |
| #313 | 6 Dataview prefixes | A per-vault setting for those prefixes, wired through dispatcher, llmClient and enhanceProse, and included in settings export/import (export version unchanged). |
| #304 | 7 crypto-js (#237) | Draft plan `.claude/PRPs/plans/crypto-js-replacement.plan.md`. Plan only, no swap; it presents library options for the owner to choose from. |
| #315 | 4 Reconciliation | TODO.md reconciled to `0b70b76`. The #228 re-injection note now says merged. A Rich editor data safety section was added. Plans and the smoke test were updated with the new automated suites. |

## Open PRs
- **#303** `fix(deps): update dependency react-native-web to ^0.22.0`. This is a Renovate PR and
  was not part of the roadmap, so it was left alone tonight.

No roadmap PR was left open.

## Not done, and why
- **Offline-first plan closure (item 3):** the plan stays `Status: in-progress` in
  `plans/`. It now has a "Closed by code and tests" section. Still open, and needing the
  device: probe timing on a real packet-dropping network, the owner's own remote gateway,
  and Syncthing carrying and Obsidian rendering a pending entry.
- **`note-capture-mode` and `remaining-roadmap-delivery` plans** stay in progress. All of
  their code is merged; only device gates remain (note plan Task 9 Step 7; roadmap device
  phases).
- **Full byte preservation in the rich editor:** deliberately not attempted. It would need
  per-block source mapping inside the WebView bundle. The guard, no-op save and restore PRs
  cover it instead. Constructs still sent to the Markdown editor: tables, HTML and comments,
  reference links, footnotes, entities, long fences, and 4-space/tab nested lists. An
  *edited* save still applies cosmetic normalisations (`*` bullets to `-`, `_x_` to `*x*`,
  setext to ATX, and others; see TODO.md).
- **Release v0.12.2:** not bumped and not tagged, because no device checks ran.

## Unverified on device (phone absent all night)
- Rich editor on the real TenTap WebView. The rewrites were characterised in the jsdom proxy
  of the editor. Still to check: that the fallback notice shows for each reason, that an
  unedited save leaves the file bytes unchanged, and that URL and wikilink restore work.
- Dark and light visual check of the blockquote, rule and code borders (#302, DESIGN.md
  rule 5).
- Tapping a long retrospective citation (#306).
- Custom Dataview prefixes end to end with a real provider (#313). Note that #315 ticked this
  in TODO.md without a device check; correct that if it fails.
- Item 5, none of it run: multi-vault isolation, sync refresh, card scan, Person-journal
  linking, image re-enrich (#228), Android Auto Drive Inbox.
- Offline-first device items (listed above).

## Follow-ups from review (minor, not blocking)
- #312 and #314: URL and wikilink restore match by substring against the original, so they can
  restore a form the original had elsewhere in the note. Fence tracking only recognises triple
  backticks with at most 3 spaces of indent.
- #311: the baseline timeout and superseded path is tested only through the extracted
  function. A failed baseline can delay image swaps by up to 2 s.
- #313: some re-sanitize call sites do not yet receive the custom prefixes.
- #308: the validator treats VT/FF as whitespace, but Android's decoder does not.
- #309: a custom prefix starting with `>` behaves differently inline than in a code block.
- #305: the new tests assert that words survive, not the exact output.
- #304: bad-padding behaviour may differ between crypto-js and the proposed libraries. Cover
  it in the known-answer tests before any swap.

## Needs the owner
- Plug the phone into tower (or check its USB authorisation). Then run the device list above,
  and cut v0.12.2 if it passes (bump versionCode, update the changelog, tag `v0.12.2`).
- Pick the crypto-js replacement library (#304 lays out the options).
- Decide on #303 (react-native-web 0.22).
- Out of reach, as the brief said: Play Console merchant profile, signing and forms; GitHub
  Sponsors and Liberapay; Enhance citations (needs an OmniRoute change); iOS share extension;
  physical business card and real Syncthing/Obsidian checks; anything needing the gateway key.

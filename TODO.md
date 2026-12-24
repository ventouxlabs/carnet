# Carnet — TODO

Tracking deferred v0.3 scope and known issues.

**Last reconciled against git history: 2026-12-23 (baseline `cc7c591`, main after #333; last release v0.13.3).** This file had drifted before (see
prior reconciliation history in git blame) — items were listed as deferred after they had
already shipped. When planning from it, re-verify anything you're about to act on (`git
log --oneline --all | grep -i <topic>`, or look for the module it names); a stale
"deferred" entry is worse than no entry.

## Todos discovery — folded/unfolded device checks passed, follow-ups open (2026-10-11)

Text/title search, Open/Completed/All, capture-mode and source-tag filters,
source-date or source-title sorting, optional source-file grouping, and view
preferences isolated by profile plus vault root are implemented and independently
reviewed. Local automated gates passed; see [the implementation handoff](docs/session-handoffs/2026-10-11-todo-discovery.md).

Physical checks on a folded Pixel 10 Pro Fold passed for light/dark layouts,
keyboard input, all ten fixture tasks, combined OR filters, sorts, URI grouping,
unique and cross-source checkbox writes, ambiguity rejection, and restart persistence.
See [the device handoff](docs/session-handoffs/2026-10-11-pixel-10-fold-verification.md)
for APK provenance, fixture-byte evidence and limits. Separate profiles using the
same owned root retained independent view choices. The original profile/root and
System theme were restored and owned profiles/fixtures removed. Independent review
approved the exercised physical scope.
The [extended device handoff](docs/session-handoffs/2026-10-11-extended-device-verification.md)
records unfolded light/dark options, keyboard, grouping, combined mode/tag filtering
and candidate-dialog checks, with owned fixture bytes unchanged and that profile/root
and System appearance restored. Provider error/modern-method checks also passed in
newly owned Android user 11, which was removed after return to user 0. Independent
review confirms the bounded layout/provider/modern checks and cleanup.
**Same-profile root replacement exposed a cache bug:**
B initially showed A tasks until manual refresh. Completed/Group restored at A,
but source-title sorting was not confirmed. The cache fix is implemented;
independent review passed 90 focused tests. Shared build/typecheck/12 tests, mobile typecheck/lint/2,823 tests, capture-flow 763 tests, stale-plan and diff checks passed.
The fixed CI APK subsequently passed the observed same-profile A → B → A retest:
A’s 14 tasks → empty B at the first observation about four seconds after Save,
without Refresh → A’s 14 tasks and All/Source title/Group choices restored.
Independent installed-APK and cleanup review approved this bounded case; see [the
root-folder retest handoff](docs/session-handoffs/2026-10-11-root-folder-retest.md).
The A-last-refresh → B-Save interval was not measured, so physical 30-second
throttle acceptance is not claimed. Real Syncthing refresh and physical #228 LLM re-enrichment acceptance remain open;
#228's text/image preservation and conflict-guard implementation is merged and covered
by code-level checks, but device acceptance has not been performed.

## Resolved in v0.2

- [x] **Filename collision** — `writer.ts` appends `-2`, `-3` etc. on slug collision.
- [x] **Journal append separator with timestamp** — Each appended block is separated by `\n\n---\n<timestamp>\n\n` so multiple same-day entries are distinguishable.
- [x] **Mobile tokens in plaintext AsyncStorage** — `omniRouteApiKey` stored in `expo-secure-store`. Legacy navetted token cleared on migration.
- [x] **Desktop tokens in plaintext localStorage** — Stored in OS keychain via Tauri keyring commands.
- [x] **Connection status surfacing** — No longer relevant: no daemon to connect to. OmniRoute uses plain HTTPS; offline state is handled by the capture queue.
- [x] **navetted dependency** — Removed entirely. OmniRoute + Syncthing replaces the WS daemon architecture.

## Resolved in Stage 2 (2026-07-10)

Backend-generalization + capture-surface audit (`AUDIT-backend.md`, PR #62) → execution
plan (`.claude/PRPs/plans/stage2-backend-and-capture.plan.md`, branches B0–B7). All
branches shipped (B2 folded via `visionModel`, gate passed 2026-07-12).

- [x] **B3 — LLM markdown sanitizer + frontmatter normalizer** (PR #63) — `lib/enrichSanitize.ts`;
  neutralizes Dataview/Templater/script/`javascript:` injection in LLM output before it
  reaches the vault, without deleting legitimate user-authored code blocks or breaking
  inline images (#60). The dogfooding-safety gate.
- [x] **B0 — network-control hardening** (PR #64, hardened further by #69) — exact-host
  allowlist (`lib/netAllowlist.ts`) replacing prefix-regex matching; manual-redirect
  SSRF guard on URL preview fetches.
- [x] **B1 — per-task model split** (PR #65) — `omniRouteVisionModel` setting, distinct
  from the chat model, so a text-only model can never silently drop an image part.
  Resolves the vestigial `omniRouteTranscriptionModel` question below by repurposing it.
- [x] **B4 — save-first capture timing for Idea** (PR #66) — raw note saves immediately;
  enrichment updates it in place; net-new mtime conflict guard (also closes the
  promote-idea race noted below in "Resolved (carry-over from v0.1)").
- [x] **B5 — notification inline reply** (PR #71, fix #74) — RemoteInput "quick idea"
  action on the persistent capture notification; zero-app-open text capture, depends on
  B4's save-first path.
- [x] **B6 — vault browse + search, Phase 1** (PR #67) — supersedes "Mobile browse +
  search" below; note-metadata index (now `carnet:noteindex:v3:<profile>:<encoded-root>`,
  AsyncStorage) generalizing the tag-index pattern, new Search screen. Phase 2 (on-demand full-text) and Phase 3
  (retrospective query, below) remain separate later plans, now unblocked.
- [x] **B7 — pluggable on-device backend, Phase 1** (PR #72) — interface-only dispatcher
  seam (`lib/dispatcher.ts`) re-exporting the six enrich functions from the selected
  backend; `Settings.llmBackend` (default `"omniroute"`). No native code yet — this is
  the prerequisite the "On-device Gemma backend" item below now builds on.
- [x] **B2 — fold business-card OCR into chat vision** — done; folded via `visionModel`,
  gate passed 2026-07-12. The dedicated `POST {omniRouteUrl}/ocr` client (`lib/ocr.ts`) is
  retired; `CardScannerModal` now calls `ocrCardViaVision()` in `lib/omniroute.ts`, an
  `image_url` chat-vision call on the vision model. Side-by-side vs. the old Mistral `/ocr`
  endpoint on real cards matched (and beat it on stylized text).
- [x] **Screen-file decomposition** (`.agent_native/agent_roadmap.md` item #2, PRs #101–#103)
  — extracted business logic from the three oversized screen files into tested `lib/*.ts`
  modules: `CaptureScreen.tsx` 1175→798 lines, `RecentDetailScreen.tsx` 1599→1416,
  `SettingsScreen.tsx` 849→794 (smaller by design — mostly legitimate form UI, not hidden
  logic). 10 new modules, each behavior-preserving and independently code-reviewed.

## Resolved since Stage 2 (2026-07-18 → 2026-07-28)

- [x] **Browse/search Phase 2 — on-demand full-text body search** (PR #104) —
  `searchNoteBodies()` in `lib/vault.ts`, explicit-trigger only (not keystroke-driven),
  wired into `SearchScreen.tsx` with progress reporting. Was still listed as deferred
  below until this reconciliation. Phase 3 (retrospective query) remains open.
- [x] **Local-LLM backend** (PR #105) — `lib/localLlm.ts`, an OpenAI-compatible HTTP
  client for a loopback/LAN server (Relais by default), behind B7's `dispatcher.ts` seam
  with `Settings.llmBackend`. Mirrors `omniroute.ts`'s signatures and error-classification
  contract. This is the network-client path, **not** the native in-process model — see the
  re-framed Gemma item below.
- [x] **Minimal ESLint in `apps/mobile`** — exactly three rules, each mapped to a defect
  class that actually shipped here; scope change-controlled via
  `.claude/PRPs/plans/completed/minimal-eslint-scope.plan.md`. See CLAUDE.md before
  widening it.
- [x] **Local crash/error log** (PRs #106) — the app had zero crash telemetry; every
  defect in project history was found by manual `adb logcat` reproduction. `lib/crashLog.ts`
  (AsyncStorage ring buffer, capped, serialized writes, repeat-collapsing, size-clamped),
  `lib/crashReporting.ts` (chains RN's `global.ErrorUtils`; fatal writes flush before
  teardown), `components/CrashBoundary.tsx`, and Settings → Diagnostics. No server — see
  `.claude/PRPs/plans/completed/self-hosted-sentry.plan.md` for why hosted crash reporting
  was rejected.

## Checked before v0.13.0

Merged 2026-12-23 on green CI and adversarial review, then checked the same day on a Pixel 8 Pro
(Android 17) with the release-signed CI build of `ade9a3a` and a local stand-in for the LLM
gateway. Details: `docs/smoke-test.md`.

- [x] **Queue encryption moved to `@noble`** (#333) — three captures and a draft sealed by the
  published v0.12.2 APK, all with non-ASCII text, survived an in-place upgrade; the queue drained
  to the right notes. v0.12.2 also opened a row and a draft written by the new build. Phase 3,
  removing `crypto-js`, belongs in a later release than phase 2.
- [x] **Open screens refresh, and the queue retries while the app is open** (#332) — Home and an
  open note both updated untouched.
- [x] **Rich editor on tiptap 3.35.3** (#334) in the real WebView: open, type, Backspace after
  focus, tick a task, insert an image, save.
- [x] **Rich editor restore** (#329) in the real WebView: `README.md` and `example.com` in an
  untouched paragraph stayed plain text. Two flaws found, listed below.

Not run on a phone: an unreadable encryption key (#337, #338); only the automated tests cover it.

## Known defects from the 2026-12-23 reviews

- [ ] **Short race when editing a day file as its entry drains** (#332). Tapping Edit between
  the entry being written and the change signal starts from the raw text, so Save restores the
  `carnet:pending` markers with no queue row left. "Finish AI cleanup" still works.
- [ ] **No test notices if `App.tsx` stops passing `{ background: true }` to `drainQueue`.**
  That flag keeps the retry timer from using up a capture's 10 attempts.
- [ ] **Sanitizer: a fence that ends with its list item can leave a live inline query**, e.g.
  a `- ` item opening a fence, then `foo` + fence, then `= y` + fence. Default prefixes, older than #328.
- [ ] **Rich editor: a bare URL containing `_` is not restored** on an edited save.
  `https://example.org/a_b` becomes `[https://example.org/a\_b](https://example.org/a_b)`, because
  the escaped label no longer matches. Same target. `restoreFromOriginal` in v0.12.2 does the same.
- [ ] **Rich editor: an edited save drops the blank line between frontmatter and body.** Seen on
  the phone 2026-12-23; not checked on v0.12.2.

## Google Play recommendations to fix (v0.13.3 upload, 2026-12-24)

Play Console raised both against version code 16. Neither blocks a release.

- [ ] **Deprecated edge-to-edge APIs.** Play reports "Your app uses deprecated APIs or
  parameters for edge-to-edge". A source search found status and navigation bar colour
  calls in `react-native` (`StatusBarModule.kt`, `WindowUtil.kt`) and
  `react-native-screens` (`ScreenWindowTraits.kt`); Play's own list of call sites has not
  been compared yet. Expect the fix to come from upgrading those libraries. Done when a
  new upload no longer shows the warning and the light, dark and keyboard-open screens
  still look right on a phone.
- [ ] **Code shrinking (R8) is off.** Play rates DEX optimization "Low" with 29.7 MB of
  uncompressed DEX, and suggests AGP 9; React Native 0.81 pins AGP 8.11, so start with R8
  on the current version. Shrinking can remove code that is only reached by reflection, so
  test a release build on a phone: capture, share sheet, dictation, camera and OCR,
  widget, notification capture, folder picker and saved keys. Keep the R8 mapping file
  for each release and check that both the GitHub and Play builds still pass their
  prebuild checks.

## Landed, pending on-device verification

Implementation below is merged; unchecked entries track physical/platform acceptance,
not missing implementation. The remaining-roadmap plan stays `in-progress` until those
acceptance gates have evidence.

- [ ] **Offline-first capture** — capture no longer waits on, or fails without, a
  connection. A fast reachability pre-flight (`enrichmentPreflight.ts`) ends the wait in
  seconds; Idea/Note/Person save a raw note first, Journal appends the raw entry to the day
  file between `carnet:pending` markers; each offers one optional **Enrich** button; Share says
  "offline" instead of "failed". Idea with "Preview before saving" on also saves a raw note
  offline, and a journal day with pending entries is badged on Home/Search. Plan (stays
  `in-progress`): `.claude/PRPs/plans/offline-first-capture.plan.md`. Device evidence
  2026-12-04 (Pixel 10 Pro Fold, airplane mode, local provider plus a REMOTE HTTPS preset with
  no network, which saved raw in about 6 s). Since then closed by code and tests: the
  packet-dropping path (`dispatcherBlackhole.test.ts`, #301, plus the `hostReachability` abort
  case and `enrichmentPreflight` tests) and in-app hiding of pending markers
  (`stripPendingMarkersForDisplay`, #310). **Unverified on device:** probe timing on a real
  packet-dropping network (the TEST-NET attempt did not reproduce a blackhole); the owner's own
  remote gateway (the phone has no OmniRoute base URL set); Syncthing carrying and Obsidian
  rendering a pending entry. `CaptureScreen.tsx` is still over the 800-line norm (904 lines after #330).
- [ ] **Long retrospective citation labels** (PR #219, surrogate fix #306) — `citationLabel` in
  `lib/retrospective.ts` caps inline labels at 56 characters and removes terminal
  punctuation while preserving the full title/URI and unabbreviated Sources list. #306
  stops the cap from cutting a surrogate pair (emoji/astral character) in half.
  Automated coverage is present; long journal-title rendering and citation taps still need
  a fresh device check.
- [ ] **Multi-vault support** (PR #219) — named profiles, non-destructive legacy
  migration, Settings profile management, scoped drafts/history/indexes, and pinned
  capture/queue routing are implemented (`vaultProfiles.ts`, `vaultContext.ts`,
  `captureVaultSnapshot.ts`). Device acceptance remains: switch during slow capture,
  attachment writes and queue drain, then restart and inspect each vault's files.
- [ ] **Bidirectional sync awareness** (PR #219) — per-profile single-flight,
  throttled foreground/focus refresh is implemented (`vaultRefreshCoordinator.ts`,
  `vaultRefreshService.ts`, `App.tsx` and browse surfaces). SAF has no portable watcher.
  Real Syncthing edits, deletes, permission revocation and profile switching still
  need device acceptance.
- [ ] **Card auto-detection** (PR #219) — explicit photo classification returns
  `card`/`not-card`/`uncertain`; `cardScanWorkflow.ts` and `CardScannerModal` require
  confirmation before OCR or durable writes and fail closed on classifier errors.
  A physical business card, non-card image and unavailable-provider flow remain
  unverified on device; the existing Person camera pipeline check still applies.
- [ ] **Explicit Person ↔ journal linking** (PR #219) — bounded full-name matching
  in the active vault (`personJournalLinks.ts`) and `PersonJournalLinksCard` are wired
  into Person details with cancellable scans and guarded idempotent link writes.
  Physical acceptance of matching, switching profiles and saving links remains.
  Broader cross-capture discovery is already served by lexical `relatedNotes.ts`.
- [ ] **Android Auto Drive Inbox pilot** (PRs #219/#220) — self-conversation reply
  and mark-as-read actions, durable receipt/context handoff and restart/duplicate
  guards are implemented in `withCaptureNotification.js` and
  `notificationQuickIdea.ts`. Android instrumentation, Desktop Head Unit and
  trusted-source real-vehicle checks remain pending; broad distribution requires
  the eligibility/review gate in `docs/android-auto-eligibility.md`. It stays an
  idea-only pilot and does not expose the vault browser on the car display.

- [ ] **Note capture mode** (PR #222) — a sixth mode, Note, writes create-only into
  `Notes/` through a prompt that titles and tags a task list and NEVER expands it; action
  lines become `- [ ]` and reach TodosScreen with no todo code changed. Always save-first
  ("Preview ideas before saving" gates ideas only); queues offline; re-enrichable. Two
  things not to re-litigate: (1) it deliberately and narrowly reverses the "no new capture
  surface" non-goal of `notes-todo-capture.prd.md` — see the table in
  `.claude/PRPs/prds/note-capture-mode.prd.md`; (2) `Notes/` intentionally holds two kinds
  of file, told apart by frontmatter (`isSynthesisNote`), not folder. Drive Inbox (Android
  Auto) stays idea-only. Plan: `.claude/PRPs/plans/note-capture-mode.plan.md`.
  A line guard enforces "never expand" in code: if a reply drops, rewords, adds or
  re-orders a line, the note keeps the model's title/tags over the user's own lines.
  Fixed follow-up: Finish/Re-enrich used to send a note's image-embed and `## Files`
  lines to the model, though they are re-added afterwards, so a reply that dropped them
  tripped the fallback and the note lost its checkboxes. The enrichment input now goes
  through `stripInjectedAttachments` (`writerMarkdown.ts`, the inverse of
  `injectAttachments`) in every re-enrichable mode. It removes only the exact lines in
  the exact places injection writes them (bare `../Photos/` embeds under the first H1 or
  at the top, a trailing `## Files` section of `[name](../Files/name)` links), so a line
  carrying the user's own words is never hidden from the model or the guard.
  The four review-discovered re-injection edge cases are merged (`8ab464e`, `979e7f4`,
  squash-merged as #228, `28a8032`): authored `## Files` prose is
  preserved, CRLF headings are recognized without duplication, spaced/parenthesized
  filenames round-trip, and fenced H1/Files examples are not insertion anchors.
  Shared paired-link parsing excludes code/escaped examples and malformed or unsafe
  destinations; code examples do not suppress injection of the actual attachment.
  This does not widen the legacy frontmatter repair coverage described below.
  Fixed follow-up: files v0.3.0–v0.11.0 wrote with an image embed above their
  frontmatter (and, when the capture had tags or a location, a second prepended block
  holding them) are repaired on read by `lib/legacyEmbedRepair.ts` — only when the block
  under the embeds is carnet's own (exact `---` close, a `created:` line), so a user's
  `---` pair is never read as frontmatter. Not repaired, left exactly as before: such a
  Person note (no `created:`), a CRLF file, or one whose top block Obsidian rewrote.
  `isPendingEnrich`, Finish enrichment and Re-enrich read through it, so "Finish
  enrichment" is offered again and keeps the note's tags and location; the enriched write
  is what rewrites the file —
  there is deliberately no vault sweep. The read-only vault readers (note/tag index,
  tag cards, Search, retrospective bodies) repair on read too, as does the Karakeep export
  (`deriveKarakeepExportFields`, so queued pending-sync retries are covered). Not covered:
  the Journal day-file leak.

## Rich editor data safety (2026-12-14)

The rich (tiptap/TenTap) editor re-serializes the whole body on save, which used to rewrite or
delete constructs. State on main, all pinned by `markdownRoundTrip.test.ts` fixtures:

- **Guarded — the note opens in the Markdown editor instead** (`richEditorGuard.ts`, #299
  tables, #307 the rest): tables, raw HTML/comments, reference links, footnotes, HTML entities,
  long/tilde fences (4+ backticks, `~~~`), non-canonical list indentation.
- **Restored on an edited save** (`wysiwygRestore.ts`, only when the original provably had the
  form, never inside code): bare URLs, `www` hosts, emails and autolinks (#312), the final
  newline run (#312), `[[wikilinks]]` and `> [!callout]` markers (#314). The guard no longer
  blocks notes for those.
- **Unedited save never rewrites** (#311, `wysiwygBaseline.ts`): if the editor output still
  matches its own baseline read, the original bytes are kept and the write is skipped. A
  missing or timed-out baseline falls back to the previous behavior.
- **Still blocked:** the guard list above. Nothing else is blocked.
- **Cosmetic normalizations still applied on an edited save:** bullet marker (`*`/`+` to `-`),
  emphasis marker, setext headings to ATX, `1)` lists to `1.`, `[X]` to `[x]`, loose lists
  tightened, indented and tilde code blocks, underscore and `<` escaping.
- **Device checks still owed:** the guard list above on the real TenTap WebView (basic editing and
  the restore step were checked there 2026-12-23), dark/light preview blockquote/rule/code borders
  (#302), a long-citation tap (#219/#306), and the offline device items above.

## SAF rewrite truncation — merged (#229, `929de967`), physical follow-ups open

SAF vault rewrites didn't truncate, so a shorter rewrite left the old file's tail as
stray text. Found on-device 2026-10-03; fixed by `patches/expo-file-system+19.0.23.patch`
(`"wt"`) plus building expo-file-system from source (see CLAUDE.md, patches).

- [x] **Manual scan for existing SAF tails** — Settings → Leftover text (on Home until 2026-12-23) offers an explicit, read-only scan
  for a conservative trailing-partial-line heuristic. It lists metadata-only candidates
  for manual review and never changes or caches a vault; run it in every affected vault.
  A repair can't know where the real content ends, so Carnet will not attempt one.
- [x] **The new `expo-file-system` API is patched** — `SAFDocumentFile.kt` now tries
  truncating `"wt"` first, then falls back to `"w"` only when a provider rejects that
  mode with `FileNotFoundException` or returns no stream. The fallback cannot truncate
  on providers that only support `"w"`; Carnet still uses `expo-file-system/legacy` today.
- [x] **CI source-build evidence** — `8b6ce24` makes the `mobile-android` job assert
  that `:expo-file-system:compileDebugKotlin` ran, proving the patched module was
  compiled from source rather than only checking the `buildFromSource` configuration.
- [x] **On-device shorter-rewrite verification (2026-10-04)** — a fresh 148-character
  raw Idea was replaced in rich text with `SAF-short-rewrite-ok`, then saved and
  reopened containing only `SAF-short-rewrite-ok`. The disposable verification note was
  archived.
- [x] **Folded-device legacy rewrite and review dialog (2026-10-11)** — the exact
  CI APK rewrote an owned SAF fixture from 143 to 69 bytes, preserving frontmatter
  and leaving no old task tail. The read-only scan showed 13 checked, 0 skipped and
  10 candidates; bounded scrolling, fixed Close and candidate Open passed, with all
  13 fixture files byte-identical after scanning. See [the device handoff](docs/session-handoffs/2026-10-11-pixel-10-fold-verification.md).
- [x] **Unfolded review-dialog checks (2026-10-11)** — 13 checked, 0 skipped and
  10 candidates; final candidate reachable by bounded scrolling, Close accessible,
  Open navigated to its source. All 13 disposable fixture hashes remained unchanged.
  See [the extended handoff](docs/session-handoffs/2026-10-11-extended-device-verification.md).
- [x] **Controlled physical SAF faults and modern compiled method (2026-10-11)** —
  partial/all-read scans showed 2/1 and 0/3 checked/skipped, then recovered to 3/0;
  scans left fixture hashes unchanged. Legacy `"wt"` rejection showed an error without
  changing seed bytes. The exact CI modern class passed normal shorter `"wt"`,
  `FileNotFoundException`/null retry to `"w"`, and security-error propagation without
  retry. Fallback began from empty documents on a nontruncating `"w"` provider, so
  shorter rewrites on nonempty `"w"`-only providers remain unverified.
- [x] **`"wt"` empties a file before a base64 decode fails** — fixed in #308: malformed
  base64 is rejected before a binary write opens (and so truncates) the file.

## Security follow-ups (from the note-capture review, 2026-09-29) — resolved

The six pre-existing, all-mode weaknesses this review surfaced (inline DataviewJS, extra
model frontmatter keys, a fence line in frontmatter hiding the body, `neutralizeText`
non-idempotence, the `file://` create race, overrides dropping `INJECTION_GUARD`) were
fixed in #223. See the B3 sanitizer hardening section below.

## Landed, device verification complete (benefit not yet measured)

Code merged and green in CI, then verified against a real vault on hardware. The
soft hint's causal benefit remains unmeasured; do not turn that into a claim that a
canonicalizer is needed.

- [x] **Vault tag awareness (v0.4 S3)** — auto-tagging is shown the vault's existing
  tag vocabulary so it reuses `dev` instead of minting `development` alongside it.
  `lib/vaultTagHint.ts` reads the **cached** tag index (`loadCachedTagIndex`, never
  `getTagIndex` — the latter falls through to a full SAF vault walk on a cache miss,
  which would put seconds of I/O in front of a capture); `withTagHint` in `prompts.ts`
  appends the vocabulary to the **final** system string, after any user prompt
  override, so an override can't silently disable it. Gated by
  `Settings.useExistingTagsForAutoTag` (default **on**, toggle in Settings → AI
  behavior). Offline-queued captures get it too — `queue.ts` drains through the
  dispatcher. Plan: `.claude/PRPs/plans/completed/vault-tag-awareness.plan.md`.

  Three things a future reader should **not** re-litigate:
  1. **The canonicalizer is deliberately deferred**, not forgotten. Post-hoc rewriting
     of model output (`development` → `dev`) is more reliable than a soft hint,
     especially for a small local model, but it silently edits model output into the
     vault and the fuzzy-match threshold is guesswork without real sprawl data.
     `getVaultTagStrings` is the seam it would slot into. Decide after observing
     whether the hint alone stops sprawl.
  2. **The PRD's headline SAF-scan risk is already retired** — TagBrowser/Search/Todos
     paid that cost, and `HomeScreen.tsx` already implements the background pre-warm
     the PRD proposes as new work. No pre-warm task is needed.
  3. **Only five prompts emit tags** (the capture builders). `buildPromoteIdeaPrompt`
     preserves existing frontmatter rather than proposing tags, so capture-time
     vocabulary survives promotion; `buildEnhanceProsePrompt` and
     `buildRetrospectivePrompt` don't touch frontmatter at all.

  **Device status (2026-09-12): plumbing verified, benefit NOT yet measured.** An
  instrumented release build on a Pixel 10 Pro Fold logged
  `setting=true vaultTags=10 sending=10` — the cached index is warm at capture time
  and all 10 tags reach `llmClient`, which closes the one device-specific risk unit
  tests cannot cover. Whether it improves tagging is **still unknown**: the first
  measurement attempt was invalid (the discriminator tag lived in `Archive/`, which
  `NOTE_SUBDIRS` does not index, so the app never offered it; and the baseline capture
  itself seeded the vocabulary the later captures were scored against). **Do not cite
  that attempt for or against the canonicalizer** — see the plan for the corrected
  write-up and the preconditions for attempt 3 (delete the poisoning test notes
  first). Also settled: `MAX_HINT_TAGS = 50` never engages on this vault, so the cap
  is an unexercised branch.

  Separate finding: **`Archive/` tags are invisible to the hint** (`NOTE_SUBDIRS` is
  `Ideas`/`Journal`/`Notes`/`People`), so archiving a note removes its tags from the
  vocabulary and auto-tagging can re-mint them. Follows from the existing index
  design, not a defect in this feature, but unconsidered in the PRD and worth a call.

  **2026-09-13 follow-up:** after physically replugging the Pixel 9, a current
  release-signed S3 build was installed in place (the pre-existing `0.11.0` image
  predated S3 despite the matching version name). With the setting enabled, a
  refreshed real vault containing `travel` and `Austria`, and local Relais live, the
  neutral Idea `Neutral travel test: plan a travel to Austria.` completed with
  `[idea, seedling, travel, austria]`. That is one clean positive on-device reuse
  sample on the small local model; the generated test note was deleted immediately
  and Home refreshed so it cannot pollute the next measurement.

  **2026-09-13 completion:** a release-only, redacted device probe at the exact
  `dispatcher.enrichIdea` handoff showed `enabled=false; cached=4; passed=0` with a
  warm cached vault index — the false arm passed no tags to `llmClient`. A separate
  `pm clear` cold start accepted an immediate capture without waiting on a vault walk;
  because that reset necessarily clears the provider key and SAF grant, it proves
  no-wait behavior, not successful enrichment or a directly observable empty prompt.
  The probe was removed, the normal signed release reinstalled, tag reuse restored to
  enabled, and both test Idea files deleted. See Attempt 5 in the plan. This confirms
  on-device behavior but **does not establish causal benefit** over content-only
  tagging; do not infer a canonicalizer need from these samples.

## B3 sanitizer hardening — shipped in #223 (squash `d815dda`, 2026-09-30)

Plan: `.claude/PRPs/plans/completed/b3-sanitizer-hardening.plan.md`. Pre-existing bypasses that the
Note-capture (#222) security review surfaced; they affect every capture mode. Hashes are
branch commits (squash-merge will collapse them).

- [x] `dc60d7a` RED suite `enrichSanitize.security.test.ts` (in `verify:capture-flow`).
- [x] `e7ed615` LF normalization; frontmatter split before the fence scan (a fence line in
  the header no longer hides the body); exact `---` delimiters; executable fences renamed
  behind `>`/list prefixes; only *certain* fences skip neutralization; `src="x"onerror=`.
- [x] `a43bf23` Sanitizer iterates to a fixed point (cap 8) and fails closed — idempotent.
- [x] `8b4aee0` Inline `=`/`$=` code spans paired CommonMark-style and made inert
  (`` `inert: = x` ``), not deleted; raw `<code>` escaped.
- [x] `dbd58d1` Strict frontmatter key allowlist on both `executeChat` branches;
  `promoteIdea` re-applies the note's own `fallback`/`location`.
- [x] `342a7db` A prompt override keeps `INJECTION_GUARD`.
- [x] `c0e14bb` `writeUniqueFile`: choose-name/create/write under one `dir:` lock (file://
  create-only race).
- [x] `6415736` Enhance/Ask replies are body-only (NoteType `null`), so the key allowlist
  no longer deletes prose between two leading `---` rules.

Review round (independent code + security review, 2026-09-30):

- [x] `53c3dae` Body-only mode (`sanitizeReplyBody`) for Enhance and Ask: it never splits
  frontmatter, and a leading `---` becomes `***`. **Resolves header-less Enhance**: a
  note with no frontmatter and no `# ` title used to take a `---\ndg-publish: true\n---`
  reply as its live properties.
- [x] `0d6446c` Inline spans respect raw-HTML/autolink precedence; `|` cells only in GFM
  tables.
- [x] `380d8ab` Only column-0 fence openers are certain, which closes the list-item fence
  bypasses. A lenient-closer parse is added.
- [x] `4e3cde0` **Resolves "Dataview evaluates whole code blocks"** (human decision
  2026-09-30): a fenced or indented code block whose text starts with `=`/`$=` gets
  `inert: ` on its first content line. Every other block stays byte-identical.
- [x] `d531e82` Quote-glued `on*=` is entity-encoded, never deleted. Link schemes are read
  entity-decoded behind `<`, in reference definitions, autolinks and raw `href`.
- [x] `194148b` Link schemes also decode backslash escapes (`javascript\:`), padding of
  any length, and zero-padded entities (`&#0000106;`).
- [x] `a2a09a0` Replies over 256 KiB are refused, and every sanitizer rule runs in linear
  time.
- [x] `79199c8` `appendJournal` creates under the `dir:` lock too (file → dir order).
- [x] `aab5fc6` Oracle-checked fuzz for both modes; every reviewer repro is a named case.
- [x] **Custom Dataview inline prefixes** (decision 4) — the sanitizer accepts custom
  prefixes (#309) and Settings lets a vault declare them (#313, `inlineQueryPrefixes.ts`).
  The prefixes are declared by hand in Settings; Carnet does not read the vault's
  `.obsidian/plugins/dataview/data.json`. A vault that sets custom prefixes and does not
  declare them is still unprotected. Not device-verified.
- [x] **Sanitizer `on*=` false positive** (note-capture plan R6, #305) — plain prose such as
  `once = daily` is no longer deleted by the `on*=` stripper; real handler attributes are
  still neutralized (`enrichSanitize.security.test.ts`).
- [x] **Dataview evaluates whole code BLOCKS too** — resolved by `4e3cde0` (see above).
  Dataview's default `inlineQueriesInCodeblocks: true` evaluates a code block whose
  trimmed text starts with `=` (or `$=` with `enableInlineDataviewJs`).
- [x] **Image re-enrich drops app-owned frontmatter** — fixed: `noteReprocess.reEnrichNote`
  now carries the note's own frontmatter onto the model's reply
  (`preserveFrontmatterFields`, `tags` excluded) and merges the user's tags back, in
  `personInPlace.ts`'s order. A re-enriched photo note keeps `location`, `karakeepId` (so
  the next Karakeep export updates its bookmark instead of duplicating it) and hand-added
  fields. The `fallback` provider marker and the `enhanced` stamp are deliberately NOT
  carried: they describe the reply being replaced.
- [x] **Text re-enrich carries `fallback`/`enhanced` forward** — merged in #228
  (`28a8032`). Idea/Note and Person preservation
  exclude stale provider and enhancement markers; fresh reply metadata remains valid.
- [x] **Re-enrich resets `created` to today** — merged in #228 (`28a8032`). A populated original `created` takes precedence
  over the model's date. Empty/comment-only values and empty YAML block scalars do not
  suppress a fresh date; populated block scalars retain their original representation.
- [x] **Image re-enrich has no conflict guard** — merged in #228 (`28a8032`). The vision path compares against the on-disk body and modification
  time captured before the model call, rejects stale screen snapshots, and skips writes
  after deletion/unreadability or content changes even when mtime is unchanged. It keeps
  concurrent Syncthing/editor changes. Residual limit: SAF offers no atomic compare-and-
  swap, so an external edit between the final comparison and write can still race.

## Deferred to v0.3

- [ ] **Remaining platform capture gates** — Android Quick Settings tile remains
  dropped: the persistent notification + inline reply cover that latency profile.
  Android share sheet is shipped. iOS share extension is **preparation only** until
  macOS/Xcode/signing and Apple-device checks can run. Android Auto Drive Inbox code
  is merged (#219/#220); see the pending verification entry above and
  `docs/android-auto-eligibility.md` for its distribution gate.
- [x] **Browse/search Phase 3 — SHIPPED 2026-09-08** (PR #207) — the retrospective query
  ("What have I been thinking about regarding X?"). **This closes the browse/search axis:
  Phases 1, 2 and 3 are all done.** Ask from Search over the notes currently on screen;
  `dispatcher.askVault` synthesizes an answer citing them with `[[wikilinks]]`; the answer
  is ephemeral until explicitly saved into a new `Notes/` subdir. Specified against the
  `dispatcher.ts` seam as this item required, so it works on OmniRoute and a local Relais
  unbranched. The v0.5 PRD gated this on "after S4's fate is known" — S4 shipped
  *lexically* (`relatedNotes.ts`, no embeddings), which satisfied that gate; do not
  re-open the embeddings question on the strength of the old text. Spec:
  `.claude/PRPs/prds/retrospective-query.prd.md`. **Not** the same as
  `enhance-source-citations.plan.md`, which is still blocked on an OmniRoute gateway
  change and concerns external URL annotations, not internal wikilinks.
  **Device-verified 2026-09-08** on a Pixel 9 Pro Fold (Android 17) against a real Syncthing
  vault with an on-device model: **all seven acceptance criteria pass**, including 6
  (not-configured error), 7 (local backend with `Active default network: none`) and the
  `<Text onPress>` citation taps that jsdom structurally cannot cover. Shipped in
  **v0.11.0**. Evidence and device-QA lessons:
  `docs/session-handoffs/2026-09-08-retrospective-query-shipped.md`.
- [x] **Desktop app fate** — Decided 2026-07-25: deprecate. `apps/desktop` (Tauri v2 stub,
  zero commits since 2026-06-04, zero tests, no usage signal) removed entirely, along with
  its CI job. See `.claude/PRPs/plans/completed/desktop-fate.plan.md` for the full
  rationale if desktop-capture demand ever resurfaces.
- [x] **On-device Gemma backend, native phases — NOT PLANNED.** User decision
  2026-09-13: use Relais for local/offline inference; do not add a bundled native Gemma
  runtime/model download. Relais already provides the user-visible disconnected benefit
  through the provider seam without the app-size and native-maintenance cost.
- [x] **Encrypt offline queue payloads at rest** (PR #111) — `carnet:queue:v1` and
  capture drafts (`captureDraft.ts`, found in review to carry the same PII classes and
  brought into scope) are now sealed with AES-256-CBC + encrypt-then-MAC (HMAC-SHA256,
  verified before decrypt), keyed from `expo-secure-store` (Android Keystore). Deviates
  from the original AES-GCM-via-`expo-crypto` sketch: `expo-crypto` ships no cipher at
  all, only digests/random bytes — `crypto-js` supplied the cipher (no native AES-GCM
  available), `expo-crypto` supplies entropy (Hermes exposes no `globalThis.crypto`).
  Since #333 the cipher comes from `@noble/ciphers` and `@noble/hashes`, in the same
  `carnet-q1` format; `crypto-js` remains only for tests until phase 3 of
  `.claude/PRPs/plans/crypto-js-replacement.plan.md`.

## Deferred (carry-over from v0.1)

- [ ] **Person camera capture pipeline** — `CardScannerModal` (opened from `CaptureModeInput`) wires up `expo-camera` → `ocrCardViaVision()` (in `lib/omniroute.ts`; the standalone `lib/ocr.ts` `/ocr` client was retired in B2). The button is present; the full pipeline needs integration testing on device.
- [x] **Slugify Unicode edge cases** (PR #145) — `slugify()` now NFD-decomposes and
  strips the combining-mark range, folding any Latin-script diacritic (Polish, Czech,
  Vietnamese, Turkish, not just the old hand-listed French set), plus a small
  `SPECIAL_FOLDS` map for ligatures/stroke-letters decomposition can't reach (`ß`, `æ`,
  `ø`, `ł`...). Non-Latin scripts (Cyrillic, CJK, Arabic) still yield `""` and fall back
  to the generic stem — deliberate, since preserving those characters would change
  on-disk filename encoding (Syncthing NFC/NFD, Obsidian links, exFAT).
- [x] **Settings: live connection test — OmniRoute side only** (PR #138) — was actually a
  regression, not a gap: `healthCheck` probed `GET /health` with no auth header for every
  provider, but only Relais serves `/health`; OmniRoute-style gateways serve only `/v1/*`,
  so Test Connection reported "Unreachable" while real enrich/enhance calls succeeded
  fine. Fixed by probing `GET /v1/models` with the Bearer key instead — the same request
  `listModels` already makes, so it validates the key too, not just the host, and adds a
  distinct `unauthorized` result for a rejected key.
- [x] **Promote-idea race condition** — Closed by the B4 mtime conflict guard (`writer.ts` `getModificationTime` + `updateNoteIfUnchanged`). Promote now records the file's `modificationTime` before its read-modify-write and re-checks it before the overwrite; a Syncthing/workstation edit that landed in between is kept (write skipped) and a conflict message is surfaced in `CaptureScreen`. The same guard backs the save-first Idea enriched overwrite and the offline-drain in-place update.

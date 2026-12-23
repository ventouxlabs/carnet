# Carnet — Real-device smoke test

End-to-end verification you can run with an Android phone running carnet, a
workstation hosting the OmniRoute / navetted **LLM gateway** (reachable over
HTTPS), and Syncthing pairing the capture folder with your vault. Run this
before tagging a release or after any change touching capture handlers, the
writer/frontmatter layer, the offline queue, sync, or Karakeep export.

There is **no daemon, no QR pairing, no token handshake** — all configuration is
entered in-app on the **Settings** screen. Tick boxes inline as you go; most
steps take under a minute.

**Automated coverage:** most of the logic below (frontmatter shape, slug
collision, same-day journal append, tag/vault indexing, WYSIWYG frontmatter
preservation, and fixture-driven repro of the four historical bug classes) is
already exercised headlessly — no device needed:

```
npm -w @carnet/mobile run verify:capture-flow
```

This runs `writer.test.ts`, `frontmatter.test.ts`, `queue.test.ts`,
`vault.test.ts`, `vaultSearch.test.ts`, `journalTagIndex.test.ts`,
`markdownRoundTrip.test.ts`, and `test/fixtures/repro.test.ts`. Sections below
are annotated with `(automated coverage: ...)` where automated tests already
check the underlying logic; the manual steps remain necessary for anything
device-only (voice/OCR, real share-sheet, Syncthing, Karakeep network calls).

**Invariant (issue #91):** every section containing a `- [ ]` checklist states
either the command that covers its logic or `device-only`, so a reader never has
to guess whether a manual step is redundant. Some annotations name a suite
outside `verify:capture-flow` — that script is the fast capture-flow gate, not
the whole test suite. If you add a section, annotate it. (`When something
fails` is prose, not a checklist, and is exempt.)

---

## Prerequisites

_(device-only: these are the physical/toolchain preconditions for running the
rest of the checklist — an attached device, a working adb, a synced vault.)_

- [ ] Phone has carnet installed (Expo Go or a dev/release build)
- [ ] Workstation runs the OmniRoute / navetted LLM gateway, reachable from the
      phone over HTTPS (same Tailscale net or LAN)
- [ ] Syncthing pairs the device folder `/Documents/carnet/` with the workstation
      vault `~/Obsidian/Carnet/` — see [sync-setup.md](sync-setup.md)
- [ ] *(Optional)* A reachable Karakeep instance + API key, for the export tests

## Todos discovery and completion

_(device-only: keyboard, scrolling, checkbox interaction, profile/root switching,
and real Syncthing refresh. Automated filtering, preference isolation and screen
wiring coverage passed locally: `npm -w @carnet/mobile test -- todoView todoViewPreferences TodosScreen` (41 focused tests).
The [implementation handoff](session-handoffs/2026-10-11-todo-discovery.md) records the
initial no-device session; the later [physical follow-up](session-handoffs/2026-10-11-pixel-10-fold-verification.md)
records folded Pixel 10 Pro Fold checks in light and dark themes. Checked boxes below
apply to those bounded fixture runs, not general acceptance across devices. The
[extended handoff](session-handoffs/2026-10-11-extended-device-verification.md) records
unfolded checks, isolated-user/provider execution and a reproduced root-cache
isolation failure. The implemented cache fix passed the automated verification gates;
the [fixed-build root-folder retest](session-handoffs/2026-10-11-root-folder-retest.md)
passed the observed A → B → A case with independent installed-APK and cleanup
review. Its timing and byte-audit limits remain explicit.)_

- [x] Prepare notes with distinct dates, modes and tags; include open and
      completed tasks, duplicate task text, and two distinct files sharing a title.
      Open **Todos** and confirm default Open view, newest source note first.
- [x] Search for task text, then a source title. Clear the query; compare **Open**,
      **Completed**, and **All** against the source Markdown checkboxes (7/3/10).
      Verify keyboard input and scroll to the final task. Light and dark layouts passed.
- [x] Select multiple modes and tags: any selected mode and any selected source
      tag match; mode, tag and status requirements combine. Clear filters
      and confirm hidden tasks return.
- [x] Compare **Newest**, **Oldest**, and **Source**. Date order follows source
      note dates, not a newly invented task timestamp. Enable source grouping;
      distinct files with identical titles must remain distinct groups.
- [x] Complete and reopen a task whose text is unique within its source note;
      confirm only that original checkbox changes on disk. Open the source note
      and check the result. Identical text in a different note must remain unchanged:
      completion targets the selected source URI.
- [x] Try completing a task whose matching text and checkbox state appear more
      than once in the same source note. Confirm the ambiguity notice appears,
      the file remains unchanged, and the optimistic checkbox change rolls back.
      Sorting and grouping must retain row identity without allowing an ambiguous write.
- [x] Leave and reopen Todos, then restart Carnet; confirm view choices persist.
- [x] Switch profiles using the same owned root; confirm each profile retains its
      own view choices and returning restores them. A fresh profile showed default
      Open/newest/ungrouped; the first restored Completed/Source/grouped.
- [x] Change the root within the same Default profile; confirm tasks and view
      choices belong to the active root and return before manual refresh. The fixed
      APK restored A’s 14 tasks and All/Source title/Group after genuinely picked
      empty B showed default Open and no A rows at its first observation, about
      four seconds after Save. Independent review approved this bounded case and
      owned-user cleanup. Source title retention was visually confirmed; returned
      XML did not identify the selected sort. The earlier APK’s failure remains in
      the extended handoff. A fresh owned Android user isolated Settings Save’s
      global internal-capture migration. The A-last-refresh → B-Save interval was
      not measured, and every transient frame was not observed; no physical
      30-second throttle or unchanged-note-byte result is claimed.
- [ ] Exercise query/filter combinations beyond the separate text/title searches
      and combined mode/tag/status checks above.
- [x] Repeat layout, keyboard and scrolling checks unfolded (2076 × 2152):
      light/dark options reached Group/Reset; grouped task rows stayed visible above
      the keyboard; All/grouped scrolling reached later source tasks.
- [ ] Edit task text/status on the workstation and allow Syncthing to finish.
      Refresh Todos; confirm the changed source appears without stale tasks.

## SAF shorter rewrite and historical-tail review

_(device-only: real provider truncation and review-dialog interaction. Automated
coverage: `npm -w @carnet/mobile test -- writerSaf vault safTailDetector SafTailReviewSection`.
The scan is under Settings → Leftover text; the checks below were done while it was on Home.
The [2026-10-11 physical follow-up](session-handoffs/2026-10-11-pixel-10-fold-verification.md)
used only disposable fixtures through Android's external-storage SAF provider.)_

- [x] Replace a longer fixture with shorter rich text through Carnet; pull the
      file and verify frontmatter is retained and the old tail is absent (143 → 69 bytes).
- [x] Scan a fixture vault with ten candidates; verify 13 checked, 0 skipped and
      10 candidates. Scroll the bounded list and confirm Close stays accessible.
- [x] Open a visible candidate; confirm navigation reaches its source note.
      Compare all fixture file bytes before/after the scan to verify read-only behavior.
- [x] Exercise the actual compiled modern `outputStream()` method from the
      SHA-pinned CI APK: normal `"wt"` shorter rewrite, `FileNotFoundException`/null
      fallback to `"w"`, and `SecurityException` without retry all passed. The
      disposable provider's `"w"` does not truncate; empty-document fallback success
      does not establish shorter rewrites on nonempty `"w"`-only providers. Carnet
      legacy UI separately rejected `"wt"` with an error and unchanged seed bytes;
      clearing the fault let only the intended checkbox change.
- [x] Exercise partial/all-unreadable reads on a disposable provider: 2 checked /
      1 skipped, then 0 checked / 3 skipped with Scan incomplete. Clear faults and
      confirm 3 checked / 0 skipped. All read-fault scans preserved fixture hashes.
- [x] Repeat candidate-dialog layout checks unfolded: 13 checked, 0 skipped,
      10 candidates; bounded scrolling reached the final candidate, Close remained
      accessible and Open navigated to its source. All 13 fixture hashes matched.

## First launch & configuration

_(automated coverage: `npm -w @carnet/mobile test -- settings` — the
secure-store/AsyncStorage split is pinned by `settings.test.ts` (keys go to
`expo-secure-store`, never the persisted blob) and `settingsPersistence.test.ts`.
First-launch boot order and the absence of a pairing screen are device-only.)_

- [ ] Fresh install (or wipe AsyncStorage): launch carnet. App boots straight to
      **Home** — there is no pairing/QR screen.
- [ ] **Settings** → set the **OmniRoute URL** + **API key**.
- [ ] *(Optional)* set the **Karakeep URL** + **API key**.
- [ ] Keys live in `expo-secure-store`, not AsyncStorage: on a dev build, inspect
      AsyncStorage — `carnet:settings:v1` holds the URLs + non-secret prefs but
      **no API-key/token field**.

## Cold-start budget

(Automated: `src/lib/startupTiming.test.ts` covers the classifier/latch;
this device check verifies the real number.)

_(automated coverage: `npm -w @carnet/mobile test -- startupTiming`; the real
cold-start number is device-only by nature.)_

- [ ] Force-stop the app, relaunch from the launcher, then
      `adb logcat -d | grep "\[startup\]"`. **No line containing `EXCEEDS`**
      may appear (release builds only log on a budget breach). A breach means
      a recent change regressed launch speed — capture latency is the
      product's moat; treat it like a failing test, not a note.

## Capture — Idea (golden path)

_(automated coverage: `npm -w @carnet/mobile run verify:capture-flow` — frontmatter shape via
`writer.test.ts`/`frontmatter.test.ts`)_

- [ ] Home → **Idea** → type a sentence ("test idea — verifying smoke flow").
- [ ] Tap **Send**. A loading state shows while the gateway enriches.
- [ ] After a few seconds a preview card renders with the markdown + filepath.
- [ ] Status chips are visible (e.g. `seedling` selected / `developing` / `mature`).
- [ ] Tap **Save** → returns Home; the capture appears at the top of **Recents**.
- [ ] On the workstation, `Ideas/<slug>.md` has valid Obsidian frontmatter
      (`created`, `status`, `tags`).

## Promote idea status

_(automated coverage: `npm -w @carnet/mobile run verify:capture-flow` — mtime conflict guard via
`writer.test.ts` and `test/fixtures/repro.test.ts`)_

- [ ] Repeat the idea capture; this time tap **developing** in the preview card
      before Save. The markdown re-renders.
- [ ] Reload the file: frontmatter now reads `status: developing`, and the body
      is byte-identical to the seedling version (only the status line changed).
- [ ] Tap **mature** → reload → frontmatter `status: mature`.

## Capture — Journal (voice + same-day append)

_(automated coverage: `npm -w @carnet/mobile run verify:capture-flow` — same-day append/merge
via `writer.test.ts`, `journalTagIndex.test.ts`, and
`test/fixtures/repro.test.ts`; voice dictation itself is still device-only)_

- [ ] Home → **Journal** → press and hold the voice button, dictate a sentence,
      release. The transcript field populates.
- [ ] *(Optional)* type extra notes in the bottom field.
- [ ] **Send** → preview → **Save**.
- [ ] `Journal/YYYY-MM-DD.md` exists with frontmatter and a `# <summary>` heading.
- [ ] Capture a **second** journal entry the same day → reload the file: it now
      holds **both** entries separated by a `## HH:MM` heading; the first is intact
      and its per-entry metadata (tags / location) merged into the day file.

## Capture — Person (with the LLM gateway)

_(automated coverage: `npm -w @carnet/mobile run verify:capture-flow` — Person frontmatter shape
and file placement via `writer.test.ts`/`frontmatter.test.ts`. Card OCR itself
is device-only: it needs a real camera and a reachable vision model.)_

- [ ] Settings → OmniRoute URL set and reachable.
- [ ] Home → **Contact** → **Scan card** → camera opens → **Capture** on a real
      business card. OCR runs; the OCR text field populates.
- [ ] Add a context note ("met at conference X") → **Send** → preview → **Save**.
- [ ] `People/<Firstname-Lastname>.md` exists with frontmatter (`name`, `company`,
      `email`, …).

## Capture — Person (without the gateway)

_(automated coverage: `cardScanOutcome.test.ts` pins the three-way
notConfigured / permanent / transient classification, `llmClient.test.ts` pins
the not-configured error shape. The banner copy and the manual-entry flow are
device-only. `omniroute.test.ts` no longer exists — that client merged into
`llmClient.ts` in #120.)_

- [ ] Settings → clear the provider URL (or the vision model) → Save.
- [ ] Home → **Contact** → **Scan card** → the camera still opens. The scanner no
      longer blocks up front: the original image is written *before* OCR is
      attempted, so a failed OCR never loses the card.
- [ ] After **Capture**, the banner names the real cause and does NOT tell you to
      scan again: *"… not configured — set it in Settings. Your card image was
      saved — scanning again won't help until this is set."*
- [ ] Turn the provider back on but point it at an unreachable host → the banner
      instead says *"OCR unavailable — … Scan again to retry"*. The two cases must
      not read the same; only one of them is worth retrying.
- [ ] Type the OCR text + context manually → **Send** → **Save** → the file still
      lands on disk.

## Capture package on a SAF vault (`content://` folder picker)

_(automated coverage: `writerSaf.test.ts` → "nested subdirs (SAF)" — but only
against a **mock**. Real SAF behaviour is device-only, and this is exactly where
a nested-directory bug already shipped once: the mock stored a flat map, so
`"attachments/originals"` looked like a legal single key and the whole suite
stayed green while capture silently failed on a real vault.)_

- [ ] Settings → capture folder → pick a folder with **Android's folder picker**
      (this yields a `content://` SAF URI, not a plain filesystem path).
- [ ] Home → **Contact** → **Scan card** → **Capture**.
- [ ] In the vault, both nested paths exist as **real nested folders**:
      `attachments/originals/att_*.jpg` and `processing/results/cap_*.ocr.txt`.
      A single folder literally named `attachments/originals` (slash in the name)
      means the segment walk regressed.
- [ ] `captures/cap_*.md` exists, and its frontmatter `path:` and
      `raw_text_path:` resolve to those two files.

## Offline capture (no connection)

_(automated coverage: `npm -w @carnet/mobile run verify:capture-flow` — the reachability
pre-flight (`enrichmentPreflight`, `hostReachability` incl. the timeout/abort case,
`dispatcherOffline`, and `dispatcherBlackhole` — a never-answering provider through the real
dispatcher, simulated, not a real packet-dropping network), hiding `carnet:pending` marker
comments in the note preview and card excerpts (`journalPending` →
`stripPendingMarkersForDisplay`), the raw Journal entry markers and
in-place enrichment against a real writer + in-memory filesystem (`journalPending`,
`journalRawEntry`), and the raw Person note (`personSaveFirst`). What only a device can show —
that a real offline phone returns in seconds, that Syncthing carries the raw entry, and that
Obsidian renders it sensibly — is the checklist below. Still open on a device as of
2026-12-14: probe timing on a real packet-dropping network, the owner's own remote gateway, and
Syncthing/Obsidian rendering of a pending entry.)_

Capture must **never** wait on, or fail because of, a missing connection: the words are stored
first, and enriched when a provider is reachable.

- [ ] Airplane mode on. Capture an **Idea** → **Send**. Within a few seconds the raw note is in
      `Ideas/` and the saved screen offers one optional **Enrich** button (no **Edit**, and nothing
      asks you to wait — enriching is not required; open the note to edit it).
- [ ] With the remote gateway as the active provider (not local Relais), the same capture still
      saves in seconds — the pre-flight probe, not the 20 s request timeout, ends the wait.
- [ ] **Journal** → **Send** offline. Today's `Journal/YYYY-MM-DD.md` now contains the words
      between `<!-- carnet:pending id=… -->` / `<!-- /carnet:pending id=… -->` (hidden in
      Obsidian's reading view). Syncthing carries it like any note.
- [ ] A second offline Journal entry the same day appends after a `## HH:MM` heading; the first
      entry is untouched.
- [ ] Tap **Enrich**, then **Edit** while it is running → fix a typo → **Send**: the SAME entry is rewritten (no second
      entry), and it is enriched in place when the network is back.
- [ ] Network back → open Capture (or tap **Enrich**): each pending entry is replaced by its
      enriched version; no marker comments remain; entries around it are unchanged.
- [ ] Delete a pending entry's block in Obsidian, then **Enrich** → the file is left exactly
      as you edited it ("your version was kept"), no error loop.
- [ ] Open a journal day that still has a pending entry → **⋮ → Finish enrichment** enriches the
      pending entries one by one.
- [ ] **Person** offline → a raw note appears in `People/` (named from the first line of the card
      text); **Enrich** works, and the enriched note no longer says `pending-enrich`.
- [ ] With **Settings → Preview ideas before saving** ON, an **Idea** offline is saved as a raw
      note in `Ideas/` (not queued invisibly) with the optional **Enrich** button.
- [ ] A journal day holding a pending entry shows the **pending** badge on Home and in Search;
      it disappears once the last pending entry is enriched.
- [ ] **Share** a link offline → saved at once; the banner says "you appear to be offline" (not
      "AI enrichment failed"), with **Re-enrich**.

## Offline queue (capture while unreachable)

_(automated coverage: `npm -w @carnet/mobile run verify:capture-flow` — queue persistence/drain
logic via `queue.test.ts`; the airplane-mode/force-quit device behavior
itself is still manual)_

- [x] Put the phone in airplane mode (or stop the gateway). Capture an idea →
      **Send**. The capture is buffered on-device (AsyncStorage, `lib/queue.ts`),
      surfaced as queued — **not** a wedged UI or a lost note.
- [x] Re-enable the network → the queue **drains automatically** and the note
      lands in the vault. (2026-12-23, Pixel 8 Pro: gateway stopped and restarted, app left
      open; Home and an open note updated untouched.)
- [x] Force-quit the app while a capture is queued → relaunch → the queue persists
      and drains on reconnect. No orphaned/partial file in the vault (atomic
      tmp+rename write).

## At-rest encryption upgrade (queue + drafts)

_(automated coverage: `npm -w @carnet/mobile test -- queueCrypto captureDraft` —
the envelope, key handling, and the legacy-plaintext migration are unit-tested.
The device check below exists because the unit tests stub `expo-crypto` and
`expo-secure-store`: they cannot prove `getRandomBytesAsync` works under Hermes,
nor that a real upgrade over real queued data survives.)_

- [x] **crypto-js to `@noble` (2026-12-23, Pixel 8 Pro, Android 17):** with the published
      v0.12.2 APK, queue an Idea, a Journal entry and a Contact and leave an Idea draft, all
      with accents, Japanese and emoji. Upgrade in place to the CI release build of `ade9a3a`:
      still 3 waiting, draft text identical, and the queue drained to the right notes.
- [x] **Downgrade (same run):** queue an Idea and leave a draft in the new build, then install
      v0.12.2 over it: the draft opens and the queued Idea drains.

- [ ] **Install a build from before the encryption change**, capture 2-3 items
      while offline (airplane mode) so they sit in the queue, then **upgrade
      in place** to a current release build (do NOT uninstall — that wipes the
      queue and defeats the test).
- [ ] Open the app. The pending-sync count still shows the same number of items.
- [ ] Restore connectivity → the queue drains and every captured note lands in
      the vault. **Nothing is silently dropped** — a decryption failure is
      reaped as a corrupt row, so a migration bug shows up as vanished captures.
- [ ] On a dev build, inspect AsyncStorage: `carnet:queue:v1` and
      `carnet:capture_draft:v1:*` values start with `carnet-q1:` and contain no
      readable capture text.
- [x] Type into a capture form, background the app, force-stop it, relaunch →
      the draft is restored (proves encrypt+decrypt round-trips on-device). (2026-12-23,
      with an in-place upgrade between the stop and the relaunch.)

## Rich edit (WYSIWYG / RecentDetail)

_(automated coverage: `npm -w @carnet/mobile run verify:capture-flow` — byte-intact frontmatter
across body-only edits via `markdownRoundTrip.test.ts`; the rich-editor guard that keeps
unsafe notes in the Markdown editor (`richEditorGuard.test.ts`); the unedited-save no-op
(`wysiwygBaseline.test.ts`); restoring bare URLs, autolinks, wikilinks, callouts and the final
newline on an edited save (`wysiwygRestore.test.ts`). These run against the tiptap serializer in
node, NOT the TenTap WebView; boxes ticked below were checked on a Pixel 8 Pro, 2026-12-23,
with the release build of `ade9a3a`.)_

- [ ] Open a note from Recents → **RecentDetail**. The TenTap WYSIWYG editor loads
      the body; tags chip, geo chip, and attachments render.
- [x] Make an edit → **Save** → reload the file: the change persisted and the
      frontmatter header is byte-intact (no block collapse — the #1 WYSIWYG
      corruption mode). The blank line after the header is dropped (see `TODO.md`).
- [x] Focus a paragraph, Backspace, type, tick a task, insert an image, **Save**: all are in
      the file, and plain `README.md` / `example.com` text elsewhere stays plain.
- [x] Open a note that has none of the blocked constructs, change nothing, **Save**: the file's
      bytes and modification time are unchanged (no rewrite).
- [ ] Open a note containing a table, raw HTML, a footnote or a reference link: it opens in the
      Markdown editor, not the rich editor.
- [ ] Edit a note that contains a bare URL, an Obsidian `[[wikilink]]` and a `> [!note]`
      callout, **Save**: all three are still written exactly as authored. (2026-12-23: the
      wikilink and callout were; a URL containing `_` was not, see `TODO.md`.)

## Note preview theming (dark / light)

_(automated coverage: none visual; border colors come from the theme in the preview styles.)_

- [ ] In dark and light themes, a note with a blockquote, a horizontal rule and a code block
      shows visible, themed borders (no white-on-dark or invisible rules).

## Long retrospective citation labels

- [ ] A retrospective with a very long journal-title citation renders a capped label
      (no half-cut character), and tapping the citation opens the right note.

## Karakeep export (optional)

_(automated coverage: `npm -w @carnet/mobile test -- karakeep` — bookmark body
composition, re-export/update vs duplicate, incremental asset sync, the
not-configured error, and the unsupported-file-type notice are covered by
`karakeepNoteExport.test.ts`, `karakeepAssetSync.test.ts`, `karakeepExport.test.ts`
and `karakeepExportUi.test.ts`. The network calls against a live instance are
device-only.)_

- [ ] Settings → Karakeep URL + API key set.
- [ ] Open a note → **Send to Karakeep** → snackbar *"Exported to Karakeep"*. On
      the Karakeep instance: a text bookmark with the note body + the note's tags,
      and any image/file attachments uploaded as assets.
- [ ] **Re-export** the same note → confirm dialog *"This note is already in
      Karakeep. Update the existing bookmark…"* → **Update** → snackbar *"Updated
      in Karakeep"*. The **same** bookmark updates — no duplicate is created.
- [ ] Add a new image/file attachment to the note → re-export → **only the new
      attachment** is pushed; previously-synced assets are not duplicated
      (incremental asset sync).
- [ ] With the Karakeep URL blank, **Send to Karakeep** surfaces a "not configured"
      error instead of failing silently.
- [ ] Sharing/attaching a non-image, non-PDF file (e.g. `.txt`) and exporting →
      snackbar notes *"…is a file type Karakeep doesn't accept — kept in the vault
      only"*; the bookmark exists without the attachment (server allowlist, expected).

## Karakeep pending-sync queue (host unreachable)

(Device-verified end-to-end 2026-07-16; automated coverage:
`src/lib/pendingSync.test.ts`, `pendingSyncRunner.test.ts`, `hostReachability.test.ts`.)

- [ ] With the Karakeep host unreachable (airplane mode, or Tailscale off for a
      tailnet host): **Send to Karakeep** → after the ~20s timeout, snackbar
      *"Karakeep is unreachable — export queued…"* (NOT the red error banner).
- [ ] Home shows *"N export(s) waiting for Karakeep — will send when the server is
      reachable"* with a **Retry** button; tapping Retry while still offline is a
      fast no-op (~4s) and the banner stays.
- [ ] Restore connectivity → background then re-foreground the app → the queue
      drains automatically (no Retry tap); the note gains a `karakeepId` and the
      banner clears on the next Home focus (count may lag one focus — known).

## Voice setup (STT onboarding)

_(device-only: recognizer availability, on-device model download, and the
readiness banner all depend on the device's speech services. Exercising the
model-missing path needs a device without the English model — see the
`pixel-stt-device-recognizer-health` note.)_

- [ ] **Settings → Voice input → Check voice setup** reports the recognizer/model
      state: "ready", or an offer to **Download voice model** when the on-device
      English model is missing (the code-12 dictation dead-end).
- [ ] On a device that lacks the English model, the Home screen also shows a
      one-shot readiness banner once. (Both attached Pixels currently have the
      model, so this path needs a model-less device to exercise.)

## Unicode + collision edge cases

_(automated coverage: `npm -w @carnet/mobile run verify:capture-flow` — slug collision and
non-Latin H1 handling via `writer.test.ts` and `test/fixtures/repro.test.ts`)_

- [ ] Capture an idea titled `Mémoire & flux` → file lands at
      `Ideas/memoire-flux.md` (transliterated, not "untitled").
- [ ] Capture another idea that resolves to the same slug → `Ideas/memoire-flux-2.md`
      (collision suffix). The original file is untouched.


## When something fails

1. Note the step, the observed vs. expected behavior, and the relevant vault file
   if one landed wrongly.
2. **Enrichment** failures → check the OmniRoute URL + key in Settings and that the
   gateway is reachable from the phone (Tailscale/LAN).
3. **Export** failures → check the Karakeep URL + key, that the URL is `https://`
   (loopback/`10.x` HTTP excepted), and that the instance is reachable.
4. File an issue with the step number, logs, and the offending vault file/frontmatter.

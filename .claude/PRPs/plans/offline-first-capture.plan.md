# Plan: Offline-first capture

Status: in-progress

## Problem

With no connection the app was effectively unusable. Capture waited on an enrichment
provider; Journal and Person captures that failed were parked in an opaque queue — nothing
in the vault, nothing to edit, no way to enrich by hand. Reported by the owner as the reason
they had stopped using Carnet.

## Principle

Capture must never wait on, or fail because of, a missing connection. The user's words are
written to the vault FIRST, as a plain note they can see and edit; enrichment runs when a
provider is reachable — automatically (the queue) or on demand (**Enrich**, always optional).

## What shipped

1. **Fast offline detection** — `lib/enrichmentPreflight.ts`, used in
   `dispatcher.withFallbackChain`. A 4 s HEAD probe of a REMOTE provider's base URL fails the
   primary attempt in seconds instead of the 20 s request timeout, and the capture then takes
   the existing fallback-provider / queue path. Skips local providers, blank URLs and cleartext
   hosts the transport gate refuses. Positives cached 10 s; negatives never cached.
2. **Saved screen: one optional Enrich button** for Idea/Note/Person/Journal whose enrichment is
   queued or failed. Enriching is never required — the note is already saved and can be opened
   and edited as it is, so the card offers nothing but Enrich (and Done) and says so. The Edit
   button shown while an enrichment is RUNNING stays: it is the escape hatch from a long wait,
   and it reuses the existing "rewrite the same note" resubmit path.
3. **Person offline** — `lib/personSaveFirst.ts`, `lib/personOfflineSave.ts`. A transient
   failure writes a raw `pending-enrich` note to `People/` and queues an in-place retry
   (`PersonPayload.filepath` + baselines). `finishPendingEnrichment` now routes a pending
   Person note through the Person prompt. The `pending-enrich` marker is never carried onto the
   enriched note (`RAW_NOTE_MARKER_FIELDS`).
4. **Journal offline** — `lib/journalPending.ts`, `lib/journalRawEntry.ts`,
   `lib/journalOfflineSave.ts`. The raw words are appended to today's day file between a
   `<!-- carnet:pending id=… -->` marker pair. Enrichment replaces exactly that span. See
   "Journal design" below.
5. **Share** — fails fast via (1); the banner says "you appear to be offline" rather than
   "AI enrichment failed".

## Journal design (why it is not a file-level re-enrich)

A day file holds many entries, and `finishEnrichment.ts` deliberately refuses whole-file
re-enrichment of Journal (it would collapse the day). So the unit is the ENTRY:

- **Markers, not headings.** An enriched entry carries `#`/`##` headings of its own, so a
  heading cannot say where an entry ends. An explicit marker pair can, and is found by exact
  substring — independent of line endings, of the model's headings, and of the user having
  edited the words in between. Lookalike markers in the user's text are defused.
- **Never guess.** An entry is only touched when there is exactly one opening and one closing
  marker for its id, in order. A deleted, half-deleted, duplicated or reversed pair means "no
  longer the entry we wrote" and the file is left exactly as the user has it.
- **No stale snapshot.** The model call runs outside any lock. Its result is applied by
  `writer.updateJournalDayFile`, which takes the SAME locks as `appendJournal` and re-reads the
  file under them, so an entry appended (or another drain applied) mid-call is kept and nothing
  is re-asked of the model.
- **Edit** (shown while an enrichment is running) rewrites the words in place and then enriches that entry; if the entry has vanished
  the form is treated as a new capture, so words are never lost. An Edit tapped mid-write, or
  mid-enrichment, resumes the same entry / discards the abandoned reply (`shouldApply`).
- **Queue** rows carry `pendingEntryId`; a vanished entry counts as processed (it can never
  succeed, so it must not burn retries).
- **Note screen** — ⋮ → Finish enrichment on a day with pending entries enriches them one by
  one.

## Known limits (deliberate)

- Edit changes the entry's WORDS. Tags added while editing are unioned in and a newly set
  location replaces the day's; removing a tag/place, or changing places, is done in the file.
- A raw Journal entry's `people:`/`ideas:` frontmatter is carried onto the day only when the
  day has none (online, the first entry's frontmatter becomes the day's).
- Person raw notes are named from the first line of the card text and are not renamed when
  enrichment lands (the same accepted price as a save-first Idea).
- The in-app lock protects against Carnet's own writers; against Obsidian/Syncthing, SAF has
  no atomic compare-and-swap, so the same residual window as every other in-place write exists
  (re-reading under the lock keeps it to milliseconds).
- **The probe can be wrong the cautious way.** A probe that times out counts as unreachable
  (a network that drops packets never answers, and waiting it out is the stall being fixed),
  so a host that is up but slower than 4 s to answer HEAD is treated as offline: the capture
  is saved raw and enriched later — never lost, never an error. Failures are cached for 5 s so
  a drain of N queued rows pays one probe, not N.
- Stale queue rows (left behind by Edit-then-Send / Enrich) are skipped without a model
  call for Person (baseline bytes checked first) and Journal (entry looked up first); an old
  Idea/Note row still pays a model call before the existing baseline guard drops it.
- `CaptureScreen.tsx` is still over the 800-line norm (1,480 → 1,140 after the Person/Journal
  flows moved to `lib/useRawEntryFlows.ts`; 1,105 lines on main as of 2026-12-14 — `wc -l` it). What remains is the Idea/Note saved-screen actions
  and the `submit` state machine; they share about a dozen race-guard refs and call into that
  hook, so splitting them further needs the shared refs lifted out first (otherwise two hooks
  depend on each other) — a separate change.

## Follow-ups completed after the first PR

- **Idea with "Preview before saving" on** now saves a raw note offline (it used to fall back
  to the opaque queue): the preview's offline failure continues down the save-first path, skips
  a second doomed enrichment attempt, and offers the optional Enrich. A permanent failure still
  keeps the text and shows its message.
- **A journal day with pending entries is badged** on Home and Search: the note index reports
  `pending-enrich` for a day file with a well-formed pending entry, and clears it when the last
  one is enriched.
- The offline Person/Journal flows moved out of `CaptureScreen.tsx` into
  `lib/useRawEntryFlows.ts` — a verbatim relocation; the screen's tests were not changed.

## Device evidence (Pixel 10 Pro Fold, 2026-12-04, release build of #293 installed in place)

Offline (airplane mode), local provider, against a throwaway vault, with a fake OpenAI-style
provider tunnelled over `adb reverse` standing in for Relais so enrichment could land:

- Journal / Person / Idea / Share offline saves; a second same-day Journal entry appended under
  a `## HH:MM` heading; Edit rewrote the same entry (no duplicate).
- Auto-drain enriched pending Journal entries and the Person note in place — no markers left,
  tags merged, `created` kept, `status: pending-enrich` gone. Manual Enrich and ⋮ → Finish
  enrichment on a journal day each made exactly one model call.
- A REMOTE HTTPS provider (the OpenAI preset) with no network saved a raw note in about 6 s and
  the banner named the provider.

## Closed by code and tests (2026-12-14)

No new device evidence was gathered for this update. The 2026-12-04 Pixel evidence above is
unchanged. What changed is that two of the previously "unit tests only" gaps are now pinned
in code:

- **The packet-dropping path, end to end.** `dispatcherBlackhole.test.ts` (#301) drives
  `withFallbackChain` against a provider that never answers and asserts the capture falls to
  the fallback/queue path in probe time rather than the request timeout.
  `hostReachability.test.ts` covers the probe's abort case ("returns false when the probe times
  out"), and `enrichmentPreflight.test.ts` covers the skip rules (local provider, blank URL,
  cleartext) and the positive/negative caching. This is simulated, not a real blackhole.
- **In-app rendering of a pending entry.** `stripPendingMarkersForDisplay` (`journalPending.ts`,
  tests in `journalPending.test.ts`; wired into the note preview and card excerpts in
  `RecentDetailScreen.tsx` and `vault.ts`, #310) hides the `carnet:pending` marker comments in
  Carnet's own preview and excerpts. The file on disk is untouched.

## Unverified on device (still open)

- The probe timing on a REAL packet-dropping network (network up, provider silently
  unreachable). The 2026-12-04 TEST-NET (`192.0.2.1`) attempt did not reproduce a blackhole:
  from the app's side that address was judged reachable, so it was not a blackhole on that
  network.
- The owner's own remote gateway: the phone has OmniRoute set to "(no base URL set)", so
  nothing of the owner's was exercised. (The 2026-12-04 run did exercise a REMOTE HTTPS preset
  with no network, which saved a raw note in about 6 s.)
- Syncthing carrying, and Obsidian rendering, a pending entry.

## Acceptance

Automated: `verify:capture-flow` (includes the new suites). Device: the "Offline capture"
section of `docs/smoke-test.md`. This plan stays `in-progress` (it was NOT moved to
`completed/` on 2026-12-14) until the three items under "Unverified on device" have evidence
from a real phone.

# Google Play listing + donation links

Status: in-progress

**Changed 2026-12-23: the Play listing will be free.** The paid listing described under
"Context" was dropped. Google does not let a free app become paid, so this is permanent.
Donations (Track 2) are now the only income route.

## Context / decision (2026-08-22)

A feature-gated "pro unlock" was considered and rejected: AGPL-3.0 makes gates
trivially strippable, F-Droid/IzzyOnDroid builds would ship from source with
gates flipped, and the app's "no server, no account" constraint (CLAUDE.md)
leaves nowhere to validate entitlements. Chosen instead:

1. **Paid convenience listing on Google Play** — the same app, priced ~$3–5,
   free forever on GitHub Releases and IzzyOnDroid. Honest framing: pay for
   Play auto-updates and to support development.
2. **Donation links** — GitHub Sponsors (and optionally Liberapay) surfaced in
   the README, `.github/FUNDING.yml`, and a "Support development" row in the
   Settings screen.

Nothing here gates features; the FOSS distribution channels are unaffected.

## Track 1 — Google Play listing (free)

### Human actions (blocking; cannot be automated)

- [x] Play Console developer account: **already exists — Ventoux Labs
      organization account** (confirmed by JD 2026-08-22). Org accounts are
      not subject to the personal-account 12-testers/14-days closed-test
      requirement, so nothing gates production publishing except the
      remaining checkboxes below.
- [x] ~~Set up the payments/merchant profile~~ — not needed for a free app.
- [x] Accept Play App Signing. **Consequence:** Google holds the app signing
      key, so the Play build's certificate differs from the pinned self-signed
      release fingerprint used on GitHub/Izzy. Users cannot cross-upgrade
      between channels — document this; it is expected, not a bug.
- [x] Complete the Data safety form and content rating questionnaire. "No data
      collected" would be wrong: Google counts anything sent off the phone, and
      notes go to the AI provider the user sets up.

### Repo work (agent-executable)

- [x] **Privacy policy**: `PRIVACY.md` written (2026-08-22) — raw GitHub URL
      serves as Play's hosted privacy-policy link.
- [x] **AAB build path**: `build-release-apk.sh --aab` runs `bundleRelease`
      with the same injected signing (keystore becomes the Play *upload* key)
      and skips the adb-install step. First upload stays manual; do NOT wire
      Play upload into `release.yml` until the listing is live — and
      `release.yml`'s cert-fingerprint verification must never run against
      the AAB (Play App Signing re-signs downloads).
- [x] **Feature graphic**: generated 1024×500 at
      `fastlane/metadata/android/en-US/images/featureGraphic.png` via
      `scripts/generate-feature-graphic.sh` (reproducible; Stamped Paper
      tokens + bundled Space Grotesk/Inter).
- [x] **Store listing copy**: existing fastlane copy fits Play limits —
      title 6/30, short description ~75/80, full description 2166/4000. The Play
      listing needs its own full description: drop "or reply to a notification".
- [x] targetSdk verified from the prebuild chain: resolves to **36**
      (Expo SDK 54 default via ExpoModulesCorePlugin) — above Play's 35 floor.
- [x] **Play variant** (2026-12-23): `CARNET_CHANNEL=play` at prebuild leaves out
      the capture notification and the Android Auto entry, which Play review would
      likely refuse. `build-release-apk.sh` refuses the wrong variant, and CI
      checks the merged manifest with `verify-play-prebuild.sh`.
      Build: `CARNET_CHANNEL=play npx expo prebuild --clean -p android`, then
      `scripts/build-release-apk.sh --aab`.
- [x] When the listing is live (2026-12-24, v0.13.3): say in the website guides that the capture
      notification is only in the GitHub version, and update "Get Carnet".
- [x] **Automatic upload** (2026-12-24): `play-upload.yml` sends each release tag to
      internal testing. The account setup in `docs/play-upload-setup.md` is the owner's.
- [x] **Docs**: README "Get Carnet" section added — three channels, pricing,
      cross-upgrade caveat, PRIVACY.md link.

## Track 2 — Donations

### Human actions (blocking)

- [ ] Enroll in GitHub Sponsors (verified 2026-08-22: neither `bearyjd` nor
      the org — now `ventouxlabs` after the repo move — had a listing) and/or
      create a Liberapay account.
      Requires identity + payout (Stripe) setup.

### Repo work (agent-executable, after handle exists)

- [ ] `.github/FUNDING.yml` with the real handle(s). Do not commit
      placeholder handles — a bad handle renders a broken Sponsor button.
- [ ] README support section (one paragraph + badge).
- [ ] Settings screen: a "Support development" link row opening the sponsor
      URL via `Linking.openURL`. Extract nothing new — this is a wiring
      change; add a smoke assertion to `SettingsScreen.test.tsx` per the
      existing screen-test pattern.

## Ordering

With the Ventoux Labs org Play account already in place, Track 1 has no
calendar gate — repo work (privacy policy, AAB path, feature graphic, README)
proceeds immediately; the remaining human steps are Play App
Signing acceptance, and the Data safety / content rating forms. Track 2 still
waits on Sponsors/Liberapay enrollment.

## Non-goals

- No license keys, feature flags, or entitlement checks anywhere.
- No Play-exclusive features. The Play build has less: no capture notification
  and no Android Auto inbox.
- No hosted paid service.

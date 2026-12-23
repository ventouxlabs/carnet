# Plan: Replace crypto-js without breaking queued data

Status: in-progress

Roadmap item 7 (`crypto-js deprecated`, tracked in #237).

**Owner's decision, 2026-12-22:** option A (`@noble/ciphers` and
`@noble/hashes`, with randomness still from `expo-crypto`) under Strategy 1
(same `carnet-q1` envelope, key derivation and construction). Phases 1 and 2
are implemented; phase 2's device upgrade check passed 2026-12-23 on a Pixel 8 Pro
(see `docs/smoke-test.md`). Phase 3 has not started. The sections below up to
"Phased rollout" are the proposal as decided on, so their "today" is crypto-js.

## Summary

#237 is the Renovate Dependency Dashboard. It lists `crypto-js` as deprecated
with no replacement PR available, so Renovate will not do this migration for
us. The dependency is small in surface but guards user data at rest, so the
migration must be proven byte-compatible before anything is swapped.

## Verified facts (main at v0.12.1)

crypto-js import sites in runtime source (tests and the vector generator aside):

| Site | Imports | Use |
|---|---|---|
| `apps/mobile/src/lib/queueCrypto.ts:35-39` | `crypto-js/aes`, `hmac-sha256`, `enc-base64`, `enc-utf8`, `enc-hex` | Seals queue rows and capture drafts at rest |
| `apps/mobile/src/lib/mdcrmCapturePackage.ts:10-12` | `crypto-js/sha256`, `enc-base64`, `enc-hex` | `sha256Base64Bytes` package hashes |

Consumers of `queueCrypto`: `apps/mobile/src/lib/queue.ts` (sealed
`carnet:queue:v1` rows) and `apps/mobile/src/lib/captureDraft.ts` (capture
drafts).

Declarations: `apps/mobile/package.json:29` (`crypto-js`) and `:73`
(`@types/crypto-js`). `packages/shared` declared both too although nothing under
`packages/shared/src` imported them; that declaration has been removed.

### The on-disk format that must keep working

`queueCrypto.ts` produces `carnet-q1:<ivB64>:<ctB64>:<macB64>`:

- Master key: 32 random bytes, base64 in expo-secure-store under
  `carnet.queue.key.v1`. Randomness comes from `expo-crypto`
  (`getRandomBytesAsync`) because Hermes has no `globalThis.crypto`.
- Derived keys: `enc = HMAC-SHA256(message="carnet-queue-enc-v1", key=master)`,
  `mac = HMAC-SHA256(message="carnet-queue-mac-v1", key=master)`. Note
  crypto-js argument order is (message, key).
- Cipher: AES-256-CBC, PKCS#7, 16-byte random IV, key passed as a raw
  WordArray (so used as a key directly, NOT as a passphrase through crypto-js's
  EVP KDF).
- MAC: `HMAC-SHA256(key=mac, message="carnet-q1:" + ivB64 + ":" + ctB64)`,
  base64, compared before decrypting (encrypt-then-MAC).
- Plaintext is UTF-8.

Legacy plaintext rows are detected via `isEncryptedEnvelope`; that path is
untouched by this work.

## Hard constraints

- Sealed `carnet:queue:v1` rows and capture drafts written by shipped builds
  must stay readable after an in-place upgrade. A decrypt failure is reaped as a
  corrupt row by `drainQueue`, so a silent incompatibility would delete queued
  captures.
- No SQLite. No `.env` files. All persistence stays in AsyncStorage + SecureStore.
- No native module that complicates the three `patches/` entries or the F-Droid
  build.
- The `queueCrypto` exported API (`encryptPayload`, `decryptPayload`,
  `isEncryptedEnvelope`, `__resetQueueKeyCache`) and the key-promise caching
  behavior (see the comment at `queueCrypto.ts` on `keysPromise`) stay as is.

## Candidate libraries (options for the owner)

**A. `@noble/ciphers` + `@noble/hashes`, fed by expo-crypto random bytes.**
Pure JS, audited, maintained, tree-shakable, no native code, works on Hermes.
`cbc` from `@noble/ciphers/aes` (PKCS#7 by default), `hmac` and `sha256` from
`@noble/hashes`. Randomness is already injected by caller, matching how
`queueCrypto` works today. Trade-offs: speed is below native (queue payloads are
small JSON, so acceptable); two packages instead of one; pure ESM/export-maps
need checking against Metro and vitest resolution; base64/UTF-8 helpers must be
written (small, and trivially testable) or taken from existing code.
Recommended as the default option, subject to owner review.

**B. A native crypto module** (for example `react-native-quick-crypto`). Fast and
broad, but adds a native dependency that needs prebuild config, may need a new
patch or plugin, complicates the F-Droid build, and `mobile-android` CI must
prove it compiles. Higher risk for a payload this small; not recommended unless
payload sizes grow.

**C. Web Crypto polyfill.** Would force async everywhere and still needs a
native or JS backend underneath; no advantage over A.

**D. Stay on crypto-js.** Zero risk now, but leaves a deprecated crypto
dependency with no security-fix path. Acceptable only as a deferral.

For `mdcrmCapturePackage.ts`, `sha256` from `@noble/hashes` replaces
`SHA256(Base64.parse(b64)).toString(Hex)`; `expo-crypto` digests are async and
would change the sync signature of `sha256Base64Bytes`, so they are not a drop-in.

## Byte-compatibility strategy

**Strategy 1 (preferred): keep the envelope and key derivation, swap only the
primitives.** The format is made entirely of standard primitives (AES-256-CBC
PKCS#7, HMAC-SHA256, base64, UTF-8), so a conforming implementation reads and
writes identical bytes. No migration, no new envelope tag, no rewrite of stored
data, trivial rollback (old and new builds read each other's rows). Correctness
is proven by known-answer vectors rather than argued.

**Strategy 2: versioned envelope, read-old/write-new** (for example
`carnet-q2:`), keeping a crypto-js reader for `carnet-q1:`. Allows changing the
construction (for example to AES-GCM/ChaCha20-Poly1305) but keeps crypto-js in
the tree for the legacy reader until all rows age out, which defeats the goal of
removing the dependency, and makes rollback lossy (an old build cannot read
`q2` rows). Only worth it if the owner also wants to change the construction;
that would be a separate plan.

Recommendation: Strategy 1.

## Test list

All new tests live next to the modules (`queueCrypto.test.ts`,
`mdcrmCapturePackage.test.ts`, plus a vector fixture file) and run in
`npm -w @carnet/mobile test` and `verify:capture-flow`.

1. **Known-answer vectors generated with crypto-js** (generation script run once
   in phase 1, outputs committed as literals, not regenerated at test time):
   - AES-256-CBC/PKCS#7: fixed key, fixed IV, plaintexts of 0, 1, 15, 16, 17 and
     multi-block lengths, plus multi-byte UTF-8 (emoji, accents); expected
     ciphertext base64.
   - HMAC-SHA256 for the MAC over `carnet-q1:<iv>:<ct>`.
   - **Key derivation step:** fixed 32-byte master -> expected `enc` and `mac`
     hex for both labels (guards the (message, key) argument order).
   - SHA256 of base64-decoded bytes for `sha256Base64Bytes` (empty input,
     small input, a larger image-sized buffer).
2. **Decrypt-old-envelope fixtures (the queued-data readability requirement).**
   Committed `carnet-q1:` envelopes, produced by the crypto-js implementation
   under a fixed master key (SecureStore stub seeded with that key), must
   decrypt to the exact expected plaintext under the new implementation. This
   is the concrete readability test: it fails if any primitive, label, argument
   order, padding or encoding differs.
3. **Cross-implementation round trip:** envelopes sealed by the new code with a
   fixed IV must equal the crypto-js-produced envelope byte for byte (inject the
   IV through the mocked `getRandomBytesAsync`).
4. **MAC failure:** flipped bit in iv, ciphertext and mac each reject with
   "failed authentication" before any decrypt; shifted field boundary (the
   separator-canonicalization case already described in `macInput`) still
   rejects.
5. **Malformed/truncated envelopes:** missing fields, empty fields, wrong tag,
   truncated ciphertext (not a block multiple, with a valid MAC over the
   truncated bytes), over-long IV field, bad padding with a valid MAC, invalid
   UTF-8 after a valid MAC.
6. **Key handling:** corrupt master key entry still throws and does not
   overwrite; concurrent first-use `Promise.all` seals share one key (existing
   tests must pass unmodified).
7. **Existing suites unchanged:** `queue.test.ts`, `captureDraft.test.ts` and
   the legacy-plaintext migration tests must pass without edits.

## Phased rollout

1. **Vectors and fixtures against crypto-js.** One PR, tests only (plus a
   generation script kept out of the shipped bundle). Proves the harness is
   correct against the incumbent before anything changes. **Done.**
   - Vectors: `apps/mobile/src/lib/cryptoVectors.fixture.ts`, written by
     `apps/mobile/scripts/gen-crypto-vectors.mjs`. Do not regenerate them to
     make phase 2 pass.
   - Tests: `queueCrypto.vectors.test.ts` and `mdcrmCapturePackage.test.ts`.
   - Observed: crypto-js does not validate PKCS#7 padding or the block length.
     With a valid MAC, a padding length of 0xff or a truncated ciphertext
     decrypts to `""` instead of throwing. The tests accept either outcome, so
     a stricter library passes.
   - For phase 2: one vector starts with a byte order mark, which
     `TextDecoder` strips unless `ignoreBOM` is set.
2. **Swap behind the same module API.** **Implemented; the device upgrade check
   under "What needs a device" passed 2026-12-23.** One PR changing only the primitive
   calls inside `queueCrypto.ts` and `mdcrmCapturePackage.ts`. Phase-1 tests
   pass unmodified. Add the chosen library, verify Metro bundling, `mobile`
   and `mobile-android` CI, and bundle size.
   - Base64 and UTF-8 conversion live in `apps/mobile/src/lib/byteEncoding.ts`.
     Its base64 decoder accepts only the canonical spelling. UTF-8 goes through
     the engine's URI functions, as in crypto-js, not `TextDecoder`.
   - Bad padding or a partial block behind a valid MAC now throws, where
     crypto-js yielded `""`. The queue and drafts treat both the same way.
   - `queueCrypto.interop.test.ts` checks both directions against crypto-js on
     random inputs.
   - Android bundle (Hermes bytecode, both libraries installed): 6,365,984 to
     6,440,392 bytes, +74 kB or 1.2 %. Metro does not tree-shake, so all of
     `aes.js` ships.
3. **Remove the dependency.** Drop `crypto-js` and `@types/crypto-js` from
   `apps/mobile/package.json` (the `packages/shared` declarations are already
   gone) and delete the vector generator and `queueCrypto.interop.test.ts`
   (also listed in the `verify:capture-flow` script). Refresh the lockfile; update
   `docs/CODEMAPS/dependencies.md` and the comments in `queueCrypto.ts` and
   `byteEncoding.ts` that mention crypto-js.

Each phase ships in its own release so a problem can be bisected to one change.

## Rollback

Under Strategy 1 the stored format never changes, so rollback is reverting the
phase-2 PR: the old build reads rows written by the new one. Phase 3 is a
dependency-only revert. Do not delete or rewrite any stored row as part of this
work. Under Strategy 2, rollback is lossy for rows written after the switch,
which is a further reason to prefer Strategy 1.

## What needs a device

Automated vectors prove the primitives, not the real storage. Before shipping
phase 2, on an Android device that has the **currently installed release build**
with a non-empty offline queue and a saved capture draft: upgrade in place to
the phase-2 build (same signing, no uninstall, since uninstalling wipes
AsyncStorage and the SecureStore key), then confirm the queue drains and the
draft restores with the original text, including a row containing non-ASCII
text. Also confirm a row written by the new build opens after downgrading to the
old build. Record the result in the phase-2 PR and `docs/smoke-test.md`.
Hermes runtime behavior of the chosen library (typed arrays, ESM resolution) is
likewise only fully confirmed on device.

## Questions put to the owner

- Option A vs. deferral (D)? **Option A** (2026-12-22).
- Is changing the construction (AEAD) wanted at all, or strictly out of scope?
  **Out of scope:** Strategy 1 keeps it (2026-12-22).
- Acceptable bundle-size delta for the swap? Not set; the measured delta is
  under phase 2.

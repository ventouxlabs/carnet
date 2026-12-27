# Carnet Privacy Policy

**App:** Carnet (`com.ventouxlabs.carnet`) · **Publisher:** Ventoux Labs ·
**Last updated:** 2026-12-27

Carnet is a local-first note-capture app. There is no Carnet server and no
account: your notes are plain Markdown files written to a folder on your
device that you own and sync yourself (e.g. with Syncthing).

## What we collect

Nothing. Carnet has no analytics, no trackers, no advertising SDKs, and no
telemetry. Crash diagnostics, when enabled, are written to local files on your
device and never transmitted anywhere by the app.

## Where your data lives

- **Notes, photos, and voice-memo transcripts** are stored as files in the
  capture folder you choose (or the app's private sandbox if you don't).
  They leave your device only through whatever sync tool *you* configure.
- **Settings and the offline capture queue** are stored in the app's local
  storage on your device.
- **API keys** (for your AI provider and optional Karakeep instance) are
  stored in the Android Keystore via `expo-secure-store`, never in plaintext.

## Network access

Carnet has no server and never contacts Ventoux Labs.

AI features are optional and controlled by one switch in Settings. It is off on a new
install (an existing install with a provider already set up stays on). While it is off,
Carnet sends nothing to any AI provider and does not fetch pages you share.

Carnet makes these requests:

- **Your AI provider** (only with AI features on). It receives the text you capture and, for photos and business
  cards, the image. If you ask a question about your notes, it receives the text of the
  notes used to answer. To suit your vault, a request can include tags you already use.
  Carnet also checks whether the provider is reachable and can list its models. OpenAI,
  Groq, OpenRouter, Anthropic and Google Gemini addresses are built in as choices, but
  nothing is sent to them unless you select and set one up. The provider's own privacy policy then applies.
- **Your Karakeep server** (optional). It receives a note and its attachments only when
  you tap "Send to Karakeep".
- **Pages you share** (only with AI features on). When you share a web link to Carnet, the app fetches that page to
  read its title and description. The site sees a normal request from your device.
- **Map links.** A shortened Google Maps link that you add as a location is opened to find
  the place it points to.
- **Links you tap.** "Privacy policy" and "Report this answer" open a GitHub page in your
  browser. Carnet does not add your question, the answer or your notes to it.

Your phone's own services may also use the network when Carnet asks them for speech
recognition, your location, or a place name. See the permissions below.

## Device permissions

- **Microphone** — voice capture and dictation. Speech-to-text uses the
  speech-recognition service installed on your device (e.g. Google's); whether
  that service processes audio on-device or in the cloud is governed by that
  service's own settings and policy.
- **Camera** — business-card and photo capture. Images are saved locally and
  sent only to your configured AI provider for OCR/vision enrichment, and only with AI
  features on.
- **Location** — optional, only when you add a location to a capture. Your phone's
  location and geocoding services supply the position and place name, which are saved
  in the note.
- **Notifications** — the optional quick-capture notification. The Google Play version
  does not have it and does not ask for this permission.
- **Storage / folder access** — writing notes into the capture folder you
  select.

Each permission is requested only when the corresponding feature is first
used, and every feature degrades gracefully if you decline.

## Your data, your exit

Everything Carnet produces is plain Markdown and ordinary image files in a
folder you control. Uninstalling the app removes its private storage
(settings, queue, keys); files in an external capture folder are untouched.

## Changes and contact

This policy changes only via a public commit to this file in the app's
source repository: <https://github.com/ventouxlabs/carnet>. Questions or
concerns: open an issue there.

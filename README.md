<div align="center">
<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
    <img src="docs/assets/banner-light.png" alt="Carnet: phone notes for your Obsidian vault" width="880">
  </picture>
</h1>

[![Build](https://img.shields.io/github/actions/workflow/status/ventouxlabs/carnet/ci.yml?branch=main&label=build&color=2C6155)](https://github.com/ventouxlabs/carnet/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ventouxlabs/carnet?color=2C6155)](https://github.com/ventouxlabs/carnet/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-2C6155)](LICENSE)

</div>

Carnet is an Android app for catching a thought before it goes. Type it, say it or
photograph it, and it becomes a plain Markdown file in a folder you own. Syncthing, or any
sync tool you already use, carries that folder to your Obsidian vault. There is no account
and no Carnet server.

<p align="center">
  <img src="website/img/idea.webp" width="24%" alt="Typing a rough idea">
  <img src="website/img/note.webp" width="24%" alt="The finished note, with tags, an action and related notes">
  <img src="website/img/todos.webp" width="24%" alt="Every open task in the vault, linked to its note">
  <img src="website/img/home-dark.webp" width="24%" alt="Recent captures in dark mode">
</p>

[Watch the 46-second video](https://www.youtube.com/watch?v=MAvsnjGwDb4) to see it working on a phone.

The screenshots and video use sample notes, and the AI text in them was written for the demo.

## Get Carnet

Carnet is free and needs Android 7 or newer. Install it from either place:

- **[Google Play](https://play.google.com/store/apps/details?id=com.ventouxlabs.carnet)** updates itself.
- **[GitHub](https://github.com/ventouxlabs/carnet/releases/latest)** has the APK, about 110 MB. This version also has the
  persistent capture notification and its Android Auto inbox.

Then pick a folder under **Settings → Storage** so your notes land somewhere you can sync.

Choose one and stay with it. The two are signed differently, so switching means
uninstalling first, which clears Carnet's settings, saved keys and any notes kept only
inside the app. Carnet is not on F-Droid or
[IzzyOnDroid](docs/fdroid/izzyondroid-submission.md), and there is no iOS version.

- [Sync with your computer](docs/sync-setup.md)
- [Use a server with a self-signed certificate](docs/self-signed-certs.md)
- [Privacy policy](PRIVACY.md)

## What it does

| Mode | You give it | You get |
|------|-------------|---------|
| Idea | text or dictation | `Ideas/{slug}.md`, saved at once, then titled, tagged and expanded |
| Note | text or dictation | `Notes/{slug}.md`, saved at once. Your wording is kept and actions become `- [ ]` tasks |
| Journal | text or dictation | an entry added to `Journal/YYYY-MM-DD.md` |
| Contact | a business card photo, plus context | `People/{Firstname-Lastname}.md` |
| Photo | a picture, plus context | the image in `Photos/` and a note in `Ideas/` |
| Audio | a recording | the file in `Audio/` and a note in `Ideas/`, transcribed when you ask |

You can also share links, text, images and files from other apps, reply to the capture
notification (GitHub version only), or use the home screen widget. Inside the app you can search titles, tags and
full text, and, with AI on, ask your provider about the notes a search finds.

The **Todos** screen collects Markdown checkboxes across the active vault. Search
matches task text or the source note title. Choose **Open**, **Completed**, or
**All**; filter by capture mode and source-note tags (any selected mode and any
selected tag match, with the filter categories combined). Sort by **Newest** or
**Oldest** using the source note's date, or by **Source**. Optional source grouping
keeps tasks from each file together, even when notes share a title. View choices
are remembered separately for each profile and vault folder. Task completion
still updates the checkbox in its original Markdown file.

Any note can optionally be pushed to a self-hosted **Karakeep** instance from its detail screen ("Send to Karakeep" → text bookmark + tags + image/file attachments). Export is opt-in and configured per device.

## AI (optional)

Carnet works without AI. Turn on **Settings → AI features** to have titles, tags and tidying
up done by a provider you choose, with your own API key. New installs start with it off.

- **On the phone:** [Relais](https://github.com/ventouxlabs/relais)
- **On your network:** OmniRoute, Ollama, LM Studio or another OpenAI-compatible server
- **Hosted:** OpenAI, Anthropic, Google Gemini, Groq, OpenRouter or any OpenAI-compatible API

With AI off, every capture is saved as you wrote it. With it on, if your provider cannot be
reached, the words are saved anyway and finished later.

## How it works

```
phone                                              computer
Carnet ──writes Markdown──► your folder ──sync──► your Obsidian vault
   │
   └──optional──► your AI provider
```

The files are the source of truth. There is no database and no background service of ours.
See [docs/CODEMAPS/architecture.md](docs/CODEMAPS/architecture.md) for the code.

## Layout

```
apps/mobile/       the Android app (Expo 54, React Native, TypeScript)
apps/mdcrm/        optional Markdown contact and event processor, with a CLI
packages/shared/   @carnet/shared: note types and Markdown helpers
website/           the public site and user guides (plain HTML)
docs/              setup guides and developer notes
```

## Build from source

You need Node 20+, npm 10+, and an Android device or emulator.

```bash
# Install once at root (postinstall applies patches/ via patch-package)
npm ci

# Build the shared package (types + markdown helpers)
npm run build:shared

# Run mobile in Expo
npm run mobile

# Type-check
npm -w @carnet/mobile run typecheck
npm -w @carnet/shared run typecheck

# Build/test the optional server-side Markdown processor
npm run mdcrm:build
npm run mdcrm:test
```

To contribute, start with [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).

## License

AGPL-3.0-only

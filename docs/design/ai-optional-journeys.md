# Carnet with optional AI

Android · Expo / React Native · Design proposal for Markdown capture into an Obsidian vault

**A saved capture is complete.** With AI off, the user can write, dictate, photograph, record, share, edit and find a note without setting up a provider. With AI on, Carnet can also structure a capture, read a card, rewrite a note or answer a question about search results.

Current journeys describe the mobile source on the shared checkout. Proposed labels and messages appear in **bold**. Braces stand for values at runtime. Use singular copy for one item. The source map is [frontend.md](../CODEMAPS/frontend.md). Screen names below refer to [mobile screens](../../apps/mobile/src/screens/), with supporting components and domain logic in the adjacent folders. [DESIGN.md](../../DESIGN.md) owns all visual decisions.

## Common screen behavior

Keep the capture form full width. Put the destination near the save action, with the active vault name when there are multiple profiles. Use existing cards for review and confirmation, a sheet for secondary actions and a single primary action per state. Apply the existing theme in both appearances. Give the switch its name and checked state, announce save results once, and return focus to the input on recovery. Remove hidden controls, their accessible labels and their layout space together.

| State | Visible response |
| --- | --- |
| Editing | Keep the draft, metadata and attachments through permission prompts, Back from review and configuration changes. Empty input gets **Add something to save.** A photo, recording or shared file counts as content. |
| Writing | **Saving…** Disable repeat submission. Pin the destination at the first tap, including attachment writes and later updates. |
| Saved | **Saved** · **{relative path}** · **Done**. In the private folder show **Saved inside Carnet. This note won’t sync and will be deleted if you uninstall Carnet.** In shared storage show **Saved in {vault}.** A local write cannot confirm Syncthing delivery. |
| Write failed | **Couldn’t save to {vault}. Check folder access and try again.** Keep inputs and offer **Try again** and **Choose folder**. For full storage use **Free up space and try again.** Reuse any completed attachment write. |
| Provider failed before saving, on only | Keep the original form or preview. **Couldn’t prepare the preview.** Offer **Save original** and **Try again**. For rejected credentials use **Check your API key in Settings.** For a rejected model use **Choose another model in Settings.** |
| Provider failed after saving, on only | **Saved** · **Couldn’t tidy this note.** Offer **Try again** and **Done**. For a scheduled retry use **Saved. Carnet will try again when connected.** Never expose raw exceptions or credentials. |
| Concurrent edit | Keep the latest file. For an explicit operation show **This note changed. Open the latest version before trying again.** · **Open note**. Never replay an old draft over an edit. |

Off means no provider requests, readiness probes, model browsing, link previews for enrichment, AI retries, pending indicators, AI-only actions or provider errors outside the explicit setup journey. Keep ordinary storage, permission, conflict and export feedback. Treat a provider running on the phone as AI. The proposed boundary for Android speech is in §6.

## 1. First launch and upgrade

**Current.** Home shows “Nothing captured yet”, a New idea shortcut and a dismissible folder prompt. Pick a folder opens Settings → Storage. The default folder is private. The default active provider is OmniRoute with a blank URL. CaptureScreen writes the first idea, then attempts cleanup. CaptureSavedCard shows “Tidying it up didn't work (OmniRoute URL not configured)” even though the write succeeded. A pending stamp can follow the user into results and detail.

**Off.** Open Home directly. **Nothing captured yet** · **Tap New idea to save your first note.** Keep **New idea** primary. Above the list show **Notes stay inside Carnet until you choose a folder. Uninstalling Carnet deletes notes saved here.** · **Pick a folder** · **Not now**. Remember dismissal. Choosing a folder opens **Storage** → **Pick folder** → Android folder grant → **Save**. Show **New captures will go to {folder}.** Earlier files stay at their original paths. Cancel returns to the previous destination. First capture ends at **Saved** with the location message above. No setup prompt after saving.

**On.** A returning user sees recent notes and the usual capture shortcut. A new user reaches this state through Settings. No onboarding detour. If the existing provider is unreachable, keep capture available and show recovery only when an operation fails.

**First read.** Resolve the stored choice before provider work or AI UI appears, including cold shares, widgets and notification replies. An explicit choice wins. When the choice is missing, migrate once after reading legacy provider settings and secure keys. Enable an existing, deliberately configured provider, including an explicitly selected keyless local setup. Count saved credentials, a configured self-hosted endpoint or an explicitly saved usable local configuration. Ignore shipped presets, default model IDs, an untouched loopback URL and Karakeep credentials. If only an inactive provider is configured, enable the switch and request a provider choice in Settings before any calls. An unused saved provider must never silently replace the active destination. If the active entry is incomplete, use the setup state in §10. A transient read failure suppresses AI for that session and retries the read without overwriting the stored choice.

## 2. Typed idea and note

**Current.** New idea opens the text field. The chevron or long press opens **Note** and other modes. Both support dictation and the + metadata sheet. CaptureScreen saves text first by default, then updates the same file. Preview ideas before saving changes the Idea route only. Note always saves first. The shared submit view promises cleanup and the raw writer stamps pending status. Edit during cleanup can resubmit an already saved file.

**Off.** **What’s on your mind?** for Idea, **Write a note or checklist** for Note. Keep **Tap to dictate**, **Tags**, **Location** and supported attachments. **Save** → **Saving…** → **Saved** in Ideas/ or Notes/. Use a local title from the first meaningful line, with a dated fallback. Preserve Markdown, checkboxes and user metadata. No pending status, generated title, preview, promotion or retry. **Edit** on a saved capture targets that file. The notification reply and Drive Inbox handoff use the same local completion rule, including duplicate protection. A successful reply says **Idea saved**.

**On.** Default **Save** → **Saved** · **Tidying with {provider}…** · **Done**. Completion refreshes the same card and file. An edit supersedes the old result. For Idea with preview enabled, use **Preview** → **Preparing preview…** → **Review idea** · **Save** · **Edit**. Keep existing idea maturity actions here only when supported. **Save original** bypasses cleanup on failure. A notification reply has no review surface and saves first.

**Problem to resolve.** Hiding the failure banner alone leaves the background call, retry and pending metadata intact. Select the local path before the preview preference, and finish the save before any enrichment continuation.

## 3. Journal

**Current.** **Continue today’s journal** leads to **Transcript — speak or type**, **Additional notes**, tags, location, places and attachments. CaptureScreen asks the provider for a preview before appending. A transient failure uses a marked raw entry and queues a retry. Configuration and authentication failures leave the form open. The generic **Save** button obscures the extra review step.

**Off.** Show **Today’s journal** · **{local date}**. Keep both fields and the + sheet. **Add entry** → **Adding entry…** → **Added to today’s journal** · **Open journal** · **Done**. Append the supplied text once to Journal/{date}.md, preserving other entries and their metadata. Use a local entry heading and ordinary Markdown without an enrichment marker. If the day changes during review or retry, retain the date chosen at submission. An edit of a saved entry replaces only that entry.

**On.** **Preview entry** → **Preparing entry…** → **Review journal entry** · **{date}** · **Add entry** · **Edit**. On a provider failure offer **Add original entry**. If the automatic offline fallback already appended it, show **Added to today’s journal. Carnet will try again when connected.** No second append action. A retry targets only the saved entry ID. If the entry was removed, end the retry.

## 4. Contact and business card

**Current.** The mode sheet says **Contact** and advertises scanning. PersonInput opens CardScannerModal for camera capture, **Use as business card** or **Retake**. Vision reads the card into editable text. Meeting context can be dictated. A second provider step structures the person for review. Offline saving uses a pending People note. The card scanner also has a separate card capture and OCR persistence path.

**Off.** **Contact** · **Enter contact details or dictate context**. Show **Name and contact details** and **Meeting context**. Require details or context. **Save contact** → **Saved** · **People/{filename}.md**. Use the first line or a dated **Contact** title, retain the full text and avoid guessing name parts. Hide the scan button, camera route, scanner hints and OCR retry. A card can still be photographed through **Photo**.

**On.** Keep manual entry. With a vision route, show **Scan card** → **Capture** → **Use as business card** → **Reading card…** → editable **Card text**. Append recognized text to the current input. **Review contact** → **Save contact** · **Edit**. If the image is unreadable show **Couldn’t read this card.** · **Retake** · **Enter details**. If the camera is denied show **Allow camera access to scan a card.** · **Open settings** · **Enter details**. Without a vision model show **Enter details** and keep model setup in Settings. If structuring fails offer **Save original**.

**Problem to resolve.** A scanner failure must preserve typed details. If the card image was already saved, show **Card photo saved. Add the contact details below.** Only confirm a People note after that write. Never repeat the card write on retry.

## 5. Photo

**Current.** PhotoCaptureScreen requests camera permission, captures a thumbnail, collects transcript and notes, then **Send** calls vision. The user reviews generated Markdown before saving the image and note. Failure produces a stub with “Vision enrichment unavailable” and a retry. The mode sheet mentions gallery access but the screen opens the camera.

**Off.** **Allow camera** → **Capture** → **Captured** · **Add context** · **Transcript** · **Notes** · **Retake** · **Save photo**. Context is optional. Write Photos/{filename} and an Ideas/ note titled **Photo · {date and time}**, with the actual image embed and supplied context. Leave out empty sections. **Saved** · **Open note** · **Done**. No **Send**, generated preview, failure placeholder or retry. If access is denied show **Allow camera access to take a photo.** · **Open settings** · **Back**.

**On.** With vision, use **Preview note** → **Reading photo with {provider}…** → **Review photo note** · **Save** · **Edit context** · **Retake**. Show the actual vision provider. On failure show **Couldn’t describe this photo.** · **Save photo** · **Try again**. Without vision use the direct save path. A later **Re-run AI cleanup** updates the paired note only.

**Problem to resolve.** A provider failure and a missing Markdown file need different recovery. If the image exists but the note write failed, show **Photo saved. Couldn’t save the note.** · **Retry note**. Reuse the existing image path. Apply this pattern to all paired files.

## 6. Audio and dictation

**Current.** AudioCaptureScreen requests microphone access, records with a timer and saves an Audio/ file plus an Ideas/ note. The actual dispatcher transcribes on the device and inserts a Transcript section. Settings still warns about doubling provider spend. The saved view enters a transcription state before the helper checks the preference. Manual transcription is available in detail. Dictation uses Android speech services separately.

**Off.** **Allow microphone** → **Tap to record** → **Recording · {elapsed}** · **Stop & save** · **Cancel** → **Saving recording…** → **Saved** · **Open note** · **Done**. Keep playback and typed notes. If permission is denied show **Allow microphone access to record audio.** · **Open settings** · **Back**. If only the recording was written show **Recording saved. Couldn’t save the note.** · **Retry note**. Hide automatic and manual recording transcription, model downloads for recordings and their errors. Mode description **Record an audio note**.

**On.** Same recording path. With **Auto-transcribe audio on save** selected, show **Saved** · **Transcribing on this device…** and allow **Done** immediately. On completion show **Transcript added**. If the model is missing show **Recording saved. Download the voice model to transcribe it.** · **Download voice model** · **Done**. On failure show **Recording saved. Couldn’t transcribe it.** · **Retry transcription**. With automatic transcription disabled, offer **Transcribe** only in eligible detail views. Apply the same rules to shared audio.

**Boundary for approval.** Treat recorded-audio transcription as an optional AI feature. Keep live **Tap to dictate** as an input method in both modes, including Android speech setup and permission recovery. Explain **Dictation uses your Android speech service.** Avoid promising offline dictation. Remove the provider billing warning. The audio path has no provider cleanup step.

## 7. Shared text, links, images and files

**Current.** Android Share opens ShareReceiveScreen with the received payload and optional voice or typed context. Text and links use a text provider, with a link preview for URLs. Images use vision. The fallback still writes a note but exposes the failure and **Re-enrich**. Audio and other files have their own local write paths. The initial progress label assumes a provider even for a local file.

**Off.** **Shared with Carnet** → show **Text**, **URL** or **Files ({count})** and an image thumbnail where available. **Add context** · **Notes** · **Save to vault** → **Saving…** → **Saved** · **Done**. Use the granted Android content URI. Preserve the following in an Ideas/ note.

- Text → **Shared text** · supplied text · optional **Context**.
- Link → **Shared link** · **Source** with the URL · **Excerpt** for distinct shared text · optional **Context**. No page fetch.
- Image → **Shared image** · embed the copied Photos/ file · include the shared caption and optional **Context**. No generated description.
- Audio or another file → **Shared audio** or **Shared file** · **File** with a working link · optional **Context**. Keep existing attachment destinations.

**On.** Same input and **Save to vault**. For a link show **Fetching link preview…** only during the fetch. For text or links show **Preparing note with {provider}…**. For an image with vision show **Reading image with {provider}…**. Use the local version if unavailable. After a failed attempt show **Saved. Couldn’t tidy this share.** · **Try again** · **Done**. Retry against the saved note and paired file without relying on an expired share grant. With no vision route, save the image directly. Other files use local progress. Shared audio follows §6.

**Problem to resolve.** Reuse the existing share sanitization and safe filename handling even when bypassing the model. Retain the original source and context. For an expired grant show **Couldn’t open this file. Share it again from the original app.** For an oversize file show **This file exceeds the {limit} MB limit.** For an empty intent show **There’s nothing to save.** · **Close**. No provider retry for these failures.

## 8. Note detail

**Current.** RecentDetailScreen renders the note, metadata, attachments, related notes and audio player. Its overflow sheet chooses among **Finish AI cleanup**, **Re-run AI cleanup**, **Enhance writing** and **Transcribe** based on the file. A separate metadata row reads pending status from frontmatter. Shared error banners and retry callbacks can outlive the action that produced them.

**Off.** Open any existing note, including an enriched note, saved answer or pending journal day. Display its readable content, tags, links and attachments. Keep **Edit** → **Save**, **Attach photo**, **Move to Archive**, file details, playback and configured exports. Keep the current editor and unsaved-change protection. Hide AI rows, pending stamps, generated-action notices, errors and retry buttons. Keep internal markers out of reading view. Old generated prose and transcripts remain editable content.

**On.** Show only supported actions for the current file. Use **Finish AI cleanup** for a pending capture or marked journal entries, otherwise **Re-run AI cleanup** for supported text or an image with a usable source and vision route. A finished local capture can receive an explicit cleanup where supported. Keep saved Ask answers out of capture cleanup. Show **Enhance writing** for eligible prose and **Transcribe** for eligible audio. Explain replacement before a rewrite with **Replace this note’s text with a new version?** · **Replace text** · **Cancel**. For a journal use **Tidy {count} unfinished entries?** · **Tidy entries** · **Cancel**. Use **Updating note…** → **Note updated**. For a missing attachment show **Can’t find the original file.** Preserve the note and offer **Close**.

**Problem to resolve.** File eligibility alone cannot authorize a request. Recheck the switch on action, retry and result application. A pending marker alone cannot establish that a retry is scheduled.

## 9. Search and Ask

**Current.** SearchScreen combines indexed results and body matches. A query with candidates exposes Ask and its first-use disclosure. AskScreen reads a bounded set of notes, sends selected content, shows sources and saves a synthesis to Notes/ only on request. Search cards independently read pending status. Tags and Todos use local vault data.

**Off.** **Search notes** → query and filters → results or **No matching notes** · **Clear filters** when filters are active. Keep **Tags**, **Todos**, local task updates and previously saved answers. Remove the Ask bar, subtitle, disclosure, errors and pending stamps. A stale Ask route returns to Search with the query and filters intact.

**On.** With a nonempty query and readable candidates show **Ask about this note** or **Ask about these {count} notes**. Use the deduplicated selection count. Before a first remote request, or after changing remote destinations, show **Send notes to {provider}?** · **Carnet will send your question and text from up to {count} matching notes, including older notes.** · **Continue** · **Cancel**. Name any permitted fallback destination before sending. For a local provider use **Answer on this device** only when the entire route stays local.

**Answer states.** **Reading your notes…** → **Asking {provider}…** → answer · **Based on {used} of {matched} matching notes** · **Sources** · **Save to vault**. Tap a source to open the original. **Saved to Notes.** Disable repeat save. If no bodies can be read show **None of these notes could be read.** · **Back to search**. For a failed answer show **Couldn’t answer this question.** · **Try again** · **Back to search**. A failed save keeps the answer available for a local retry.

**Problem to resolve.** The button count can exceed the number of bodies used. Display the actual count after packing and keep the original vault pinned through Save. Canceling the disclosure must send nothing.

## 10. Settings and adding a key

**Current.** SettingsScreen places LLM provider above Storage. The provider section has an active picker, custom entries, models, key controls, connection tests and routing roles. Selecting an entry takes effect immediately, editing it requires **Save provider**, and general preferences use the page’s **Save**. Local readiness probes can start on mount. An old migration banner tells users to configure OmniRoute “to continue capturing”. Settings transfer can clear stored keys.

**Off.** Put **AI features** directly below **Appearance**, above **Storage**. Use one switch with helper **Turn on to tidy notes, scan cards and ask questions about your vault.** Hide provider configuration, migration notices, prompts, model controls and AI behavior preferences. Keep vault profiles, folder selection, appearance, editor, dictation setup, notification, Karakeep and general settings transfer. Use **Export settings** and **Import settings** with **API keys stay on this device.** For imports that clear keys, confirm **Replace settings and remove saved API keys?** · **Import** · **Cancel**. Import must never enable AI by itself.

**Turning on.** The switch opens setup if the active provider is incomplete. Keep the switch off until confirmation. Back or **Cancel** discards the setup draft. If there is a usable saved provider, go straight to the review in §11. For a new provider, combine that review with the confirmation below. Persist the choice immediately on confirmation, independently of the page’s Save. Preserve unrelated unsaved fields. While saving the choice show **Saving setting…**. On failure show **Couldn’t save this setting. Try again.** and return to the last confirmed state.

**On.** Below the checked switch show **Provider** · **{name} · {model}** · **Manage providers**. For an incomplete migrated setup show **Finish setting up {name}** · **Set up provider**. Keep local capture available until ready. Under **AI options** retain **Preview ideas before saving**, **Reuse existing vault tags**, **Auto-transcribe audio on save** and prompt overrides. Their helpers read **Review an idea before it’s written.**, **Suggest tags already used in this vault.** and **Create a transcript on this device after saving audio.** Keep the existing defaults. Put optional routing under **Advanced** with **Vision provider**, **Fallback provider** and **Enhance provider**. Show the resolved destination for each role. Changing the active provider must never send a key to a different host.

### Add or change a provider

| Screen | Copy and behavior |
| --- | --- |
| Choose | **Choose a provider** · **Gemini** · **Claude** · **OpenAI** · **Other OpenAI-compatible provider** · **Local or self-hosted**. Preserve existing presets and custom entries. Show **Add provider** in the manager. No automatic provider selection from pasted key text. |
| Configure | **Connect {provider}** · **API key** · **Paste your API key** · **Model** · **Choose a model** or **Enter model ID**. Mask the key. For custom entries add **Provider name** and **Base URL** with **Enter the API base URL without /chat/completions.** Show the destination host before testing. For an explicitly keyless local route use **API key (optional)**. |
| Model | **Browse models** · **Loading models…** · **Use this model**. If listing is unsupported show **Enter a model ID from your provider.** Allow manual entry throughout. Offer **Vision model (optional)** with **Choose a model that can read images for photos and card scans.** |
| Check | **Test connection** · **Testing {provider}…** · **Connected to {provider}**. Use a small test without vault content. A reachable host alone cannot confirm model support. Show **Check the base URL.**, **Enter an API key.**, **Check your API key.**, **Choose a supported model.** or **Couldn’t reach {provider}. Try again.** as applicable. Keep the form editable. |
| Confirm | **Use {provider}?** · **Carnet can send new captures and their context to {host} for processing.** For a fully local route use **Processing stays on this device.** Show any additional destinations. **Turn on AI** or **Save provider** for an existing enabled setup. Allow offline setup with **Save without testing** followed by explicit confirmation. For an unreachable provider, preserve the draft and offer this option only after local validation passes. |
| Manage | **Key saved** · **Replace key** · **Remove key**. A blank replacement retains the old key. For removal show **Remove this API key from Carnet?** · **Remove key** · **Cancel**. If the active route loses its required key, stop provider work and return to setup. Preserve other entries. |

**Compatibility.** A key belongs to its provider and endpoint. Use the OpenAI-compatible chat interface for custom providers, Gemini and Claude. Gemini’s base is `https://generativelanguage.googleapis.com/v1beta/openai/` and Claude’s is `https://api.anthropic.com/v1/`. The existing client appends `/v1/chat/completions` to a server root. Resolve the complete endpoint once, preserving existing root-style configurations and avoiding duplicate version segments. Support manual model IDs and capability-specific routes. A text connection alone cannot establish vision support. [Gemini compatibility](https://ai.google.dev/gemini-api/docs/openai) · [Claude compatibility](https://platform.claude.com/docs/en/api/openai-sdk)

Keep API keys in SecureStore. Save the provider, key and enabled choice as one user-visible operation. If storage fails, preserve the previous usable configuration and show **Couldn’t save provider. Try again.** Never display the key in a preview, log, export or error. Keep existing endpoint validation and explicit trust checks.

## 11. Switching with existing notes and queued items

**Current.** App startup, foreground, capture mount and Home retry can trigger queue processing. Home’s **Sync** dialog mixes enrichment with the language of file sync. The queue includes references to saved files and older captures that exist only in the queue. Journal retries target marked spans. Karakeep exports have their own queue. A file may carry a pending marker even when no automatic retry exists.

**Off.** Apply immediately, including with work in progress. Show **AI features off**. If there was work underway add **Saved notes are kept. Automatic cleanup has stopped.** Retain the provider, key and preferences for later. Cancel outstanding requests where possible. Ignore late callbacks, errors and writes from the previous setting, including after an off → on cycle. Requests already delivered may have reached the provider. Keep completed writes. An open preview returns to its original input, with **Save** or the relevant local action. Close AI sheets and return from Ask to Search. Keep draft edits and local saves intact.

**While off.** No queue count, sync dot for enrichment, retry dialog, pending stamps or queue warning on capture. Suppress stale status from the cache and file metadata on every surface. Keep real sync conflicts and export status. Never rewrite a vault just to change the switch. New local captures have no enrichment markers or queued work.

| Existing item | Off | On again |
| --- | --- | --- |
| Completed note, answer or transcript | Read and edit normally. | No automatic rewrite or upload. |
| Saved raw note or journal span | Keep the original file and marker. Preserve user edits. | Offer **Finish AI cleanup** where supported. Read the current file before any explicit action. |
| Queued retry for a saved capture | Pause without consuming attempts. Keep the original vault, file or entry ID and conflict baseline. | Hold for review. Skip deleted or changed targets. Never recreate a missing saved capture. |
| Older queue item with no saved file | Recover locally into its original vault, once. Preserve attachments, tags, date and context. Remove the queue item only after a durable write. | Use the same local recovery path. Do not send it automatically. |
| Failed or unreadable item | Retain the payload. For a genuine local recovery problem show **Some captures couldn’t be saved.** · **Review captures**. | Show the same recovery action. Keep failed provider jobs separate from local recovery. |

For local recovery show **Save recovered captures** · **{count} captures are stored on this device.** · **Save to {vault}**. If access is lost show **Choose the original folder to recover these captures.** · **Choose folder**. For an unreadable payload show **This capture couldn’t be opened.** Keep it available for recovery. Never redirect a prior capture to the current profile by default. Use a stable receipt so a restart after writing and before acknowledging the row cannot duplicate a file or journal entry.

**On.** Show **Turn on AI features?** · **New captures can be processed by {provider}. Existing notes stay as they are.** Include the destination disclosure from §10. If there are paused retries add **{count} earlier captures are available to review.** · **Turn on AI** · **Cancel**. After enabling show **AI features on** and, only for paused work, **Review earlier captures**. New eligible work may retry automatically. Older work stays held across restarts.

**Review earlier captures.** Group by original vault. Show title, date, destination and current state. Start with nothing selected. Use **Choose captures** → **Send {count} to {provider}** or **Keep originals**. Confirm **Keep these notes as they are and stop retrying?** · **Keep originals** · **Cancel**. Retire only the selected retries. Keep the notes available for later manual cleanup. Show **pending** only for an active retry. For a held item show **Review earlier captures** instead. Use **Changed since capture** or **File unavailable** for excluded items. Never offer a bulk action on unreviewed vault contents.

## Decisions for approval

- **Speech.** Keep live Android dictation in both modes and gate recorded-audio transcription. This preserves hands-free capture while making the switch cover automatic and manual transcription.
- **Earlier captures.** Require explicit review before resending paused work. This matters especially if the user changes providers while AI is off.
- **Credentials.** Retain keys on disable. Offer removal in the enabled provider manager. If users need to delete a key while off, the alternative is a credential removal action in general storage settings.

## Priorities

### Required for the toggle

1. **P0 — Resolve the choice once.** Migrate existing setups, default fresh installs to off and enforce the choice before every request, background drain and late write. Test cold launch, direct share, notification reply, widget, foreground and rapid switching.
2. **P0 — Complete every local capture.** Provide direct Markdown saves for text, journal, contact, photos and shares. Preserve paired files, metadata, sanitization and edit identity. Verify a first idea saves with no provider traffic, error, marker or queued work.
3. **P0 — Protect prior captures.** Pause retries, recover queue-only content locally, preserve vault boundaries and prevent duplicate writes. Verify an edited note, a deleted journal entry and a switched vault across restart.
4. **P0 — Gate the whole interface.** Remove AI controls, prompts, progress, errors, pending stamps and accessibility labels across Home, capture, detail, Search, Ask and Settings. Verify real storage failures and export feedback remain visible.
5. **P1 — Complete setup and enabled journeys.** Support provider-specific keys, compatible endpoints, manual models, vision eligibility, destination disclosure and original-save recovery. Verify Gemini, Claude, a custom endpoint and an existing local provider. Check both themes and Android Back behavior.

### Optional improvements

1. **P2 — Clarify storage.** Offer **Open note** on every confirmation and a guided move for earlier private captures after a folder change.
2. **P2 — Simplify review.** Show a before-and-after comparison for text replacements and let users restore the original after a rewrite.
3. **P3 — Improve media intake.** Add gallery selection to Photo, or shorten its mode description to **Take a photo**. Support reviewing multiple shared files before saving.

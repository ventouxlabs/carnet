/**
 * Detail / preview / edit / delete screen for one entry in the recents list.
 *
 * The screen itself is a composition layer: it owns the note's `body` (the
 * single source of truth every action reads and rewrites), the load/missing
 * state, and the navigation wiring. Everything decidable in isolation lives in
 * lib/ (recentDetailView, noteAttachments, noteRelated, karakeepExportUi,
 * markdownStyle, plus the useNoteDetailSettings / useNoteEditSession /
 * useKarakeepExport / useNoteAudioPlayer hooks), and each self-contained UI
 * block lives in components/.
 *
 * Frontmatter never round-trips through the editor: it is split off on enter
 * and reattached byte-exact on save — see lib/useNoteEditSession.ts.
 */

import { useAiEnabled } from "../lib/useAiEnabled";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Linking, ScrollView, StyleSheet, View } from "react-native";
import {
  ActivityIndicator,
  FAB,
  IconButton,
  Portal,
  Text,
} from "react-native-paper";
import Markdown from "react-native-markdown-display";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { deriveTitle } from "@carnet/shared";

import type { RootStackParamList } from "../../App";
import {
  extractFrontmatterField,
  moveToArchive,
  readNote,
  stripFrontmatter,
  stripPairedBinaryLinks,
  updateNoteIfUnchanged,
} from "../lib/writer";
import { ArchiveNoteDialog } from "../components/ArchiveNoteDialog";
import { DiscardEditsDialog } from "../components/DiscardEditsDialog";
import { makeImageRule } from "../components/markdownImageRule";
import { NoteEditActionBar } from "../components/NoteEditActionBar";
import { NoteIssueBanner } from "../components/NoteIssueBanner";
import { NoteActionsSheet } from "../components/NoteActionsSheet";
import { PhotoAttachModal } from "../components/PhotoAttachModal";
import {
  NoteAttachmentsCard,
  type ResolvedAttachment,
} from "../components/NoteAttachmentsCard";
import { NoteAudioPlayerCard } from "../components/NoteAudioPlayerCard";
import { NoteDetailSkeleton } from "../components/NoteDetailSkeleton";
import { NoteFileInfoDialog } from "../components/NoteFileInfoDialog";
import { NoteMarkdownEditCard } from "../components/NoteMarkdownEditCard";
import { NoteMetaRow } from "../components/NoteMetaRow";
import { NoteMissingState } from "../components/NoteMissingState";
import { RelatedNotesCard } from "../components/RelatedNotesCard";
import { PersonJournalLinksCard } from "../components/PersonJournalLinksCard";
import { RecentDetailSnackbars } from "../components/RecentDetailSnackbars";
import { RichNoteEditor } from "../components/RichNoteEditor";
import { markdownStyle } from "../lib/markdownStyle";
import {
  imageUrisByRel,
  openAttachment,
  resolveNoteAttachments,
} from "../lib/noteAttachments";
import { computeRelatedNotes } from "../lib/noteRelated";
import {
  activeIssue,
  busyLabel,
  formatDate,
  formatMode,
  isActionsBusy,
  noteCapabilities,
} from "../lib/recentDetailView";
import { insertRelatedLink } from "../lib/relatedNotes";
import { findPersonJournalMatches, type PersonJournalMatch } from "../lib/personJournalLinks";
import { reEnrichNote, transcribeNote } from "../lib/noteReprocess";
import {
  finishPendingEnrichment,
  isPendingEnrich,
  isReEnrichableMode,
  reEnrichNoteInPlace,
} from "../lib/finishEnrichment";
import { hasPendingEntries, stripPendingMarkersForDisplay } from "../lib/journalPending";
import { finishAllPendingJournalEntries } from "../lib/journalRawEntry";
import { enhanceNoteProse } from "../lib/enhanceProse";
import { attachPhotoToNote } from "../lib/attachPhotoToNote";
import { FALLBACK_PROVIDER_FIELD } from "../lib/dispatcher";
import { isSynthesisNote } from "../lib/frontmatter";
import { ACTION_COPY } from "../lib/noteActionCopy";
import { issueHandlers } from "../lib/noteIssueHandlers";
import { MIN_TAP_TARGET, useCarnetTheme } from "../lib/theme";
import { useKarakeepExport } from "../lib/useKarakeepExport";
import { useNoteAudioPlayer } from "../lib/useNoteAudioPlayer";
import { useNoteEditSession } from "../lib/useNoteEditSession";
import { useJournalEntryHold } from "../lib/journalEntryHold";
import { useOpenNoteUpdates } from "../lib/useVaultDataChanges";
import {
  loadCachedNoteIndex,
  resolveNoteEntry,
  tagsForNote,
  upsertNoteInIndex,
  type NoteIndexEntry,
} from "../lib/vault";
import {
  removeFromHistory,
  removeFromHistoryByFilepath,
  updateCaptureTitleByFilepath,
} from "../lib/storage";
import { useNoteDetailSettings } from "../lib/useNoteDetailSettings";
import { resolveContextRoot } from "../lib/vaultRoot";

type Props = NativeStackScreenProps<RootStackParamList, "RecentDetail">;

export default function RecentDetailScreen({ route, navigation }: Props) {
  const theme = useCarnetTheme();
  const { entry, vaultContext } = route.params;
  const { profileId } = vaultContext;
  // The route context was captured before navigation. Keep this resolved root
  // stable for every edit/view attachment operation even if Settings switches
  // profiles while this detail screen remains mounted.
  const noteRoot = useMemo(() => resolveContextRoot(vaultContext), [vaultContext]);

  const [body, setBody] = useState<string>("");
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [confirmVisible, setConfirmVisible] = useState(false);
  // Secondary actions live in a bottom sheet behind the header overflow;
  // the raw file path lives in a "File info" dialog off that sheet. Edit is
  // the screen's single primary action (the FAB).
  const [actionsOpen, setActionsOpen] = useState(false);
  const [fileInfoOpen, setFileInfoOpen] = useState(false);
  const [reEnriching, setReEnriching] = useState(false);
  const [reEnrichError, setReEnrichError] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [enhancing, setEnhancing] = useState(false);
  const [enhanceError, setEnhanceError] = useState<string | null>(null);
  const [enhancedWith, setEnhancedWith] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachingPhoto, setAttachingPhoto] = useState(false);
  const [attachPhotoError, setAttachPhotoError] = useState<string | null>(null);
  const [photoAttached, setPhotoAttached] = useState(false);
  // Generic success snackbar (saved, AI cleanup finished, transcript added).
  const [notice, setNotice] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  // Which re-run-AI-cleanup variant ran last, so the banner's Retry repeats it.
  const lastReEnrichRef = useRef<() => void>(() => undefined);
  const { karakeepConfigured, richEditorOptIn } = useNoteDetailSettings();
  // Guard against fast double-taps on Delete — the in-flight archive can
  // race with a second handler call and produce a confusing UI state.
  const deletingRef = useRef(false);
  // Same guard for the Re-enrich button — re-running the LLM call twice
  // would write the .md twice, with whichever finishes second winning.
  const reEnrichingRef = useRef(false);
  const transcribingRef = useRef(false);
  const enhancingRef = useRef(false);
  const attachingPhotoRef = useRef(false);
  // Mounted guard — Back-during-write can unmount before the in-flight
  // updateNote resolves; setState after that triggers a React warning. The
  // write itself still lands on disk.
  //
  // There are FOUR of these in play: this one plus one each inside
  // useNoteEditSession, useKarakeepExport and useNoteAudioPlayer. They are
  // interchangeable — all four flip false at the same instant — ONLY because
  // all four hooks are mounted by this component and each sets its ref from a
  // `[]`-dep effect, so they share one lifecycle. If any of these hooks is ever
  // mounted by a separately-lifecycled component (a modal, a lazily-mounted
  // panel, a list row), that assumption breaks and every cross-hook guard has
  // to be re-verified; do not collapse them into a single shared ref on the
  // strength of them agreeing today.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const onNoteSaved = useCallback(() => setNotice(ACTION_COPY.save.success), []);
  const edit = useNoteEditSession({
    body,
    filepath: entry.filepath,
    entryId: entry.id,
    entryTitle: entry.title,
    profileId,
    rootOverride: noteRoot,
    richEditorOptIn,
    onBodyChange: setBody,
    onSaved: onNoteSaved,
  });
  const karakeep = useKarakeepExport({
    body,
    filepath: entry.filepath,
    entryTitle: entry.title,
    vaultContext,
    rootOverride: noteRoot,
    onBodyChange: setBody,
  });
  const audio = useNoteAudioPlayer(body, noteRoot);

  // Header overflow (⋮) — the entry to the secondary-actions sheet. Hidden
  // while editing (the edit surface has its own Save/Cancel chrome).
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: edit.editMode
        ? undefined
        : () => (
            <IconButton
              icon="dots-vertical"
              style={styles.headerMore}
              onPress={() => setActionsOpen(true)}
              accessibilityLabel="More actions"
            />
          ),
    });
  }, [navigation, edit.editMode]);

  useEffect(() => {
    let mounted = true;
    // Marked void: every outcome (incl. the missing-file case) is handled
    // by the try/catch/finally inside — nothing can escape this IIFE.
    void (async () => {
      try {
        const content = await readNote(entry.filepath);
        if (!mounted) return;
        setBody(content);
      } catch {
        // Most common cause: user renamed or deleted the note in Obsidian
        // since carnet captured it. Show the missing-file banner instead
        // of an opaque error.
        if (!mounted) return;
        setMissing(true);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [entry.filepath]);

  // Unsaved-changes guard. preventDefault + show the discard dialog when the
  // user tries to navigate away with dirty edits, replaying the blocked action
  // only if they confirm. Re-subscribes whenever isDirty changes so the closure
  // always reads the current value.
  const { isDirty, showDiscardPrompt } = edit;
  useEffect(() => {
    const unsub = navigation.addListener("beforeRemove", (e) => {
      if (!isDirty) return;
      e.preventDefault();
      const blocked = e.data.action;
      showDiscardPrompt(() => navigation.dispatch(blocked));
    });
    return unsub;
  }, [navigation, isDirty, showDiscardPrompt]);

  const handleDelete = useCallback(async () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setConfirmVisible(false);
    setArchiveError(null);
    try {
      await moveToArchive(entry.filepath, resolveContextRoot(vaultContext));
    } catch (e: unknown) {
      // The note is still in the vault: stay on the screen, say so, and let the
      // user retry. (Silently closing used to leave them believing it was gone.)
      const msg = e instanceof Error ? e.message : String(e);
      console.warn("[RecentDetail] archive failed:", msg);
      deletingRef.current = false;
      if (mountedRef.current) setArchiveError(msg);
      return;
    }
    try {
      // Remove by id (recents-opened) AND by filepath (tag-browser-opened notes
      // carry a synthesized id that won't match) so no ghost row survives.
      await removeFromHistory(entry.id, profileId);
      await removeFromHistoryByFilepath(entry.filepath, profileId);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn("[RecentDetail] removeFromHistory failed:", msg);
    } finally {
      // Same release as handleRemoveFromHistory (#114). This path only avoided
      // the latch by accident — every await above is already caught, so it
      // always reached goBack(). Releasing explicitly means that stays true if
      // a future edit adds an uncaught await.
      deletingRef.current = false;
    }
    navigation.goBack();
  }, [entry.filepath, entry.id, navigation, profileId, vaultContext]);

  const handleRemoveFromHistory = useCallback(async () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    try {
      // Mirrors handleDelete's best-effort shape: warn and still navigate away,
      // rather than leaving the user on a screen whose note is already gone.
      await removeFromHistory(entry.id, profileId);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn("[RecentDetail] removeFromHistory failed:", msg);
    } finally {
      // Releasing the guard is the point (#114). This handler previously had
      // no try/catch at all, so a rejection skipped goBack() AND left the ref
      // latched — and because the ref is SHARED with handleDelete, both
      // destructive actions stayed dead for the rest of the screen's life,
      // with no feedback. The guard exists to stop a double-tap while a
      // removal is in flight, not to be a one-shot fuse.
      deletingRef.current = false;
    }
    navigation.goBack();
  }, [entry.id, navigation, profileId]);

  // Enrichment rewrites the title and tags, and every OTHER surface (Home
  // cards, tag browser, search) reads those from the cached note index and the
  // recents history — not from this screen's state. Best-effort: a failure
  // must not undo a write that already landed, but it is logged.
  const refreshNoteSurfaces = useCallback(
    (markdown: string) => {
      const warn = (what: string) => (err: unknown) => {
        console.warn(`[RecentDetail] ${what} failed:`, err instanceof Error ? err.message : String(err));
      };
      void upsertNoteInIndex(entry.filepath, markdown, profileId).catch(warn("index refresh"));
      void updateCaptureTitleByFilepath(
        entry.filepath,
        // Drop paired-attachment/image-embed lines first: a no-H1 image
        // re-enrich leaves `![](../Photos/x.jpg)` as the first body line, and
        // deriveTitle would otherwise adopt that raw link as the title.
        deriveTitle(stripPairedBinaryLinks(stripFrontmatter(markdown)).trimStart()) || entry.title,
        profileId,
      ).catch(warn("recents title refresh"));
    },
    [entry.filepath, entry.title, profileId],
  );

  const handleReEnrich = useCallback(async () => {
    if (reEnrichingRef.current) return;
    reEnrichingRef.current = true;
    setReEnrichError(null);
    setReEnriching(true);
    try {
      const outcome = await reEnrichNote({
        body,
        filepath: entry.filepath,
        vaultContext,
        rootOverride: noteRoot,
      });
      if (outcome.kind === "updated") {
        setBody(outcome.nextBody);
        refreshNoteSurfaces(outcome.nextBody);
        setNotice(ACTION_COPY.reEnrich.success);
      } else setReEnrichError(outcome.reason);
    } finally {
      // Explicit release (#114 pattern, see handleDelete): reEnrichNote catches
      // internally today, so this can't currently latch — but a future uncaught
      // await must not pin actionsBusy with no feedback.
      reEnrichingRef.current = false;
      setReEnriching(false);
    }
  }, [body, entry.filepath, noteRoot, refreshNoteSurfaces, vaultContext]);

  // Reuses the re-enrich in-flight ref and error slot: both are "re-run the
  // enrichment call on this note", they are mutually exclusive (a note is
  // either image-backed or a pending text capture, never both), and sharing
  // keeps the busy-state wiring in `actionsBusy` unchanged.
  const handleFinishEnrichment = useCallback(async () => {
    if (reEnrichingRef.current) return;
    reEnrichingRef.current = true;
    setReEnrichError(null);
    setReEnriching(true);
    try {
      // A Journal day file is finished entry by entry: each raw entry the user
      // captured offline is enriched IN PLACE, and the rest of the day is left
      // exactly as it is — see journalRawEntry.ts.
      const outcome =
        entry.mode === "journal"
          ? await finishAllPendingJournalEntries({ filepath: entry.filepath }, vaultContext)
          : await finishPendingEnrichment({
              body,
              filepath: entry.filepath,
              mode: entry.mode,
              vaultContext,
            });
      if (outcome.kind === "updated") {
        setBody(outcome.markdown);
        refreshNoteSurfaces(outcome.markdown);
        // Some entries landed, a later one did not: keep the work, say why.
        if ("reason" in outcome && typeof outcome.reason === "string") {
          setReEnrichError(outcome.reason);
        } else setNotice(ACTION_COPY.finish.success);
      } else setReEnrichError(outcome.reason);
    } finally {
      // Explicit release (#114 pattern, see handleDelete) — see handleReEnrich.
      reEnrichingRef.current = false;
      setReEnriching(false);
    }
  }, [body, entry.filepath, entry.mode, refreshNoteSurfaces, vaultContext]);

  // The third member of the re-enrich family, and the only one not gated on the
  // note being stuck: "I edited this note, run enrichment on my edit". Shares
  // the same ref/error slot as the two above for the same reason — only one of
  // the three may ever be in flight.
  const handleGeneralReEnrich = useCallback(async () => {
    if (reEnrichingRef.current) return;
    reEnrichingRef.current = true;
    setReEnrichError(null);
    setReEnriching(true);
    try {
      const outcome = await reEnrichNoteInPlace({
        body,
        filepath: entry.filepath,
        mode: entry.mode,
        vaultContext,
      });
      if (outcome.kind === "updated") {
        setBody(outcome.markdown);
        refreshNoteSurfaces(outcome.markdown);
        setNotice(ACTION_COPY.reEnrich.success);
      } else setReEnrichError(outcome.reason);
    } finally {
      // Explicit release (#114 pattern, see handleDelete) — see handleReEnrich.
      reEnrichingRef.current = false;
      setReEnriching(false);
    }
  }, [body, entry.filepath, entry.mode, refreshNoteSurfaces, vaultContext]);

  const handleTranscribe = useCallback(async () => {
    if (transcribingRef.current) return;
    transcribingRef.current = true;
    setTranscribeError(null);
    setTranscribing(true);
    try {
      const outcome = await transcribeNote({ body, filepath: entry.filepath, rootOverride: noteRoot });
      if (outcome.kind === "updated") {
        setBody(outcome.nextBody);
        setNotice(ACTION_COPY.transcribe.success);
      } else setTranscribeError(outcome.reason);
    } finally {
      // Explicit release (#114 pattern, see handleDelete) — see handleReEnrich.
      transcribingRef.current = false;
      setTranscribing(false);
    }
  }, [body, entry.filepath, noteRoot]);

  const handleEnhance = useCallback(async () => {
    if (enhancingRef.current) return;
    enhancingRef.current = true;
    setEnhanceError(null);
    setEnhancedWith(null);
    setEnhancing(true);
    try {
      const outcome = await enhanceNoteProse({ body, filepath: entry.filepath });
      if (outcome.kind === "updated") {
        setBody(outcome.nextBody);
        setEnhancedWith(outcome.providerLabel);
      } else setEnhanceError(outcome.reason);
    } finally {
      // Explicit release (#114 pattern, see handleDelete) — see handleReEnrich.
      enhancingRef.current = false;
      setEnhancing(false);
    }
  }, [body, entry.filepath]);

  const handleAttachPhoto = useCallback(
    async (base64: string, mime: string, basename?: string) => {
      if (attachingPhotoRef.current) return;
      attachingPhotoRef.current = true;
      setAttachPhotoError(null);
      setAttachingPhoto(true);
      try {
        const outcome = await attachPhotoToNote({
          filepath: entry.filepath,
          base64,
          mime,
          basename,
          rootOverride: noteRoot,
        });
        if (outcome.kind === "attached") {
          setBody(outcome.nextBody);
          setPhotoAttached(true);
        } else setAttachPhotoError(outcome.reason);
      } finally {
        // Explicit release (#114 pattern, see handleDelete) — see handleReEnrich.
        attachingPhotoRef.current = false;
        setAttachingPhoto(false);
      }
    },
    [entry.filepath, noteRoot],
  );

  // ── Attachments (images inline + tappable file rows) ──────────────────────
  // Audio is rendered by the dedicated player, so it's excluded here. The
  // markdown renderer can't resolve relative/SAF URIs, so we resolve each link
  // to a storage URI in an effect and render from state.
  const [attachments, setAttachments] = useState<ResolvedAttachment[]>([]);
  useEffect(() => {
    let active = true;
    // Best-effort: a resolution failure (SAF permission hiccup) degrades to
    // "no attachment rows" — the note body still renders. Previously a
    // reject here escaped as an unhandled rejection (lint find, 2026-07-18).
    resolveNoteAttachments(body, noteRoot)
      .then((resolved) => {
        if (active) setAttachments(resolved);
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        console.warn("[RecentDetail] attachment resolution failed:", msg);
      });
    return () => {
      active = false;
    };
  }, [body, noteRoot]);

  // ── Related notes (lexical, over the cached index) ─────────────────────────
  // Cache-first and best-effort: a missing/stale index just means an empty
  // Related card, never a block on rendering the note. Recomputed when the
  // body changes (an edit can change tags/title).
  const [related, setRelated] = useState<NoteIndexEntry[]>([]);
  useEffect(() => {
    let active = true;
    if (missing || !body) {
      setRelated([]);
      return;
    }
    loadCachedNoteIndex(profileId)
      .then((index) => {
        if (!active || !index) return;
        setRelated(
          computeRelatedNotes(
            body,
            { filepath: entry.filepath, title: entry.title, mode: entry.mode },
            index,
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [body, missing, entry.filepath, entry.title, entry.mode, profileId]);

  // A Person gets a second, deliberately narrower relation: full-name scans
  // of bounded journal bodies. It never rewrites anything by itself; the card
  // below exposes each ambiguous hit for an explicit one-file wikilink action.
  const [personJournalMatches, setPersonJournalMatches] = useState<PersonJournalMatch[]>([]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    if (missing || !body || entry.mode !== "person") {
      setPersonJournalMatches([]);
      return;
    }
    void loadCachedNoteIndex(profileId)
      .then(async (index) => {
        if (!index) return [];
        return findPersonJournalMatches(
          deriveTitle(body) || entry.title,
          index.notes,
          readNote,
          { signal: controller.signal },
        );
      })
      .then((matches) => {
        if (active) setPersonJournalMatches(matches);
      })
      .catch(() => {
        if (active) setPersonJournalMatches([]);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [body, missing, entry.mode, entry.title, entry.filepath, profileId]);

  const busy = {
    reEnriching,
    transcribing,
    exportingKarakeep: karakeep.exportingKarakeep,
    enhancing,
    attachingPhoto,
  };
  const actionsBusy = isActionsBusy(busy);

  // A queue drain or a foreground refresh can change this very note while it is
  // open. Never under an edit or a running action: both work from this `body`.
  const beginNoteWrite = useOpenNoteUpdates({
    filepath: entry.filepath,
    vaultContext,
    blocked: loading || edit.editMode || actionsBusy,
    onContent: (content) => {
      setBody(content);
      setMissing(false);
    },
  });

  // Save writes the whole day file back from the draft: a drain that finished a
  // raw entry meanwhile would be undone, with no queue row left to redo it.
  useJournalEntryHold(entry.mode === "journal" && edit.editMode);

  // Link a related note INTO this one as a persisted [[wikilink]] under a
  // "## Related" section. The insert is pure + deduped (insertRelatedLink); the
  // screen owns the disk write. A failed write surfaces through the existing
  // Save-failed banner.
  const [relatedLinked, setRelatedLinked] = useState<string | null>(null);
  const linkingRelatedRef = useRef(false);
  const { setEditError } = edit;
  const linkRelated = useCallback(
    async (linkTarget: string, displayTitle = linkTarget) => {
      if (linkingRelatedRef.current) return;
      linkingRelatedRef.current = true;
      const endWrite = beginNoteWrite();
      try {
        const { next, changed } = insertRelatedLink(body, linkTarget);
        if (changed) {
          // `body` is the exact file snapshot this screen rendered. Supplying
          // it as the SAF-capable content baseline prevents a Syncthing or
          // workstation write made since load from being silently clobbered.
          const written = await updateNoteIfUnchanged(entry.filepath, next, null, body);
          if (!written.ok) {
            if (mountedRef.current) {
              setEditError("The note changed before the link could be saved — reload and try again.");
            }
            return;
          }
          if (mountedRef.current) setBody(next);
        }
        if (mountedRef.current) {
          setRelatedLinked(
            changed ? `Linked [[${displayTitle}]] under Related` : "Already linked",
          );
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        if (mountedRef.current) setEditError(msg);
      } finally {
        endWrite();
        linkingRelatedRef.current = false;
      }
    },
    [beginNoteWrite, body, entry.filepath, setEditError],
  );

  // Push (not navigate) so the related note stacks on top and Back returns
  // here — hopping through a chain of related notes stays reversible. Ref
  // guard matches the screen's other async actions: a double-tap must not
  // stack the target twice.
  const openingRelatedRef = useRef(false);
  const openRelated = useCallback(
    async (uri: string) => {
      if (openingRelatedRef.current) return;
      openingRelatedRef.current = true;
      try {
        const target = await resolveNoteEntry(uri);
        if (target) navigation.push("RecentDetail", { entry: target, vaultContext });
      } finally {
        openingRelatedRef.current = false;
      }
    },
    [navigation, vaultContext],
  );

  const aiOn = useAiEnabled();

  const markdownRules = useMemo(
    () => ({
      image: makeImageRule(imageUrisByRel(attachments), [
        styles.inlineImage,
        { backgroundColor: theme.colors.surfaceVariant },
      ]),
    }),
    [attachments, theme.colors.surfaceVariant],
  );

  const { canReEnrich, canTranscribe, canEnhance, showAudioPlayer } = noteCapabilities(
    extractFrontmatterField(body, "kind") ?? "",
    missing,
  );

  if (loading) return <NoteDetailSkeleton theme={theme} />;

  // Strip YAML frontmatter so the renderer doesn't show the `---` raw block,
  // then strip only Audio + non-image File links (rendered by the player /
  // files card). Image embeds STAY so they render inline in the prose via the
  // custom markdown image rule (markdownRules).
  const renderBody = stripPendingMarkersForDisplay(
    stripPairedBinaryLinks(stripFrontmatter(body), { keepImages: true }),
  );
  const fileAttachments = attachments.filter((a) => !a.mime.startsWith("image/"));
  const noteTags = tagsForNote(body);
  // One banner slot: the most actionable issue wins instead of five banners
  // stacking above the note. (The missing-file case takes over the whole screen.)
  const issue = activeIssue({
    editError: edit.editError,
    archiveError,
    karakeepError: karakeep.karakeepError,
    transcribeError,
    reEnrichError,
    enhanceError,
    attachPhotoError,
  });
  const savingFromBar = edit.editMode && !edit.richEditing;
  const bannerIssue = issue && !(savingFromBar && issue.slot === "edit") ? issue : null;
  const saveFromBar = () =>
    void (edit.richEditing ? edit.handleSaveWysiwyg() : edit.handleSaveEdit());
  const banner = bannerIssue
    ? issueHandlers(bannerIssue.slot, {
        retrySave: edit.editMode ? saveFromBar : undefined,
        retryArchive: () => void handleDelete(),
        retryKarakeep: karakeep.handleSendToKarakeep,
        retryTranscribe: () => void handleTranscribe(),
        retryReEnrich: () => lastReEnrichRef.current(),
        retryEnhance: () => void handleEnhance(),
        retryAttachPhoto: () => setAttachOpen(true),
        clear: {
          edit: () => edit.setEditError(null),
          archive: () => setArchiveError(null),
          karakeep: karakeep.dismissKarakeepError,
          transcribe: () => setTranscribeError(null),
          reEnrich: () => setReEnrichError(null),
          enhance: () => setEnhanceError(null),
          attachPhoto: () => setAttachPhotoError(null),
        },
      })
    : null;
  const inlineBusyLabel = busyLabel(busy);
  // Every secondary action dismisses the sheet first, then dispatches — the
  // sheet is a menu, not a surface any of these report progress back into.
  const runReEnrich = (run: () => Promise<void>) => {
    lastReEnrichRef.current = () => void run();
    void run();
  };
  const fromSheet = (action: () => void) => () => {
    setActionsOpen(false);
    action();
  };

  // Rich (WYSIWYG) editing takes the whole screen so TenTap's formatting toolbar
  // can dock above the keyboard.
  if (edit.editMode && edit.richEditing) {
    return (
        <RichNoteEditor
        theme={theme}
        editorRef={edit.wysiwygRef}
          seed={edit.wysiwygSeed}
          rootOverride={noteRoot}
        editError={edit.editError}
        onDismissError={() => edit.setEditError(null)}
        saving={edit.saving}
        tags={edit.editTags}
        onTagsChange={edit.setEditTags}
        knownTags={edit.knownTags}
        onInsertImage={() => void edit.insertWysiwygImage()}
        onCancel={edit.cancelEdit}
        onSave={() => void edit.handleSaveWysiwyg()}
        discardVisible={edit.discardVisible}
        onKeepEditing={edit.keepEditing}
        onDiscard={edit.confirmDiscard}
      />
    );
  }

  return (
    <>
      {!missing && edit.editMode ? (
        <NoteEditActionBar
          theme={theme}
          saving={edit.saving}
          saveDisabled={!edit.isDirty}
          error={edit.editError}
          onCancel={edit.cancelEdit}
          onSave={saveFromBar}
        />
      ) : null}
      <ScrollView contentContainerStyle={styles.content}>
        {missing ? (
          <NoteMissingState
            theme={theme}
            onRemoveFromList={() => void handleRemoveFromHistory()}
          />
        ) : null}

        {!missing && bannerIssue && banner ? (
          <NoteIssueBanner
            message={bannerIssue.message}
            onRetry={banner.onRetry}
            onDismiss={banner.onDismiss}
          />
        ) : null}

        {!missing && inlineBusyLabel ? (
          <View style={styles.inlineLoading}>
            <ActivityIndicator />
            <Text variant="bodySmall" style={styles.dim}>
              {inlineBusyLabel}
            </Text>
          </View>
        ) : null}

        {!missing && !edit.editMode ? (
          <NoteMetaRow
            theme={theme}
            mode={entry.mode}
            tags={noteTags}
            location={extractFrontmatterField(body, "location")}
            pendingEnrich={
              extractFrontmatterField(body, "status") === "pending-enrich"
            }
            fallbackProviderId={extractFrontmatterField(body, FALLBACK_PROVIDER_FIELD)}
            capturedAt={formatDate(entry.createdAt)}
            onTagPress={(tag) => navigation.navigate("Search", { tag })}
            onLocationPress={(loc) =>
              void Linking.openURL(`geo:${loc}?q=${loc}`).catch(() => undefined)
            }
          />
        ) : null}

        {!missing && edit.editMode ? (
          <NoteMarkdownEditCard
            theme={theme}
            draft={edit.draft}
            onDraftChange={edit.setDraft}
            forceSelection={edit.forceSelection}
            onSelectionChange={edit.setSelection}
            onCaretReleased={edit.clearForceSelection}
            preview={edit.preview}
            onTogglePreview={edit.togglePreview}
            showPreviewToggle={!edit.richEditing}
            richFallback={edit.richFallback}
            saving={edit.saving}
            onFormat={edit.applyFmt}
            onInsertImage={() => void edit.insertImage()}
          />
        ) : !missing ? (
          <>
            {showAudioPlayer ? (
              <NoteAudioPlayerCard
                theme={theme}
                isPlaying={audio.isPlaying}
                loading={audio.playerLoading}
                positionMs={audio.positionMs}
                durationMs={audio.durationMs}
                error={audio.playerError}
                disabled={audio.playerLoading || reEnriching || transcribing}
                onTogglePlay={() => void audio.togglePlay()}
              />
            ) : null}

            {fileAttachments.length > 0 ? (
              <NoteAttachmentsCard
                files={fileAttachments}
                onOpen={(uri) => void openAttachment(uri)}
              />
            ) : null}

            {/* The note itself — full-width on the reading surface, no card
                box. This is what the user came for; it starts here. */}
            <View style={styles.bodyWrap}>
              <Markdown style={markdownStyle(theme)} rules={markdownRules}>
                {renderBody}
              </Markdown>
            </View>

            {related.length > 0 ? (
              <RelatedNotesCard
                related={related}
                onOpen={(uri) => void openRelated(uri)}
                onLink={(title) => void linkRelated(title)}
              />
            ) : null}

            <PersonJournalLinksCard
              matches={personJournalMatches}
              onLink={(match) => void linkRelated(match.linkTarget, match.linkTitle)}
            />
          </>
        ) : null}
      </ScrollView>

      {/* Single primary action: edit. Everything else is behind the header
          overflow sheet. */}
      {!missing && !edit.editMode ? (
        <FAB
          icon="pencil"
          label="Edit"
          color={theme.carnet.onFill}
          style={[
            styles.fab,
            {
              backgroundColor: theme.carnet.fill,
              borderRadius: theme.carnet.radius.pill,
            },
          ]}
          onPress={edit.enterEdit}
          disabled={actionsBusy}
          accessibilityLabel="Edit note"
        />
      ) : null}

      <RecentDetailSnackbars
        karakeepDone={karakeep.karakeepDone}
        karakeepUpdated={karakeep.karakeepUpdated}
        karakeepSkipNote={karakeep.karakeepSkipNote}
        onDismissKarakeepDone={karakeep.dismissKarakeepDone}
        karakeepQueued={karakeep.karakeepQueued}
        onDismissKarakeepQueued={karakeep.dismissKarakeepQueued}
        relatedLinked={relatedLinked}
        onDismissRelatedLinked={() => setRelatedLinked(null)}
        photoAttached={photoAttached}
        onDismissPhotoAttached={() => setPhotoAttached(false)}
        enhancedWith={enhancedWith}
        onDismissEnhancedWith={() => setEnhancedWith(null)}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
      />

      <Portal>
        <NoteActionsSheet
          theme={theme}
          visible={actionsOpen}
          onDismiss={() => setActionsOpen(false)}
          canReEnrich={aiOn && canReEnrich}
          canFinishEnrichment={
            aiOn &&
            !missing &&
            (isPendingEnrich(body) || (entry.mode === "journal" && hasPendingEntries(body)))
          }
          onFinishEnrichment={fromSheet(() => runReEnrich(handleFinishEnrichment))}
          canReEnrichGeneral={
            aiOn &&
            !missing &&
            isReEnrichableMode(entry.mode) &&
            // Was a folder test (`!== "Notes"`); Notes/ now holds captured notes too.
            !isSynthesisNote(body)
          }
          onGeneralReEnrich={fromSheet(() => runReEnrich(handleGeneralReEnrich))}
          canTranscribe={canTranscribe}
          canEnhance={aiOn && canEnhance}
          karakeepConfigured={karakeepConfigured}
          actionsBusy={actionsBusy}
          missing={missing}
          onEnhance={fromSheet(() => void handleEnhance())}
          onAttachPhoto={fromSheet(() => setAttachOpen(true))}
          onReEnrich={fromSheet(() => runReEnrich(handleReEnrich))}
          onTranscribe={fromSheet(() => void handleTranscribe())}
          onSendToKarakeep={fromSheet(() => karakeep.handleSendToKarakeep())}
          onFileInfo={fromSheet(() => setFileInfoOpen(true))}
          onDelete={fromSheet(() => setConfirmVisible(true))}
        />

        <PhotoAttachModal
          visible={attachOpen}
          onDismiss={() => setAttachOpen(false)}
          onCaptured={(base64, mime, basename) =>
            void handleAttachPhoto(base64, mime, basename)
          }
        />

        <NoteFileInfoDialog
          theme={theme}
          visible={fileInfoOpen}
          onDismiss={() => setFileInfoOpen(false)}
          filepath={entry.filepath}
          summary={`${formatMode(entry.mode)} · captured ${formatDate(entry.createdAt)}`}
        />

        <ArchiveNoteDialog
          theme={theme}
          visible={confirmVisible}
          onCancel={() => setConfirmVisible(false)}
          onConfirm={() => void handleDelete()}
        />

        <DiscardEditsDialog
          theme={theme}
          visible={edit.discardVisible}
          onKeepEditing={edit.keepEditing}
          onDiscard={edit.confirmDiscard}
        />
      </Portal>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 96 },
  bodyWrap: { paddingTop: 4 },
  headerMore: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET },
  fab: { position: "absolute", right: 16, bottom: 24 },
  dim: { opacity: 0.6 },
  inlineLoading: {
    paddingVertical: 16,
    alignItems: "center",
    gap: 6,
  },
  // Inline image rendered in the note prose via makeImageRule; background
  // tint comes from the theme at the usage site (surfaceVariant).
  inlineImage: {
    width: "100%",
    height: 240,
    borderRadius: 12,
    marginVertical: 8,
  },
});

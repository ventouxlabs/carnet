/**
 * Vault note + tag index for carnet.
 *
 * The primary artifact is a NOTE INDEX (one metadata row per markdown note),
 * built by scanning every note once (listNoteFiles + readNote) and cached to a
 * single AsyncStorage blob. The tag index (tag → carrying notes) is DERIVED
 * from it — one scan, one blob — so the tag browser, capture autocomplete, and
 * the search screen all share the same cache rather than each paying a separate
 * full-vault scan. Recents (AsyncStorage, max 20) is a capture history, not a
 * vault scan, so it cannot back any of these — they need a real file
 * enumeration, which is what this does.
 *
 * The scan is potentially slow on a large vault (one read per note), so it is
 * bounded-concurrency and the result is cached to AsyncStorage. Callers should
 * read the cache for instant render and refresh lazily (on focus / pull), and
 * upsert incrementally after a capture (upsertNoteInIndex) so the common path
 * never rescans, not on every keystroke.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { deriveTitle } from "@carnet/shared";

import { extractChecklistLines, type ChecklistLine } from "./checklist";
import {
  extractFrontmatterField,
  getFrontmatterTags,
  normalizeTag,
  stripFrontmatter,
} from "./frontmatter";
// Read-only readers repair v0.3.0–v0.11.0 notes (embeds above frontmatter) so
// tags/dates/bodies are not misread; write paths keep raw bytes as baseline.
import { repairEmbedsAboveFrontmatter } from "./legacyEmbedRepair";
import { hasPendingEntries, stripPendingMarkersForDisplay } from "./journalPending";
import { listNoteFiles, listNoteFilesInRoot, readNote, type NoteFileRef } from "./writer";
import { resolveContextRoot, type Root } from "./vaultRoot";
import { parentSegment, subdirForUri, type NoteSubdir } from "./noteSubdirs";
import type { CaptureEntry, CaptureMode } from "./storage";
import { getSettings } from "./settings";
import { captureVaultContext } from "./vaultContext";
import { noteIndexKey } from "./vaultStorageKeys";
import { DEFAULT_VAULT_PROFILE_ID, normaliseVaultProfileState } from "./vaultProfiles";
import { hasPossibleSafStaleTail } from "./safTailDetector";

/** One AsyncStorage blob holding per-note metadata for browse + search; the tag
 * index is derived from it (deriveTagIndex). One scan, one blob keeps the
 * shared ~6 MB AsyncStorage ceiling from being split across two vault-sized
 * caches. */
/** Max characters kept per note excerpt — capped to bound blob growth against
 * the shared AsyncStorage ceiling (see NOTE_INDEX_KEY). */
const EXCERPT_MAX = 200;

/** Max concurrent note reads during a scan — keeps SAF/IPC pressure bounded. */
const SCAN_CONCURRENCY = 8;

/**
 * Cache writes are serialized because a full refresh and an incremental
 * upsert can otherwise each read a valid cache, then let the later write
 * silently discard the other operation's work. The vault scan itself stays
 * outside this queue: SAF reads can take seconds and must never delay a
 * completed capture's cache update.
 */
let cacheWriteTail: Promise<void> = Promise.resolve();

async function serializeCacheWrite<T>(operation: () => Promise<T>): Promise<T> {
  const previous = cacheWriteTail;
  let release!: () => void;
  cacheWriteTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

type PendingIndexUpsert = { revision: number; entry: NoteIndexEntry };

/** Per-profile/root revisions let an in-flight full scan retain only writes that
 * landed after it began. Without this journal, merging the whole cache would
 * incorrectly resurrect files an authoritative refresh has just removed. */
type IndexMutationState = {
  revision: number;
  pendingUpserts: PendingIndexUpsert[];
  /** A count, not a Set: two overlapping scans can start at the same revision. */
  activeRefreshStarts: Map<number, number>;
};

const indexMutationStates = new Map<string, IndexMutationState>();

function indexMutationState(profileId: string): IndexMutationState {
  let state = indexMutationStates.get(profileId);
  if (!state) {
    state = { revision: 0, pendingUpserts: [], activeRefreshStarts: new Map() };
    indexMutationStates.set(profileId, state);
  }
  return state;
}

function discardMergedUpserts(state: IndexMutationState): void {
  // A still-running older refresh may need every upsert after its start.
  // Once it finishes, newer refreshes already include earlier writes in their
  // scan snapshot, so those journal records can be released.
  const oldestActiveStart = state.activeRefreshStarts.size
    ? Math.min(...state.activeRefreshStarts.keys())
    : state.revision;
  state.pendingUpserts = state.pendingUpserts.filter(
    (mutation) => mutation.revision > oldestActiveStart,
  );
}

export interface TagIndexEntry {
  /** Normalized tag (see normalizeTag). */
  tag: string;
  /** Number of distinct notes carrying the tag. */
  count: number;
  /** URIs of the notes carrying the tag. */
  files: string[];
}

export interface TagIndex {
  /** Epoch ms the index was built — lets callers show staleness / decide refresh. */
  builtAt: number;
  /** Entries sorted by count desc, then tag asc. */
  tags: TagIndexEntry[];
}

/** One metadata row per markdown note — everything browse + search needs
 * without re-reading the file body. Bodies are NOT stored (only a capped
 * excerpt) to keep the blob small against the shared AsyncStorage ceiling. */
export interface NoteIndexEntry {
  /** Full readable URI (file:// or SAF content:// document URI). */
  uri: string;
  /** The note subdir it lives in (Ideas / Journal / People). */
  subdir: NoteSubdir;
  /** H1 title, else the filename (see synthesizeEntry's title rule). */
  title: string;
  /** `created:`/`date:` frontmatter parsed to epoch ms, else 0. */
  createdOrDate: number;
  /** Distinct normalized tags carried by the note. */
  tags: string[];
  /** Capture mode inferred from the subdir. */
  mode: CaptureMode;
  /** First ~200 chars of the stripped body (EXCERPT_MAX), whitespace-collapsed. */
  excerpt: string;
  /** Frontmatter `status` when present (e.g. "pending-enrich" on a save-first
   * raw note awaiting enrichment) — drives the per-note sync badge. Optional
   * so cached v1 blobs without it stay valid; absent means no badge. */
  status?: string;
  /** Checklist lines (`- [ ]` / `- [x]`) found in the body. Optional so
   * cached v1 blobs without it stay valid — absent means "not yet
   * re-indexed", not "no todos"; treat as [] when reading. */
  todos?: ChecklistLine[];
}

export interface NoteIndex {
  /** Epoch ms the index was built — lets callers show staleness / decide refresh. */
  builtAt: number;
  /** One entry per readable note, in vault enumeration order. */
  notes: NoteIndexEntry[];
}

/** Resolve the profile and root together before any cache/scan work yields. */
async function indexScope(profileId?: string, rootOverride?: Root): Promise<{ key: string; root: Root; profileId: string }> {
  if (profileId && rootOverride) return { key: noteIndexKey(profileId, rootOverride.uri), root: rootOverride, profileId };
  const settings = await getSettings();
  const context = captureVaultContext(settings);
  const id = profileId ?? context.profileId;
  const profiles = normaliseVaultProfileState({
    profiles: settings.vaultProfiles,
    activeProfileId: settings.activeVaultProfileId,
    legacyCaptureFolderPath: settings.captureFolderPath,
  }).profiles;
  const profile = profiles.find((candidate) => candidate.id === id);
  if (!rootOverride && !profile) throw new Error("Vault profile is no longer available");
  const root = rootOverride ?? resolveContextRoot({ profileId: id, rootUri: profile!.rootUri });
  return { key: noteIndexKey(id || DEFAULT_VAULT_PROFILE_ID, root.uri), root, profileId: id };
}

/** Compare actual SAF document identities, including selected child directories.
 * A tree permission prefix alone does not prove membership in the selected root. */
function noteBelongsToRoot(uri: string, rootUri: string): boolean {
  const identity = (value: string): string => {
    if (!value.startsWith("content://")) return value.replace(/\/+$/, "");
    const marker = value.includes("/document/") ? "/document/" : "/tree/";
    const position = value.indexOf(marker);
    if (position < 0) return value;
    const authority = value.slice(0, value.indexOf("/", "content://".length));
    return `${authority}/${decodeURIComponent(value.slice(position + marker.length))}`.replace(/\/+$/, "");
  };
  try {
    const rootId = identity(rootUri);
    // Android volume document ids (e.g. primary:) use the colon itself as
    // the boundary; their children are primary:Notes/file.md, without a slash.
    const prefix = rootUri.startsWith("content://") && rootId.endsWith(":") ? rootId : `${rootId}/`;
    const noteId = identity(uri);
    return noteId.startsWith(prefix) && noteId.length > prefix.length;
  } catch {
    return false;
  }
}

/** Run `fn` over `items` with at most `limit` in flight at once. When `signal`
 * aborts, no NEW items are started (already-issued `fn` calls are allowed to
 * finish — there's no read-cancel primitive for file:// or SAF). */
async function mapWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  let cursor = 0;
  const workerCount = Math.min(limit, items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      if (signal?.aborted) return;
      const index = cursor;
      cursor += 1;
      await fn(items[index]);
    }
  });
  await Promise.all(workers);
}

/** Map a capture mode back to the note subdir it lives in — used when only a
 * URI + markdown are known (incremental upsert) rather than a NoteFileRef. */
function subdirForMode(mode: CaptureMode): NoteSubdir {
  if (mode === "journal") return "Journal";
  if (mode === "person") return "People";
  if (mode === "note") return "Notes";
  return "Ideas";
}

/** First ~EXCERPT_MAX chars of the stripped body, with a leading H1 dropped
 * (it duplicates the title), image/file embed syntax removed (a note that
 * STARTS with a photo otherwise shows raw `![](../Photos/…)` markdown as its
 * card excerpt), and whitespace collapsed to single spaces. */
function makeExcerpt(markdown: string): string {
  const body = stripPendingMarkersForDisplay(stripFrontmatter(markdown))
    .replace(/^\s*#\s+.*(?:\n|$)/, "")
    // Image embeds (`![alt](target)`) vanish; plain links keep their label.
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  return body.replace(/\s+/g, " ").trim().slice(0, EXCERPT_MAX);
}

/** Build a note index row from a note's ref + markdown. */
function buildNoteEntry(uri: string, subdir: NoteSubdir, raw: string): NoteIndexEntry {
  // Repair here so every index path (full scan and incremental upsert) agrees.
  const markdown = repairEmbedsAboveFrontmatter(raw);
  // A Journal day file has no status of its own — it holds many entries — but
  // one captured offline sits in it as a raw entry still awaiting enrichment.
  // Report that as the same `pending-enrich` a raw Idea carries, so the existing
  // per-note badge (Home, Search) lights up without a second signal to keep in
  // step. Enriching the last pending entry rebuilds the row and clears it.
  const status =
    extractFrontmatterField(markdown, "status") ??
    (hasPendingEntries(markdown) ? "pending-enrich" : null);
  const todos = extractChecklistLines(markdown);
  return {
    uri,
    subdir,
    // Derive from the frontmatter-stripped body: deriveTitle falls back to
    // the first line when there's no H1, and on a raw (save-first) note the
    // full file's first line is the literal "---" delimiter.
    title: deriveTitle(stripFrontmatter(markdown)) || basenameTitle(uri),
    createdOrDate: frontmatterDateMs(markdown) ?? 0,
    tags: tagsForNote(markdown),
    mode: inferNoteMode(uri),
    excerpt: makeExcerpt(markdown),
    ...(status ? { status } : {}),
    ...(todos.length ? { todos } : {}),
  };
}

/**
 * Scan the vault and build the note index fresh (no cache read/write). Notes
 * that fail to read (deleted mid-scan, SAF permission revoked) are skipped.
 * Entries preserve vault enumeration order.
 */
export async function buildNoteIndex(rootOverride?: Root): Promise<NoteIndex> {
  // A foreground refresh captures its vault before any asynchronous work.
  // Never re-resolve the active root while that scan is in flight: a profile
  // switch must not cache the new vault's rows under the old profile's key.
  const files = rootOverride ? await listNoteFilesInRoot(rootOverride) : await listNoteFiles();
  const slots: (NoteIndexEntry | null)[] = new Array(files.length).fill(null);
  let skipped = 0;

  await mapWithConcurrency(
    files.map((file, i) => ({ file, i })),
    SCAN_CONCURRENCY,
    async ({ file, i }: { file: NoteFileRef; i: number }) => {
      let markdown: string;
      try {
        markdown = await readNote(file.uri);
      } catch {
        skipped += 1; // unreadable (deleted mid-scan / perm revoked) — skip, don't fail
        return;
      }
      slots[i] = buildNoteEntry(file.uri, file.subdir, markdown);
    },
  );

  if (skipped > 0) {
    console.warn(`[vault] note index skipped ${skipped}/${files.length} unreadable note(s)`);
  }

  return {
    builtAt: Date.now(),
    notes: slots.filter((n): n is NoteIndexEntry => n !== null),
  };
}

// ── Todo aggregation (checklist lines across the note index) ─────────────────

export interface AggregatedTodo extends ChecklistLine {
  uri: string;
  noteTitle: string;
  subdir: NoteSubdir;
  mode: CaptureMode;
  createdOrDate: number;
  /** This line's position within its OWN note's `todos` array — stable
   * across a rebuild as long as extraction order is (it is: extraction walks
   * the body top-to-bottom). UI-local identity only — a target for matching
   * a specific row in the CACHED index (e.g. TodosScreen's flipInIndex, so
   * two notes-with-duplicate-text lines don't both flip when only one was
   * tapped) — NEVER sent to updateChecklistItem, which stays text-anchored. */
  ordinal: number;
}

/** Flatten every note's checklist lines into one list, newest-note-first
 * (ties by note title) — the source TodosScreen renders. */
export function getAllTodos(index: NoteIndex): AggregatedTodo[] {
  const out: AggregatedTodo[] = [];
  for (const note of index.notes) {
    (note.todos ?? []).forEach((line, ordinal) => {
      out.push({
        ...line,
        uri: note.uri,
        noteTitle: note.title,
        subdir: note.subdir,
        mode: note.mode,
        createdOrDate: note.createdOrDate,
        ordinal,
      });
    });
  }
  return out.sort(
    (a, b) => b.createdOrDate - a.createdOrDate || a.noteTitle.localeCompare(b.noteTitle),
  );
}

/** Derive the tag index (tag → carrying notes, count-sorted) from a note index.
 * Tags are already normalized on each note; a tag is counted once per note. */
export function deriveTagIndex(index: NoteIndex): TagIndex {
  const tagToFiles = new Map<string, Set<string>>();
  for (const note of index.notes) {
    for (const tag of note.tags) {
      let set = tagToFiles.get(tag);
      if (!set) {
        set = new Set<string>();
        tagToFiles.set(tag, set);
      }
      set.add(note.uri);
    }
  }
  const tags: TagIndexEntry[] = [...tagToFiles.entries()]
    .map(([tag, set]) => ({ tag, count: set.size, files: [...set] }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  return { builtAt: index.builtAt, tags };
}

// ── Note index cache lifecycle ────────────────────────────────────────────────

/** Read the cached note index, or null when absent / corrupt. */
export async function loadCachedNoteIndex(profileId?: string, rootOverride?: Root): Promise<NoteIndex | null> {
  const { key } = await indexScope(profileId, rootOverride);
  return loadScopedNoteIndex(key);
}

async function loadScopedNoteIndex(key: string): Promise<NoteIndex | null> {
  // Older blobs carry no root identity; they are disposable and cannot safely
  // be attributed to the current folder after a same-profile replacement.
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as NoteIndex;
    if (parsed && typeof parsed.builtAt === "number" && Array.isArray(parsed.notes)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/** Build the note index fresh and persist it to the cache. */
export async function refreshNoteIndex(profileId?: string, rootOverride?: Root): Promise<NoteIndex> {
  const { key, root } = await indexScope(profileId, rootOverride);
  const state = indexMutationState(key);
  const refreshStart = state.revision;
  state.activeRefreshStarts.set(
    refreshStart,
    (state.activeRefreshStarts.get(refreshStart) ?? 0) + 1,
  );
  try {
    const scanned = await buildNoteIndex(root);
    return await serializeCacheWrite(async () => {
      // An upsert that completed while the scan was running is newer than its
      // file enumeration. Preserve it, but do not retain unrelated stale
      // rows from the prior cache (a refresh is still authoritative for
      // deletion and external edits).
      const changes = state.pendingUpserts.filter(
        (mutation) => mutation.revision > refreshStart,
      );
      if (changes.length === 0) {
        await AsyncStorage.setItem(key, JSON.stringify(scanned));
        return scanned;
      }
      const notes = new Map(scanned.notes.map((note) => [note.uri, note]));
      for (const { entry } of changes) notes.set(entry.uri, entry);
      const index = { ...scanned, notes: [...notes.values()] };
      await AsyncStorage.setItem(key, JSON.stringify(index));
      return index;
    });
  } finally {
    const remainingAtStart = (state.activeRefreshStarts.get(refreshStart) ?? 1) - 1;
    if (remainingAtStart === 0) state.activeRefreshStarts.delete(refreshStart);
    else state.activeRefreshStarts.set(refreshStart, remainingAtStart);
    discardMergedUpserts(state);
  }
}

/**
 * Drop the cached note index so the next read rebuilds from the vault. Call
 * (fire-and-forget) after a write that changes note metadata but where an
 * incremental upsert isn't available (offline drain, in-place tag edit). The
 * common capture path should prefer upsertNoteInIndex to avoid a full rescan.
 */
export async function invalidateNoteIndex(profileId?: string, rootOverride?: Root): Promise<void> {
  const { key } = await indexScope(profileId, rootOverride);
  await AsyncStorage.removeItem(key);
}

/**
 * Return the cached note index immediately when present, else build + persist
 * one. Hold the result in memory for the session; refresh lazily via pull.
 */
export async function getNoteIndex(profileId?: string, rootOverride?: Root): Promise<NoteIndex> {
  const scope = await indexScope(profileId, rootOverride);
  const cached = await loadScopedNoteIndex(scope.key);
  if (cached) return cached;
  return refreshNoteIndex(scope.profileId, scope.root);
}

/**
 * Incrementally add/replace a single note's row in the cached index — the
 * common capture path, where the URI + content just written are already known,
 * so no full vault rescan is needed. No-op when there is no cached index yet
 * (the next getNoteIndex builds it fresh, which would include this note anyway).
 * A first scan already running may have read the note before this write, so the
 * row is still journaled for that scan to merge.
 *
 * Returns false when the row was refused because the note can't be shown to live
 * under this root: the cached index does not cover the write.
 */
export async function upsertNoteInIndex(
  uri: string,
  markdown: string,
  profileId?: string,
  rootOverride?: Root,
): Promise<boolean> {
  const { key, root } = await indexScope(profileId, rootOverride);
  // The uri is authoritative; the mode round-trip is only a fallback. Before
  // Notes/ had a mode of its own, subdirForMode alone recorded "Ideas" for a
  // Notes/ synthesis note while a full rebuild read "Notes" straight off the
  // NoteFileRef, so the same note's subdir flipped on the next pull-to-refresh.
  // subdirForUri returns null outside the known note subdirs, which is when the
  // mode collapse is the best guess left.
  const subdir = subdirForUri(uri) ?? subdirForMode(inferNoteMode(uri));
  const entry = buildNoteEntry(uri, subdir, markdown);
  return serializeCacheWrite(async () => {
    const state = indexMutationState(key);
    const cached = await loadScopedNoteIndex(key);
    if (!cached) {
      if (state.activeRefreshStarts.size === 0) return true;
      if (!noteBelongsToRoot(uri, root.uri)) return false;
      state.revision += 1;
      state.pendingUpserts.push({ revision: state.revision, entry });
      return true;
    }
    const idx = cached.notes.findIndex((n) => n.uri === uri);
    // A row from this root-pinned scan is positive ownership evidence even
    // for SAF providers with opaque document ids. New rows need containment.
    if (idx === -1 && !noteBelongsToRoot(uri, root.uri)) return false;
    const notes =
      idx === -1
        ? [...cached.notes, entry]
        : cached.notes.map((n, i) => (i === idx ? entry : n));
    state.revision += 1;
    state.pendingUpserts.push({ revision: state.revision, entry });
    await AsyncStorage.setItem(
      key,
      JSON.stringify({ builtAt: cached.builtAt, notes }),
    );
    return true;
  });
}

// ── Tag index (derived from the note index) ───────────────────────────────────

/**
 * Build the tag index fresh (no cache read/write) by scanning the vault into a
 * note index and deriving tags from it. Notes that fail to read or carry no
 * tags contribute nothing; tags are normalized, counted once per note.
 */
export async function buildTagIndex(): Promise<TagIndex> {
  return deriveTagIndex(await buildNoteIndex());
}

/** Read the cached tag index (derived from the cached note index), or null. */
export async function loadCachedTagIndex(profileId?: string): Promise<TagIndex | null> {
  const cached = await loadCachedNoteIndex(profileId);
  return cached ? deriveTagIndex(cached) : null;
}

/** Rebuild + persist the note index, returning the derived tag index. */
export async function refreshTagIndex(profileId?: string, rootOverride?: Root): Promise<TagIndex> {
  return deriveTagIndex(await refreshNoteIndex(profileId, rootOverride));
}

/**
 * Drop the cached index so the next read rebuilds. Kept as the tag-index name
 * for existing call sites; delegates to invalidateNoteIndex since the tag index
 * is now derived from the single note-index blob.
 */
export async function invalidateTagIndex(profileId?: string): Promise<void> {
  await invalidateNoteIndex(profileId);
}

/**
 * Return the tag index derived from the cached note index (built on a cold
 * miss). For stale-while-revalidate, render this and fire refreshTagIndex() in
 * the background.
 */
export async function getTagIndex(profileId?: string, rootOverride?: Root): Promise<TagIndex> {
  return deriveTagIndex(await getNoteIndex(profileId, rootOverride));
}

/** Just the distinct normalized tags carried by a note's markdown. */
export function tagsForNote(markdown: string): string[] {
  const seen = new Set<string>();
  for (const raw of getFrontmatterTags(markdown)) {
    const tag = normalizeTag(raw);
    if (tag) seen.add(tag);
  }
  return [...seen];
}

/**
 * Autocomplete suggestions for a partial tag query against an index: exact
 * prefix matches first (alpha), then substring matches, capped at `limit`. An
 * empty query returns the most-used tags (index is already count-sorted).
 */
export function suggestTags(index: TagIndex, query: string, limit = 8): string[] {
  const all = index.tags.map((entry) => entry.tag);
  const q = normalizeTag(query);
  if (!q) return all.slice(0, limit);
  const prefix = all.filter((tag) => tag.startsWith(q));
  const substring = all.filter((tag) => !tag.startsWith(q) && tag.includes(q));
  return [...prefix, ...substring].slice(0, limit);
}

// ── Tag browser: notes for a tag ──────────────────────────────────────────────

/** Decoded basename of a note URI with the `.md` extension stripped. */
function basenameTitle(uri: string): string {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    /* keep raw */
  }
  const last = decoded.split("/").pop() ?? decoded;
  return last.replace(/\.md$/i, "");
}

/** Infer the capture mode from the note's IMMEDIATE parent subdir. We match the
 * parent segment (not a substring anywhere in the path) so a vault rooted under
 * a folder literally named "Journal"/"People" doesn't misclassify its Ideas.
 *
 * Notes/ holds BOTH captured notes and saved Ask answers; both report "note".
 * Where the two must be told apart (Re-enrich), use isSynthesisNote(markdown)
 * — the folder no longer carries that distinction. */
export function inferNoteMode(uri: string): CaptureMode {
  const parent = parentSegment(uri);
  if (parent === "Journal") return "journal";
  if (parent === "People") return "person";
  if (parent === "Notes") return "note";
  return "idea";
}

// subdirForUri is the uri-authoritative counterpart to inferNoteMode above
// (mode collapses every unrecognized parent to "idea"); re-exported here so
// existing callers that import it from "./vault" keep working unchanged.
export { subdirForUri };

/** Parse a `created:`/`date:` frontmatter value to epoch ms, or null. */
function frontmatterDateMs(markdown: string): number | null {
  const raw =
    extractFrontmatterField(markdown, "created") ?? extractFrontmatterField(markdown, "date");
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Build a minimal CaptureEntry for a vault-scanned note that may not be in the
 * 20-item Recents history. Mode comes from the subdir, title from the H1 (else
 * the filename), createdAt from the frontmatter date (else 0). The id is
 * filepath-derived and deliberately NOT a recents id — RecentDetail's history
 * mutations (remove/updateTitle) no-op on unknown ids, so opening or deleting a
 * browsed note never corrupts the recents list.
 */
export function synthesizeEntry(uri: string, markdown: string): CaptureEntry {
  return {
    id: `vault:${uri}`,
    mode: inferNoteMode(uri),
    title: deriveTitle(markdown) || basenameTitle(uri),
    filepath: uri,
    createdAt: frontmatterDateMs(markdown) ?? 0,
  };
}

/**
 * Resolve the notes carrying `tag` into CaptureEntry rows (newest first), ready
 * to hand to RecentDetail. Reads each note (bounded concurrency); unreadable
 * notes are skipped.
 */
export async function notesForTag(index: TagIndex, tag: string): Promise<CaptureEntry[]> {
  const entry = index.tags.find((t) => t.tag === normalizeTag(tag));
  if (!entry) return [];
  const out: CaptureEntry[] = [];
  await mapWithConcurrency(entry.files, SCAN_CONCURRENCY, async (uri) => {
    let markdown: string;
    try {
      markdown = repairEmbedsAboveFrontmatter(await readNote(uri));
    } catch {
      return;
    }
    out.push(synthesizeEntry(uri, markdown));
  });
  out.sort((a, b) => b.createdAt - a.createdAt || a.title.localeCompare(b.title));
  return out;
}

// ── Search over the note index ────────────────────────────────────────────────

/** Optional facet filters for a search — narrow to a capture mode or subdir. */
export interface NoteSearchFilters {
  mode?: CaptureMode;
  subdir?: NoteSubdir;
}

/**
 * Rank a note against a lowercased query. Lower is better; null = no match.
 * Field precedence title → tags → excerpt, prefix ahead of substring within a
 * field, matching the tag-suggestion precedent (suggestTags).
 */
function noteMatchTier(entry: NoteIndexEntry, q: string): number | null {
  const title = entry.title.toLowerCase();
  if (title.startsWith(q)) return 0;
  if (title.includes(q)) return 1;
  if (entry.tags.some((tag) => tag.startsWith(q))) return 2;
  if (entry.tags.some((tag) => tag.includes(q))) return 3;
  if (entry.excerpt.toLowerCase().includes(q)) return 4;
  return null;
}

/**
 * Search the note index. Results are ranked prefix-then-substring over title,
 * then tags, then excerpt, newest-first on ties (then title asc). An empty
 * query returns every note passing the filters, newest-first — i.e. a browse
 * view. Filters (mode / subdir) are applied before ranking.
 */
export function searchNotes(
  index: NoteIndex,
  query: string,
  filters: NoteSearchFilters = {},
): NoteIndexEntry[] {
  const pool = index.notes.filter(
    (n) =>
      (filters.mode === undefined || n.mode === filters.mode) &&
      (filters.subdir === undefined || n.subdir === filters.subdir),
  );
  const byRecency = (a: NoteIndexEntry, b: NoteIndexEntry): number =>
    b.createdOrDate - a.createdOrDate || a.title.localeCompare(b.title);

  const q = query.trim().toLowerCase();
  if (!q) return [...pool].sort(byRecency);

  const scored: Array<{ entry: NoteIndexEntry; tier: number }> = [];
  for (const entry of pool) {
    const tier = noteMatchTier(entry, q);
    if (tier !== null) scored.push({ entry, tier });
  }
  scored.sort((a, b) => a.tier - b.tier || byRecency(a.entry, b.entry));
  return scored.map((s) => s.entry);
}

/**
 * Read a single note and adapt it into a CaptureEntry for RecentDetail —
 * mirrors the per-note resolution notesForTag does, for a search result tap.
 * Returns null when the note became unreadable since it was indexed.
 */
export async function resolveNoteEntry(uri: string): Promise<CaptureEntry | null> {
  let markdown: string;
  try {
    markdown = repairEmbedsAboveFrontmatter(await readNote(uri));
  } catch {
    return null;
  }
  return synthesizeEntry(uri, markdown);
}

// ── On-demand full-text body search (Phase 2) ─────────────────────────────────

/** ~40 chars of context on each side of the match, in the snippet shown to
 * the user — bounded regardless of the note's line structure (char-based,
 * not line-based). */
const SNIPPET_WINDOW = 40;

/** One body-search hit: the note URI and a short window of body text around
 * the first match, for display without opening the note. */
export interface BodyMatch {
  uri: string;
  snippet: string;
}

/** Nudge a slice boundary off a UTF-16 low-surrogate code unit so we never
 * split a surrogate pair (e.g. an emoji) mid-character. `direction` is which
 * way to nudge: -1 for a start boundary (move earlier), +1 for an end
 * boundary (move later). */
function clampToCodeUnitBoundary(s: string, i: number, direction: -1 | 1): number {
  if (i > 0 && i < s.length) {
    const code = s.charCodeAt(i);
    if (code >= 0xdc00 && code <= 0xdfff) return i + direction;
  }
  return i;
}

/** Extract a snippet around the first case-insensitive match of `query` in
 * `strippedBody`, or null when there's no match. */
function extractSnippet(strippedBody: string, query: string): string | null {
  const idx = strippedBody.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return null;
  const start = clampToCodeUnitBoundary(
    strippedBody,
    Math.max(0, idx - SNIPPET_WINDOW),
    -1,
  );
  const end = clampToCodeUnitBoundary(
    strippedBody,
    Math.min(strippedBody.length, idx + query.length + SNIPPET_WINDOW),
    1,
  );
  const prefix = start > 0 ? "…" : "";
  const suffix = end < strippedBody.length ? "…" : "";
  return prefix + strippedBody.slice(start, end).replace(/\s+/g, " ").trim() + suffix;
}

/**
 * Read the frontmatter-stripped bodies of `uris`, keyed by uri.
 *
 * Lives here rather than in the calling screen so the vault scan's concurrency
 * bound (SCAN_CONCURRENCY) stays owned by the module that owns the scan —
 * exporting mapWithConcurrency to let a screen pick its own limit is how one
 * screen ends up reading the vault 50-wide.
 *
 * Frontmatter is stripped because every consumer wants the prose:
 * buildRetrospectivePrompt renders the body verbatim into a tightly budgeted
 * prompt (PER_NOTE_CHARS), and YAML the model has no use for would eat that
 * budget. Same "body" convention as searchNoteBodies and buildNoteIndex.
 *
 * Unreadable notes (deleted mid-scan, permission revoked) are simply absent
 * from the returned map rather than rejecting the whole read — matching
 * buildNoteIndex and searchNoteBodies, and matching packBodies, which already
 * treats a missing uri as "not selected". Aborting starts no NEW reads;
 * already-issued ones finish (there is no read-cancel primitive for
 * file:// or SAF).
 */
export async function readNoteBodies(
  uris: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const bodies = new Map<string, string>();
  await mapWithConcurrency(
    uris,
    SCAN_CONCURRENCY,
    async (uri) => {
      try {
        bodies.set(uri, stripFrontmatter(repairEmbedsAboveFrontmatter(await readNote(uri))));
      } catch {
        // unreadable — skip it, exactly as buildNoteIndex does
      }
    },
    signal,
  );
  return bodies;
}

// ── Historical SAF truncate review ───────────────────────────────────────────

/** A note the read-only historical-tail heuristic suggests opening manually. */
export interface PossibleSafTailCandidate {
  uri: string;
  name: string;
  subdir: NoteSubdir;
}

export interface PossibleSafTailScan {
  candidates: PossibleSafTailCandidate[];
  /** Includes unreadable notes: each enumerated ref gets one bounded attempt. */
  scanned: number;
  unreadable: number;
}

/**
 * Explicit, uncached review scan for notes that may retain a tail written by
 * the pre-fix SAF backend. It only reads note bytes and returns file metadata;
 * it never writes, caches, or exposes note text. Read failures are skipped so
 * one revoked/deleted document cannot prevent review of the remaining vault.
 */
export async function scanPossibleSafStaleTails(
  rootOverride?: Root,
): Promise<PossibleSafTailScan> {
  const files = rootOverride ? await listNoteFilesInRoot(rootOverride) : await listNoteFiles();
  // Preserve vault enumeration order even when SAF read completion is not
  // ordered, so the review list does not jump around between runs.
  const candidateSlots: (PossibleSafTailCandidate | null)[] = new Array(files.length).fill(null);
  let scanned = 0;
  let unreadable = 0;

  await mapWithConcurrency(files.map((file, i) => ({ file, i })), SCAN_CONCURRENCY, async ({ file, i }) => {
    try {
      if (hasPossibleSafStaleTail(await readNote(file.uri))) {
        candidateSlots[i] = { uri: file.uri, name: file.name, subdir: file.subdir };
      }
    } catch {
      unreadable += 1;
    } finally {
      scanned += 1;
    }
  });

  return {
    candidates: candidateSlots.filter((candidate): candidate is PossibleSafTailCandidate => candidate !== null),
    scanned,
    unreadable,
  };
}

/**
 * Stream on-demand body matches for `query` across every vault note — the
 * Phase 2 "Search note contents" escape hatch for a match Phase 1's indexed
 * title/tags/excerpt search misses (a hit deeper in the body than the
 * ~200-char excerpt window). Case-insensitive substring match against the
 * frontmatter-stripped body. `onMatch` fires immediately per hit (streaming,
 * not collected into an array) and `onProgress` fires after every note is
 * processed (match or not) so a caller can render a live "N of M" indicator.
 * Checks `signal.aborted` before starting each note's read — already-issued
 * reads are allowed to finish, but no new ones start after cancellation.
 * Unreadable notes (deleted mid-scan, permission revoked) are skipped,
 * matching `buildNoteIndex`'s behavior. Callers must guard against an empty
 * query — it trivially matches every note's body.
 */
export async function searchNoteBodies(
  query: string,
  onMatch: (match: BodyMatch) => void,
  onProgress: (progress: { scanned: number; total: number }) => void,
  signal: AbortSignal,
  rootOverride?: Root,
): Promise<{ scanned: number; total: number }> {
  // The screen captures this root at the explicit button press. Re-resolving
  // the active root here would let a profile switch make one scan return a
  // mixture of the old screen's state and the new vault's files.
  const files = rootOverride ? await listNoteFilesInRoot(rootOverride) : await listNoteFiles();
  const total = files.length;
  let scanned = 0;

  await mapWithConcurrency(
    files,
    SCAN_CONCURRENCY,
    async (file) => {
      let markdown: string | null = null;
      try {
        markdown = repairEmbedsAboveFrontmatter(await readNote(file.uri));
      } catch {
        // unreadable — still counts as scanned, no match
      }
      scanned += 1;
      if (markdown !== null) {
        const snippet = extractSnippet(stripFrontmatter(markdown), query);
        if (snippet !== null) onMatch({ uri: file.uri, snippet });
      }
      onProgress({ scanned, total });
    },
    signal,
  );

  return { scanned, total };
}

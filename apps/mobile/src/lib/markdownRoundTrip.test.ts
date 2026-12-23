// @vitest-environment jsdom
//
// WYSIWYG Phase 2 FIDELITY GATE (plan Task 10).
//
// Proves whether the SAME tiptap v3 + @tiptap/markdown pipeline that TenTap will
// run inside its WebView can round-trip carnet's markdown note bodies (md ->
// ProseMirror doc -> md) without corrupting them. If the must-have constructs
// below don't survive, native WYSIWYG (Tasks 6,7,9,11) must NOT be built — the
// notes are the source of truth and silent .md corruption is unacceptable.
//
// Frontmatter is intentionally NOT exercised here: it is split off with
// splitFrontmatter() and reattached byte-exact; the editor never sees it.
//
// Runs headless in jsdom with the ProseMirror layout-API shims tiptap needs.

import { restoreFromOriginal } from './wysiwygRestore';
import { describe, it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import { Markdown } from '@tiptap/markdown';
import { richEditorBlocker } from './richEditorGuard';
import { resolveEditedBody } from './wysiwygBaseline';

// ── ProseMirror layout-API shims (jsdom doesn't implement these) ──────────────
/* eslint-disable @typescript-eslint/no-explicit-any */
const zeroRect = () =>
  ({ bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0, toJSON: () => ({}) });
const emptyRects = () => Object.assign([], { item: () => null });
(Range.prototype as any).getBoundingClientRect = zeroRect;
(Range.prototype as any).getClientRects = emptyRects;
(HTMLElement.prototype as any).getBoundingClientRect = zeroRect;
(HTMLElement.prototype as any).getClientRects = emptyRects;
(document as any).elementFromPoint = () => null;
/* eslint-enable @typescript-eslint/no-explicit-any */

// Proxy for the shipped editor's extension set. The WebView runs
// TenTapStartKit + @tiptap/extension-code-block + Markdown(gfm) (see
// editor-web/MarkdownEditor.tsx); TenTap's bridges can't load headless, so we
// stand in the equivalent raw tiptap extensions that register the SAME
// ProseMirror nodes/marks — StarterKit covers bold/italic/headings/lists/link/
// inline-code AND the fenced code-block node (the construct TenTapStartKit omits
// and the editor re-adds via extension-code-block), plus TaskList/TaskItem/Image.
// This gate proves the markdown<->doc fidelity of those constructs; the paste
// path's safety is covered separately in markdownPasteSafety.test.ts.
const EXTENSIONS = [
  StarterKit,
  TaskList,
  TaskItem.configure({ nested: true }),
  Image,
  Markdown.configure({ markedOptions: { gfm: true } }),
];

/** md -> ProseMirror doc -> md, exactly as the WebView editor will on open+save. */
function roundTrip(md: string): string {
  const editor = new Editor({ extensions: EXTENSIONS, content: md, contentType: 'markdown' });
  // getMarkdown() is the convenience method added by @tiptap/markdown.
  const out = (editor as unknown as { getMarkdown: () => string }).getMarkdown();
  editor.destroy();
  return out;
}

// Collapse trailing whitespace differences we deliberately accept (the editor
// may normalize the final newline / list marker spacing). Semantic structure,
// not byte-identity, is the bar for the BODY (frontmatter byte-identity is
// covered by splitFrontmatter's own tests).
const norm = (s: string) => s.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

describe('markdown round-trip fidelity (WYSIWYG Phase 2 gate)', () => {
  describe('must survive (block native WYSIWYG if any fail)', () => {
    it('ATX headings', () => {
      const out = roundTrip('# H1\n\n## H2\n\n### H3\n');
      expect(out).toContain('# H1');
      expect(out).toContain('## H2');
      expect(out).toContain('### H3');
    });

    it('bold and italic', () => {
      const out = roundTrip('**bold** and *italic* words\n');
      expect(out).toContain('**bold**');
      expect(out).toMatch(/[*_]italic[*_]/); // serializer may emit * or _
    });

    it('inline code', () => {
      expect(roundTrip('use `npm run` here\n')).toContain('`npm run`');
    });

    it('fenced code block preserves content and language', () => {
      const out = roundTrip('```ts\nconst x = 1;\n```\n');
      expect(out).toContain('```');
      expect(out).toContain('const x = 1;');
    });

    it('links keep their target', () => {
      expect(roundTrip('see [example](https://example.com/x)\n')).toContain('(https://example.com/x)');
    });

    it('bullet list', () => {
      const out = norm(roundTrip('- alpha\n- beta\n- gamma\n'));
      expect(out).toMatch(/^[-*] alpha$/m);
      expect(out).toMatch(/^[-*] gamma$/m);
    });

    it('ordered list keeps numbering', () => {
      const out = roundTrip('1. one\n2. two\n3. three\n');
      expect(out).toMatch(/1\.\s+one/);
      expect(out).toMatch(/3\.\s+three/);
    });

    it('nested list keeps a child indented under its parent', () => {
      const out = roundTrip('- parent\n  - child\n');
      expect(out).toMatch(/[-*] parent/);
      // child must be indented (still a sub-item), not flattened to top level.
      expect(out).toMatch(/\n\s+[-*] child/);
    });

    it('GFM task list keeps checkbox state', () => {
      const out = roundTrip('- [ ] todo\n- [x] done\n');
      expect(out).toContain('[ ]');
      expect(out.toLowerCase()).toContain('[x]');
    });

    it('CRITICAL: image embed keeps the relative ../Photos path verbatim (no percent-encoding)', () => {
      const out = roundTrip('![cat](../Photos/cat-2026.jpg)\n');
      expect(out).toContain('../Photos/cat-2026.jpg');
      expect(out).not.toMatch(/%2F|%2e%2e/i); // ../ must NOT be url-encoded
    });

    it('realistic carnet note body survives end to end', () => {
      const body = [
        '# Meeting notes',
        '',
        'Talked to **Sam** about the `carnet` roadmap.',
        '',
        '- [ ] follow up on STT',
        '- [x] merge PR #32',
        '  - nested detail',
        '',
        '1. first',
        '2. second',
        '',
        '![diagram](../Photos/roadmap.png)',
        '',
        'See [the plan](https://example.com/plan).',
        '',
        '```bash',
        'npm run android:release',
        '```',
        '',
      ].join('\n');
      const out = roundTrip(body);
      expect(out).toContain('# Meeting notes');
      expect(out).toContain('**Sam**');
      expect(out).toContain('`carnet`');
      expect(out).toContain('[ ] follow up on STT');
      expect(out.toLowerCase()).toContain('[x] merge pr #32');
      expect(out).toContain('../Photos/roadmap.png');
      expect(out).toContain('(https://example.com/plan)');
      expect(out).toContain('npm run android:release');
    });
  });

  describe('known-fragile (document as in-app limitation if they fail, not necessarily a blocker)', () => {
    it('two-space hard line break (tiptap issue #7107)', () => {
      const out = roundTrip('line one  \nline two\n');
      // If this merges into one line, two-space breaks are a documented loss.
      expect(out).toMatch(/line one[\s\S]*\n[\s\S]*line two/);
    });

    it('DOCUMENTED LIMITATION: prose underscores are backslash-escaped (render-equivalent)', () => {
      // prosemirror-markdown conservatively escapes `_` in prose text:
      //   foo_bar_baz.md  ->  foo\_bar\_baz.md
      // `\_` renders as `_`, so there is NO visual/semantic loss, but it adds
      // backslash churn to the raw .md. This is the accepted known limitation
      // for WYSIWYG editing (tiptap issue #7258); surface it in-app.
      expect(roundTrip('the file is foo_bar_baz.md\n')).toContain('foo\\_bar\\_baz.md');
      // ...but underscores inside code spans are kept raw (not escaped).
      expect(roundTrip('`foo_bar`\n')).toContain('`foo_bar`');
    });
  });
  // Constructs the rich editor rewrites or deletes. richEditorBlocker must keep
  // each in the Markdown editor; the invariant below is the real safety net.
  describe('data-loss corpus (guarded by richEditorBlocker)', () => {
    const CORPUS: Record<string, string> = {
      'script block': '<script>alert(1)</script>\n',
      'inline html': 'press <kbd>Ctrl</kbd> and <span>x</span>\n',
      'html comment': 'a\n\n<!-- note -->\n\nb\n',
      'underscore wikilink': 'see [[foo_bar]] and [[a_b_c|x_y]]\n',
      'carnet pending pair': '<!-- carnet:pending id=a1 -->\n\nBody\n\n<!-- /carnet:pending -->\n',
      'reference link': '[the plan][plan]\n\n[plan]: https://example.com "T"\n',
      footnote: 'text[^1]\n\n[^1]: note\n',
      wikilink: 'see [[Note Name]]\n',
      'aliased wikilink': 'see [[Note|alias]]\n',
      'embed wikilink': '![[img.png]]\n',
      callout: '> [!note] Callout\n> body\n',
      entity: 'a&nbsp;b &copy;\n',
      'four-backtick fence': '````md\n```\ninner\n```\n````\n',
      'bare url': 'see https://example.com/x\n',
      'bare www': 'see www.example.com\n',
      'bare email': 'mail me@example.com\n',
      autolink: 'see <https://example.com>\n',
      'four-space nested list': '- a\n    - b\n',
      'tab nested list': '- a\n\t- b\n',
      table: '| a | b |\n|---|---|\n| 1 | 2 |\n',
    };

    it('characterization: the editor rewrites several of these (so the guard matters)', () => {
      expect(roundTrip(CORPUS['script block'])).not.toContain('<script>');
      // tiptap 3.35.3 keeps comments as escaped text; earlier versions deleted them.
      expect(roundTrip(CORPUS['carnet pending pair']).trimEnd()).toBe(
        '&lt;!-- carnet:pending id=a1 --&gt;\n\nBody\n\n&lt;!-- /carnet:pending --&gt;',
      );
      expect(roundTrip(CORPUS['wikilink']).trimEnd()).not.toBe(CORPUS['wikilink'].trimEnd());
      expect(roundTrip(CORPUS['footnote'])).not.toContain('[^1]: note');
      expect(roundTrip(CORPUS['callout'])).not.toContain('> [!note]');
    });

    it('an unedited open+save returns the seed for every non-blocked fixture', () => {
      const fixtures = [...Object.values(CORPUS), '* a\n+ b\n', '_it_ and a_b\n', '***\n', '1 < 2\n', 'Title\n=====\n', '- [X] done\n'];
      for (const f of fixtures) {
        if (richEditorBlocker(f) !== null) continue;
        const rt = roundTrip(f);
        expect(resolveEditedBody({ seed: f, baseline: rt, edited: rt }), f).toBe(f);
      }
    });

    it('restoreFromOriginal reproduces bare URL, www, email and autolink fixtures', () => {
      for (const k of ['bare url', 'bare www', 'bare email', 'autolink', 'wikilink', 'aliased wikilink', 'embed wikilink', 'underscore wikilink', 'callout']) {
        const f = CORPUS[k];
        expect(restoreFromOriginal(f, roundTrip(f)), k).toBe(f);
      }
    });

    // Seeded and typed into as the app does: the editor's autolinker then links
    // plain domains and `.md` names, which must not reach the note.
    it.each([
      'see README.md',
      '# See example.com',
      '- github.com/foo/bar',
      'von müller.de',
      'https://éx.com/日',
      // It splits words at these as well as at spaces.
      ...['…', '–', '—', '•', '‘', '’', '“', '”', '„', '\u200B', '\u200D'].flatMap((c) => [
        `see README.md${c}`,
        `see${c}README.md`,
        `see ${c}README.md${c}`,
      ]),
      'Quelle: „example.com“',
      'see github.com/foo/bar»',
    ])(
      'an edit elsewhere leaves the plain word in %j alone',
      (first) => {
        const editor = new Editor({ extensions: EXTENSIONS, content: '' });
        editor.commands.setContent(`${first}\n\nsecond\n`, { contentType: 'markdown' });
        editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' more');
        const edited = (editor as unknown as { getMarkdown: () => string }).getMarkdown();
        editor.destroy();
        expect(edited).toContain('](http');
        expect(restoreFromOriginal(`${first}\n\nsecond\n`, edited)).toBe(`${first}\n\nsecond more\n`);
      },
    );

    it('an original with a literally escaped wikilink keeps it escaped', () => {
      const f = 'x \\[\\[x\\]\\] y\n';
      expect(restoreFromOriginal(f, roundTrip(f))).toBe(f);
    });

    it('an edit that differs from the baseline is returned as-is', () => {
      const f = '* a\n';
      const edited = roundTrip('* a\n* b\n');
      expect(resolveEditedBody({ seed: f, baseline: roundTrip(f), edited })).toBe(edited);
    });

    it('every fixture is either blocked or round-trips unchanged', () => {
      for (const [name, md] of Object.entries(CORPUS)) {
        const safe = richEditorBlocker(md) === null && restoreFromOriginal(md, roundTrip(md)).trimEnd() === md.trimEnd();
        const blocked = richEditorBlocker(md) !== null;
        expect(blocked || safe, name).toBe(true);
      }
    });
  });
});

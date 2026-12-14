// Copyright (C) 2025 Ventoux Advisory, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { restoreFromOriginal as r } from './wysiwygRestore';

describe('restoreFromOriginal', () => {
  it('restores a bare URL', () => {
    const u = 'https://example.com/a?b=1';
    expect(r(`go to ${u} now\n`, `go to [${u}](${u}) now\n`)).toBe(`go to ${u} now\n`);
  });
  it('restores www and email', () => {
    expect(r('see www.example.com\n', 'see [www.example.com](http://www.example.com)\n')).toBe('see www.example.com\n');
    expect(r('me@example.com\n', '[me@example.com](mailto:me@example.com)\n')).toBe('me@example.com\n');
  });
  it('restores an autolink', () => {
    expect(r('<https://example.com>\n', '[https://example.com](https://example.com)\n')).toBe('<https://example.com>\n');
  });
  it('leaves a newly typed URL as a link', () => {
    const e = '[https://new.io](https://new.io)\n';
    expect(r('nothing here\n', e)).toBe(e);
  });
  it('keeps a [U](U) present in the original', () => {
    const e = '[https://a.io](https://a.io)\n';
    expect(r(e, e)).toBe(e);
  });
  it('leaves a URL that is both bare and explicit alone', () => {
    const e = '[https://a.io](https://a.io) and [https://a.io](https://a.io)\n';
    expect(r('https://a.io and [https://a.io](https://a.io)\n', e)).toBe(e);
  });
  it('leaves differing text/href links alone', () => {
    const e = '[site](https://a.io)\n';
    expect(r('https://a.io\n', e)).toBe(e);
  });
  it('does not touch code spans or fences', () => {
    const l = '[https://a.io](https://a.io)';
    expect(r('https://a.io\n', `\`${l}\`\n`)).toBe(`\`${l}\`\n`);
    expect(r('https://a.io\n', `\`\`\`\n${l}\n\`\`\`\n`)).toBe(`\`\`\`\n${l}\n\`\`\`\n`);
  });
  it('restores wikilinks, aliases, embeds and underscores present in the original', () => {
    const o = 'see [[Note Name]] [[Note|alias]] ![[img.png]] [[foo_bar]]\n';
    const e = 'see \\[\\[Note Name\\]\\] \\[\\[Note|alias\\]\\] !\\[\\[img.png\\]\\] \\[\\[foo\\_bar\\]\\]\n';
    expect(r(o, e)).toBe(o);
  });
  it('leaves a wikilink the original lacks escaped', () => {
    const e = 'new \\[\\[Fresh\\]\\]\n';
    expect(r('other\n', e)).toBe(e);
  });
  it('restores a callout marker only when the original has it', () => {
    expect(r('> [!note] T\n> b\n', '> \\[!note\\] T\n> b\n')).toBe('> [!note] T\n> b\n');
    expect(r('x\n', '> \\[!note\\] T\n')).toBe('> \\[!note\\] T\n');
  });
  it('does not touch wikilinks in code spans and survives unclosed openers', () => {
    const e = '`\\[\\[a\\]\\]` and \\[\\[b\n';
    expect(r('[[a]] [[b\n', e)).toBe(e);
    expect(typeof r('x', '\\[\\['.repeat(50000))).toBe('string');
  });
  it('reproduces the trailing newline run', () => {
    expect(r('a\n\n\n', 'a')).toBe('a\n\n\n');
    expect(r('a\n', 'a\n\n')).toBe('a\n');
    expect(r('a', 'a\n')).toBe('a');
  });
  it('keeps an empty body empty', () => {
    expect(r('a\n', '')).toBe('');
  });
});

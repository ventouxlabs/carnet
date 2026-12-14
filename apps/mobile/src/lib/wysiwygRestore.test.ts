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
  it('reproduces the trailing newline run', () => {
    expect(r('a\n\n\n', 'a')).toBe('a\n\n\n');
    expect(r('a\n', 'a\n\n')).toBe('a\n');
    expect(r('a', 'a\n')).toBe('a');
  });
  it('keeps an empty body empty', () => {
    expect(r('a\n', '')).toBe('');
  });
});

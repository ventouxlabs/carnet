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

  describe('restores a form only where the original wrote that form', () => {
    const A = '[https://a.io](https://a.io)';
    const X = '\\[\\[x\\]\\]';
    const unchanged = (original: string, edited: string) => expect(r(original, edited)).toBe(edited);

    it.each([
      ['a longer URL', 'https://a.io/page\n'],
      ['the destination of a link', '[site](https://a.io)\n'],
      ['the label of a link', '[at https://a.io now](https://b.io)\n'],
      ['an image', '![https://a.io](https://a.io)\n'],
      ['a code span', 'run `curl https://a.io now`\n'],
      ['a double-backtick code span', '`` a`https://a.io ``\n'],
      ['a fence', '```\nhttps://a.io\n```\n'],
      ['an indented code block', 'x\n\n    https://a.io\n'],
      ['a word', 'foohttps://a.io\n'],
    ])('a URL found only in %s', (_n, original) => {
      unchanged(original, `new ${A} here\n`);
    });
    it('an email found only inside a longer one, or in a URL', () => {
      const e = '[me@x.com](mailto:me@x.com)\n';
      unchanged('some@x.com.au joe.me@x.com\n', e);
      unchanged('ftp://me@x.com/f\n', e);
    });
    it('a typed link to a plain word', () => {
      unchanged('about foo\n', '[foo](foo)\n');
      unchanged('about foo\n', '[foo](http://foo) [foo](mailto:foo)\n');
      unchanged('see www.a.io\n', '[www.a.io](www.a.io)\n');
    });
    it('a wikilink found only in code or only escaped', () => {
      unchanged('`[[x]]`\n', `new ${X}\n`);
      unchanged('- a\n\n  ```\n  [[x]]\n  ```\n', `new ${X}\n`);
      unchanged('\\[[x]]\n', `${X}\n`);
    });
    it('a callout marker found only in code or mid-line', () => {
      unchanged('```\n> [!note] T\n```\n', '> \\[!note\\] T\n');
      unchanged('5 > [!note] T\n', '> \\[!note\\] T\n');
    });
    it('leaves a form alone when the original has it more than one way', () => {
      unchanged('https://a.io and <https://a.io>\n', `${A} and ${A}\n`);
      unchanged('[[x]] and \\[\\[x\\]\\]\n', `${X} and ${X}\n`);
      unchanged('> [!note] a\n\n> \\[!note\\] b\n', '> \\[!note\\] a\n\n> \\[!note\\] b\n');
    });
    it('still restores a bare URL whose explicit link is only in code', () => {
      expect(r(`https://a.io and \`${A}\`\n`, `${A} and \`${A}\`\n`)).toBe(`https://a.io and \`${A}\`\n`);
    });
  });

  describe('does not restore where the bare form would mean something else', () => {
    const A = '[https://a.io](https://a.io)';
    it.each([`${A}bar`, `${A}/x`, `${A}\\*`, `foo${A}`, `!${A}`, `\\${A}`])('%s', (e) => {
      expect(r('https://a.io\n', `${e}\n`)).toBe(`${e}\n`);
    });
    it('text typed straight after an email', () => {
      const e = '[me@x.com](mailto:me@x.com).au\n';
      expect(r('me@x.com\n', e)).toBe(e);
    });
    it('a wikilink that would become a link label', () => {
      const e = '\\[\\[x\\]\\](y)\n';
      expect(r('[[x]]\n', e)).toBe(e);
    });
    it('a wikilink inside the label of a link', () => {
      const e = '[a \\[\\[x\\]\\]](https://b.io)\n';
      expect(r('[[x]]\n', e)).toBe(e);
    });
  });

  it.each([
    [
      'a (https://a.io), "https://a.io". <me@x.com>! me@y.com. www.a.io?\n',
      'a ([https://a.io](https://a.io)), "[https://a.io](https://a.io)". [me@x.com](mailto:me@x.com)! ' +
        '[me@y.com](mailto:me@y.com). [www.a.io](http://www.a.io)?\n',
    ],
    [
      'https://en.org/Foo(bar)?q=1. https://en.org/Foo)\n',
      '[https://en.org/Foo(bar)?q=1](https://en.org/Foo(bar)?q=1). [https://en.org/Foo](https://en.org/Foo))\n',
    ],
    [
      '`x`https://a.io, foohttps://a.io\n',
      '`x`[https://a.io](https://a.io), foo[https://a.io](https://a.io)\n',
    ],
    [
      '- https://a.io\n  - > https://a.io/c\n',
      '- [https://a.io](https://a.io)\n  - > [https://a.io/c](https://a.io/c)\n',
    ],
  ])('restores every form in %j', (original, edited) => {
    expect(r(original, edited)).toBe(original);
  });

  // Each edited text is what the editor writes for the original, plus ' new'.
  it.each([
    ['>https://a.io\n', '> [https://a.io](https://a.io) new', '> https://a.io new\n'],
    ['> a\n>https://a.io\n', '> a\n> [https://a.io](https://a.io) new', '> a\n> https://a.io new\n'],
    ['>me@x.com\n', '> [me@x.com](mailto:me@x.com) new', '> me@x.com new\n'],
    ['>>www.a.io\n', '> > [www.a.io](http://www.a.io) new', '> > www.a.io new\n'],
    ['-\t>https://a.io\n', '- \n  > [https://a.io](https://a.io) new', '- \n  > https://a.io new\n'],
    ['a>https://a.io\n', 'a&gt;[https://a.io](https://a.io) new', 'a&gt;https://a.io new\n'],
    ['&me@x.com\n', '&amp;[me@x.com](mailto:me@x.com) new', '&amp;me@x.com new\n'],
    ['\\_me@x.com\n', '\\_[me@x.com](mailto:me@x.com) new', '\\_me@x.com new\n'],
    ['![i](j)https://a.io\n', '![i](j)[https://a.io](https://a.io) new', '![i](j)https://a.io new\n'],
  ])('restores the bare link of %j', (original, edited, expected) => {
    expect(r(original, edited)).toBe(expected);
  });

  // The editor's autolinker makes these links itself, on opening or typing.
  it.each([
    'README.md',
    'example.com',
    'müller.de',
    '日本.jp',
    'github.com/foo/bar',
    'WWW.a.io',
    'https://éx.com/日',
    'me@müller.de',
  ])('restores the plain word %s', (w) => {
    const scheme = /^https:/.test(w) ? '' : w.includes('@') ? 'mailto:' : 'http://';
    const link = `[${w}](${scheme}${w})`;
    const around = (x: string) => `see ${x} (${x}), ${x}. “${x}” >${x}\n\n- ${x}\n`;
    expect(r(around(w), around(link))).toBe(around(w));
    expect(r(`see ${w}\n`, `see ${link}\n\nsecond more`)).toBe(`see ${w}\n\nsecond more\n`);
    expect(r(`\\[${w}\\]\n`, `\\[${link}\\]`)).toBe(`\\[${w}\\]\n`);
    // Only where the original had it as a word, and in no other form.
    for (const o of ['x', `\`${w}\``, `docs/${w}`, `${w}x`, `[a ${w}](b)`, `${w} ${link}`]) {
      expect(r(`${o}\n`, `${link}\n`)).toBe(`${link}\n`);
    }
    for (const e of [`${link}bar`, `foo${link}`, `!${link}`]) expect(r(`${w}\n`, `${e}\n`)).toBe(`${e}\n`);
  });

  it('does not take part of a URL for a plain word', () => {
    const e = '[https://a.io/x](https://a.io/x) [b.io](http://b.io)\n';
    expect(r('https://a.io/x…b.io\n', e)).toBe(e);
    expect(r('https://a.io/x…y <https://a.io/x>\n', '[https://a.io/x](https://a.io/x)\n')).toBe('<https://a.io/x>\n');
  });

  it('does not write a URL back where the next character would join it', () => {
    const e = '[https://a.io](https://a.io)…\n';
    expect(r('https://a.io\n', e)).toBe(e);
    expect(r('https://a.io]\n', e)).toBe(e);
  });

  // The editor's parser ends an email one character early before `-` or `_`.
  it.each([
    ['see me@x.com- ok\n', 'see [me@x.co](mailto:me@x.co)m- ok new', 'see me@x.com- ok new\n'],
    ['me@x.com_\n', '[me@x.co](mailto:me@x.co)m\\_\n\nnew', 'me@x.com\\_\n\nnew\n'],
    ['me@x.com-\\_\n', '[me@x.co](mailto:me@x.co)m-\\_ new', 'me@x.com-\\_ new\n'],
    ['a+t@x-y.co.uk-\n', '[a+t@x-y.co.u](mailto:a+t@x-y.co.u)k- new', 'a+t@x-y.co.uk- new\n'],
    ['me@x.y.z-\n', '[me@x.y](mailto:me@x.y).z- new', 'me@x.y.z- new\n'],
    ['me@x.com..au\n', '[me@x.com](mailto:me@x.com)..au new', 'me@x.com..au new\n'],
    ['me@x.com@y.com\n', '[me@x.com](mailto:me@x.com)@y.com new', 'me@x.com@y.com new\n'],
    ['me@x.com._\n', '[me@x.com](mailto:me@x.com).\\_ new', 'me@x.com.\\_ new\n'],
    ['_ask me@x.com_\n', '*ask [me@x.com](mailto:me@x.com)* new', '*ask me@x.com* new\n'],
    ['_ask me@x.com._\n', '*ask [me@x.com](mailto:me@x.com).* new', '*ask me@x.com.* new\n'],
    ['_ask me@x.com-_\n', '*ask [me@x.co](mailto:me@x.co)m-* new', '*ask me@x.com-* new\n'],
    ['_ask me@x.com-\\__\n', '*ask [me@x.co](mailto:me@x.co)m-\\_* new', '*ask me@x.com-\\_* new\n'],
    ['_me@x.com is me_\n', '*[me@x.com](mailto:me@x.com) is me* new', '*me@x.com is me* new\n'],
  ])('restores the cut-short or emphasised email of %j', (original, edited, expected) => {
    expect(r(original, edited)).toBe(expected);
  });

  it('leaves an email alone when the original did not have that text after it', () => {
    const E = '[me@x.co](mailto:me@x.co)';
    expect(r('me@x.co\n', `${E}m-\n`)).toBe(`${E}m-\n`);
    expect(r('me@x.com-\n', `${E} m-\n`)).toBe(`${E} m-\n`);
    expect(r('me@x.com-\n', `${E}m-a\n`)).toBe(`${E}m-a\n`);
    expect(r('me@x.co\\.uk\n', `${E}.uk\n`)).toBe(`${E}.uk\n`);
    // `me@x.c-` is not an email to the editor at all.
    expect(r('me@x.c-\n', '[me@x.c](mailto:me@x.c)-\n')).toBe('[me@x.c](mailto:me@x.c)-\n');
  });

  it('does not take a literal ">" for a blockquote marker', () => {
    for (const original of ['a >https://a.io\n', 'a\n    >https://a.io\n']) {
      const e = 'new [https://a.io](https://a.io)\n> [https://a.io](https://a.io)\n';
      expect(r(original, e)).toBe(e);
    }
    const e = 'a&gt;[https://a.io](https://a.io)\n';
    expect(r('>https://a.io\n', e)).toBe(e);
  });

  it('does not run two adjacent links together', () => {
    const E = '[me@x.com](mailto:me@x.com)';
    expect(r('me@x.com `x`me@x.com\n', `${E}${E}\n`)).toBe(`me@x.com${E}\n`);
  });

  describe('never rewrites code', () => {
    const o = 'https://a.io [[x]]\n';
    const C = '[https://a.io](https://a.io) \\[\\[x\\]\\]';
    it.each([
      ['a longer fence holding a shorter one', `\`\`\`\`\n\`\`\`\n${C}\n\`\`\`\n${C}\n\`\`\`\`\n`],
      ['a tilde fence', `~~~\n${C}\n~~~\n`],
      ['a tilde fence holding backticks', `~~~\n\`\`\`\n${C}\n~~~\n`],
      ['a backtick fence holding tildes', `\`\`\`\n~~~\n${C}\n\`\`\`\n`],
      ['a fence line with an info string inside a fence', `\`\`\`\n\`\`\`js\n${C}\n\`\`\`\n`],
      ['a fence in a list item', `- a\n  \`\`\`\n  ${C}\n  \`\`\`\n`],
      ['a fence in a deep list item', `- a\n  - b\n    - c\n      \`\`\`\n      ${C}\n      \`\`\`\n`],
      ['a fence on the marker line', `1. \`\`\`\n   ${C}\n   \`\`\`\n`],
      ['a fence in a blockquote', `> \`\`\`\n> ${C}\n> \`\`\`\n`],
      ['a fence in a list in a blockquote', `> - a\n>   ~~~\n>   ${C}\n>   ~~~\n`],
      ['an unclosed fence', `\`\`\`\n${C}\n`],
      ['an indented code block', `a\n\n    ${C}\n`],
      ['a double-backtick span', `\`\` a\`b ${C} \`\`\n`],
      ['a span across lines', `\`a\n${C}\nb\`\n`],
    ])('%s', (_n, e) => {
      expect(r(o, e)).toBe(e);
    });
    it.each([
      ['after a fence closes', `\`\`\`\`\n\`\`\`\n\`\`\`\`\n${C}\n`],
      ['after a tilde fence closes', `~~~\n\`\`\`\n~~~\n${C}\n`],
      ['after a blockquote ends an unclosed fence', `> \`\`\`\n> x\n\n${C}\n`],
      ['between escaped backticks', `\\\` ${C} \\\`\n`],
      ['after an unmatched backtick', `\\\` a \`\` ${C}\n`],
    ])('but restores %s', (_n, e) => {
      expect(r(o, e)).toBe(e.replace(C, 'https://a.io [[x]]'));
    });
  });

  it('stays roughly linear on large and hostile input', () => {
    const time = (n: number) => {
      const units = ['\\[\\[', '[a](', '[https://a.io](https://a.io),', '`', 'a@', 'a@b.cc@', 'a@b.c-.c-', 'a.io/', '[a.io](http://a.io)),', '[a.io](http://a.io) ', '_a@b.cc_.', '- ', '> ', '*_', '``` `', '- a\n'];
      const start = process.cpuUsage().user;
      for (const u of units) {
        const s = u.repeat(n);
        r(`https://a.io${s}`, `${s}x`);
      }
      return (process.cpuUsage().user - start) / 1000;
    };
    time(1000); // warm up
    // 8x the input: quadratic work would take about 64x as long.
    const small = Math.max(time(2500), 20);
    expect(time(20000)).toBeLessThan(small * 30);
  }, 60000);
});

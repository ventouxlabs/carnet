import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// react-native-markdown-display pulls in markdown-it ^10, which has several
// quadratic-time DoS advisories (the last fixed in 14.3.3). The root package.json
// override must keep the resolved copy patched.
const requireFromDisplay = createRequire(
  createRequire(import.meta.url).resolve('react-native-markdown-display'),
);

describe('markdown-it used by react-native-markdown-display', () => {
  it('is patched for the known DoS advisories (>= 14.3.3)', () => {
    const { version } = requireFromDisplay('markdown-it/package.json') as { version: string };
    const [major, minor, patch] = version.split('.').map(Number);
    const patched =
      major > 14 || (major === 14 && (minor > 3 || (minor === 3 && patch >= 3)));
    expect(patched, `markdown-it ${version}`).toBe(true);
  });

  it('still parses through the API the renderer uses', () => {
    // The renderer was written against markdown-it 10: it calls the factory
    // without `new` and walks the token stream from parse().
    const MarkdownIt = requireFromDisplay('markdown-it') as (options: object) => {
      parse: (src: string, env: object) => { type: string }[];
    };
    const types = MarkdownIt({ typographer: true })
      .parse('# Title\n\n- item\n\n[link](https://example.com)', {})
      .map((token) => token.type);
    expect(types).toEqual(expect.arrayContaining(['heading_open', 'bullet_list_open', 'inline']));
  });
});

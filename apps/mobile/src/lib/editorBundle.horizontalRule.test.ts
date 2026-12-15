import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// markdownRoundTrip.test.ts stands in tiptap's StarterKit for TenTapStartKit,
// but TenTapStartKit has no horizontal-rule node: the shipped editor deleted
// every `---` on an edited save while those tests passed. So pin the source and
// the committed bundle that the WebView actually runs.
const read = (path: string): string =>
  readFileSync(resolve(__dirname, '../../editor-web', path), 'utf8');

describe('rich editor horizontal rules', () => {
  it('registers the HorizontalRule extension', () => {
    const source = read('MarkdownEditor.tsx');
    expect(source).toMatch(/from '@tiptap\/extension-horizontal-rule'/);
    expect(source).toMatch(/extensions: \[[^\]]*\bHorizontalRule,/s);
  });

  it('ships it in the built bundle', () => {
    expect(read('generated/editorHtml.js')).toContain('horizontalRule');
  });
});

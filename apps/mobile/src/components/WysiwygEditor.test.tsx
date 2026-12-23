// @vitest-environment jsdom
//
// The baseline logic around lib/wysiwygBaseline, driven through the component
// that owns it. TenTap needs a WebView, so a fake editor bridge stands in for
// it; the reply and ack slots, their timeouts, and the restore step are real.
// This proves the wiring, not what the shipped editor writes.
import { createRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { PaperProvider } from 'react-native-paper';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({
  setMarkdown: vi.fn(),
  requestMarkdown: vi.fn(),
  setImageSrc: vi.fn(),
  insertMarkdown: vi.fn(),
  onLoad: () => {},
}));

vi.mock('@10play/tentap-editor', () => ({
  BridgeExtension: class {},
  TenTapStartKit: [],
  Toolbar: () => null,
  RichText: ({ onLoad }: { onLoad: () => void }) => {
    bridge.onLoad = onLoad;
    return null;
  },
  useEditorBridge: () => bridge,
}));
vi.mock('../../editor-web/generated/editorHtml', () => ({ editorHtml: '' }));
vi.mock('../lib/photoDataUri', () => ({
  resolvePhotoDataUri: vi.fn(async () => 'data:image/png;base64,AAAA'),
}));

import { resolveContentAck } from '../bridges/markdownAck';
import { resolveMarkdownResponse } from '../bridges/markdownResponse';
import { WysiwygEditor, type WysiwygEditorRef } from './WysiwygEditor';

// The seed, and how the editor writes the same content back.
const SEED = '* see https://a.io\n';
const NORMALIZED = '- see [https://a.io](https://a.io)';
// What a Save returns when it cannot tell that nothing was edited.
const UNKNOWN = '- see https://a.io\n';

async function mount(value = SEED, ackLength = NORMALIZED.length) {
  const ref = createRef<WysiwygEditorRef>();
  const view = render(
    <PaperProvider>
      <WysiwygEditor ref={ref} value={value} />
    </PaperProvider>,
  );
  await act(async () => {
    bridge.onLoad();
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(bridge.setMarkdown).toHaveBeenCalledWith(value);
  await act(async () => resolveContentAck(ackLength));
  return { save: () => ref.current!.getMarkdown(), unmount: view.unmount };
}

async function reply(markdown: string) {
  await act(async () => {
    resolveMarkdownResponse(markdown);
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function saveWith(save: () => Promise<string>, markdown: string) {
  const saved = save();
  await reply(markdown);
  return saved;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('WysiwygEditor baseline', () => {
  it('returns the seed byte for byte when nothing was edited', async () => {
    const { save } = await mount();
    expect(bridge.requestMarkdown).toHaveBeenCalledTimes(1);
    await reply(NORMALIZED);
    expect(await saveWith(save, NORMALIZED)).toBe(SEED);
  });

  it('returns the edit, with the original forms restored, when something was', async () => {
    const { save } = await mount();
    await reply(NORMALIZED);
    expect(await saveWith(save, `${NORMALIZED} now`)).toBe('- see https://a.io now\n');
  });

  it('treats the baseline as unknown once its read times out, even if the reply is late', async () => {
    const { save } = await mount();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    await reply(NORMALIZED); // nobody is waiting any more
    expect(await saveWith(save, NORMALIZED)).toBe(UNKNOWN);
  });

  it('treats the baseline as unknown when a Save supersedes its read', async () => {
    const { save } = await mount();
    const saved = save();
    expect(bridge.requestMarkdown).toHaveBeenCalledTimes(2);
    await reply(NORMALIZED);
    expect(await saved).toBe(UNKNOWN);
    await reply(NORMALIZED); // the second reply must not become a baseline
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(await saveWith(save, NORMALIZED)).toBe(UNKNOWN);
  });

  it('swaps images only after the baseline settles, by reply or by timeout', async () => {
    const seed = '![](../Photos/a.jpg)\n';
    for (const settle of [
      () => reply(seed),
      () => act(async () => void (await vi.advanceTimersByTimeAsync(2000))),
    ]) {
      bridge.setImageSrc.mockClear();
      const { unmount } = await mount(seed, seed.length);
      expect(bridge.setImageSrc).not.toHaveBeenCalled();
      await settle();
      expect(bridge.setImageSrc).toHaveBeenCalledWith('../Photos/a.jpg', 'data:image/png;base64,AAAA');
      unmount();
    }
  });

  it('takes no baseline when the body was never confirmed, and refuses a blank Save', async () => {
    const { save } = await mount(SEED, 0);
    expect(bridge.requestMarkdown).not.toHaveBeenCalled();
    const saved = expect(save()).rejects.toThrow(/not saving/);
    await reply('');
    await saved;
  });
});

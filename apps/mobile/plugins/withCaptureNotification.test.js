import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file) => readFileSync(path.join(__dirname, file), 'utf8');

describe('Drive Inbox task data', () => {
  it('uses the names the JS task reads', () => {
    const plugin = read('withCaptureNotification.js');
    const task = read('../src/lib/registerQuickIdeaTask.ts');

    const intent = plugin.match(/val taskIntent = Intent\([\s\S]*?\n {4}\}/)[0];
    const sent = [...intent.matchAll(/putExtra\((?:\w+\.)?(\w+),/g)].map(([, name]) => {
      const value = plugin.match(new RegExp(`const val ${name} = "([^"]+)"`));
      return value?.[1];
    });
    const fields = task.match(/interface QuickIdeaTaskData \{([\s\S]*?)\}/)[1];
    // captureId marks a plain reply; Drive Inbox has its own receiptId.
    const expected = [...fields.matchAll(/(\w+)\?:/g)]
      .map(([, name]) => name)
      .filter((name) => name !== 'captureId');

    expect(expected).toHaveLength(4);
    expect(sent.sort()).toEqual(expected.sort());
  });
});

describe('notification reply task data', () => {
  it('gives each reply an id under the name the JS task reads', () => {
    const plugin = read('withCaptureNotification.js');
    const receiver = plugin.match(/class QuickIdeaReceiver[\s\S]*?startService/)[0];

    expect(plugin).toContain('const val EXTRA_CAPTURE_ID = "captureId"');
    expect(receiver).toContain('putExtra(EXTRA_CAPTURE_ID, java.util.UUID.randomUUID().toString())');
    expect(read('../src/lib/registerQuickIdeaTask.ts')).toContain('data?.captureId');
  });
});

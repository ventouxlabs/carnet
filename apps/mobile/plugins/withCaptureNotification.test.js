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
    const expected = [...fields.matchAll(/(\w+)\?:/g)].map(([, name]) => name);

    expect(expected).toHaveLength(4);
    expect(sent.sort()).toEqual(expected.sort());
  });
});

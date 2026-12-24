// Run with: node --test scripts/upload-play-bundle.test.mjs
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readRelease, uploadBundle } from './upload-play-bundle.mjs';

const release = { packageName: 'com.example.app', versionCode: 17, versionName: '1.2.3', notes: 'Hi' };

function fakeGoogle({ versionCode = 17, failOn } = {}) {
  const calls = [];
  const fetchImpl = async (url, { method, headers, body }) => {
    const { pathname, search } = new URL(url);
    calls.push({ method, path: pathname + search, headers, body });
    if (failOn && (method + pathname).includes(failOn)) {
      return new Response(JSON.stringify({ error: { message: 'Google says no' } }), { status: 403 });
    }
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (pathname.endsWith('/edits')) return Response.json({ id: 'e1' });
    if (pathname.endsWith('/bundles')) return Response.json({ versionCode });
    return Response.json({});
  };
  return { calls, fetchImpl };
}

const run = (google) =>
  uploadBundle({ bundle: Buffer.from('aab'), release, token: 't0ken', fetchImpl: google.fetchImpl });

test('uploads, targets internal testing only, then commits', async () => {
  const google = fakeGoogle();
  await run(google);
  assert.deepEqual(
    google.calls.map((c) => `${c.method} ${c.path}`),
    [
      'POST /androidpublisher/v3/applications/com.example.app/edits',
      'POST /upload/androidpublisher/v3/applications/com.example.app/edits/e1/bundles?uploadType=media',
      'PUT /androidpublisher/v3/applications/com.example.app/edits/e1/tracks/internal',
      'POST /androidpublisher/v3/applications/com.example.app/edits/e1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW',
    ],
  );
  assert.ok(google.calls.every((c) => c.headers.Authorization === 'Bearer t0ken'));
  assert.deepEqual(JSON.parse(google.calls[2].body), {
    track: 'internal',
    releases: [
      {
        name: '1.2.3',
        versionCodes: ['17'],
        status: 'completed',
        releaseNotes: [{ language: 'en-US', text: 'Hi' }],
      },
    ],
  });
});

test('a bundle with another version code is never committed', async () => {
  const google = fakeGoogle({ versionCode: 16 });
  await assert.rejects(run(google), /version code 16, but app\.json says 17/);
  assert.ok(!google.calls.some((c) => c.path.includes(':commit')));
  assert.equal(google.calls.at(-1).method, 'DELETE');
});

for (const failOn of ['/bundles', '/tracks/', ':commit']) {
  test(`a failure at ${failOn} reports Google's reason and discards the edit`, async () => {
    const google = fakeGoogle({ failOn });
    await assert.rejects(run(google), /HTTP 403\): Google says no/);
    assert.equal(google.calls.at(-1).method, 'DELETE');
  });
}

test('a failed clean-up does not hide the original failure', async () => {
  const google = fakeGoogle({ versionCode: 16, failOn: 'DELETE' });
  await assert.rejects(run(google), /version code 16/);
});

test('reads the version and notes from this repo', async () => {
  const found = await readRelease(fileURLToPath(new URL('..', import.meta.url)));
  assert.match(found.versionName, /^\d+\.\d+\.\d+$/);
  assert.ok(Number.isInteger(found.versionCode));
  assert.ok(found.notes.length > 0);
});

test('refuses missing, empty or over-long release notes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'play-'));
  try {
    const logs = join(root, 'fastlane/metadata/android/en-US/changelogs');
    await mkdir(logs, { recursive: true });
    await mkdir(join(root, 'apps/mobile'), { recursive: true });
    await writeFile(
      join(root, 'apps/mobile/app.json'),
      JSON.stringify({ expo: { version: '1.2.3', android: { package: 'a.b', versionCode: 17 } } }),
    );
    await assert.rejects(readRelease(root), /ENOENT/);
    await writeFile(join(logs, '17.txt'), '\n');
    await assert.rejects(readRelease(root), /is empty/);
    await writeFile(join(logs, '17.txt'), 'x'.repeat(501));
    await assert.rejects(readRelease(root), /500 character limit/);
    await writeFile(join(logs, '17.txt'), 'x'.repeat(500));
    assert.equal((await readRelease(root)).notes.length, 500);
  } finally {
    await rm(root, { recursive: true });
  }
});

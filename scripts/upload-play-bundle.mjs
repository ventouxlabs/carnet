#!/usr/bin/env node
// Uploads a Google Play bundle to the INTERNAL testing track. The track is
// fixed on purpose: production is promoted by hand in the Play Console.
//
// Usage: PLAY_ACCESS_TOKEN=… node scripts/upload-play-bundle.mjs <app-release.aab>
//
// Package and version come from apps/mobile/app.json, release notes from
// fastlane/metadata/android/en-US/changelogs/<versionCode>.txt.
// Used by .github/workflows/play-upload.yml. No dependencies: the job that can
// publish must not install npm packages.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const API = 'https://androidpublisher.googleapis.com';
const TRACK = 'internal';
const MAX_NOTES = 500; // Google Play's limit, in characters

/** Reads what to publish from the repo, and fails before any network call. */
export async function readRelease(root) {
  const { expo } = JSON.parse(await readFile(join(root, 'apps/mobile/app.json'), 'utf8'));
  const { package: packageName, versionCode } = expo.android;
  const file = `fastlane/metadata/android/en-US/changelogs/${versionCode}.txt`;
  const notes = (await readFile(join(root, file), 'utf8')).trim();
  if (!notes) throw new Error(`${file} is empty`);
  if ([...notes].length > MAX_NOTES) {
    throw new Error(`${file} is over Google Play's ${MAX_NOTES} character limit`);
  }
  return { packageName, versionCode, versionName: expo.version, notes };
}

export async function uploadBundle({ bundle, release, token, fetchImpl = fetch }) {
  const { packageName, versionCode, versionName, notes } = release;
  const app = `androidpublisher/v3/applications/${packageName}`;

  async function call(step, method, path, body, contentType = 'application/json') {
    const res = await fetchImpl(`${API}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': contentType }),
      },
      body,
    });
    const text = await res.text();
    if (!res.ok) {
      let reason = text;
      try {
        reason = JSON.parse(text).error.message;
      } catch {
        // Not Google's JSON error shape: show the body as it is.
      }
      throw new Error(`${step} failed (HTTP ${res.status}): ${reason.slice(0, 1000)}`);
    }
    return text ? JSON.parse(text) : {};
  }

  const { id } = await call('Opening an edit', 'POST', `${app}/edits`, '{}');
  try {
    const uploaded = await call(
      'Uploading the bundle',
      'POST',
      `upload/${app}/edits/${id}/bundles?uploadType=media`,
      bundle,
      'application/octet-stream',
    );
    if (Number(uploaded.versionCode) !== versionCode) {
      throw new Error(
        `The bundle has version code ${uploaded.versionCode}, but app.json says ${versionCode}`,
      );
    }
    await call(
      'Setting the internal testing release',
      'PUT',
      `${app}/edits/${id}/tracks/${TRACK}`,
      JSON.stringify({
        track: TRACK,
        releases: [
          {
            name: versionName,
            versionCodes: [String(versionCode)],
            status: 'completed',
            releaseNotes: [{ language: 'en-US', text: notes }],
          },
        ],
      }),
    );
    // Google's default cancels a review in progress. Stop with an error instead,
    // so this can never pull back a production release waiting for review.
    await call(
      'Publishing to internal testing',
      'POST',
      `${app}/edits/${id}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`,
    );
  } catch (error) {
    // Nothing is published until the commit. Drop the unfinished edit, but
    // report the original failure even if that does not work either.
    await call('Discarding the edit', 'DELETE', `${app}/edits/${id}`).catch(() => {});
    throw error;
  }
}

async function main() {
  const [bundlePath] = process.argv.slice(2);
  const token = process.env.PLAY_ACCESS_TOKEN;
  if (!bundlePath || !token) {
    throw new Error('Usage: PLAY_ACCESS_TOKEN=… node scripts/upload-play-bundle.mjs <bundle.aab>');
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const release = await readRelease(root);
  await uploadBundle({ bundle: await readFile(bundlePath), release, token });
  console.log(
    `Published ${release.versionName} (${release.versionCode}) to internal testing on Google Play.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}

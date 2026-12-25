# Automatic uploads to Google Play: one-time setup

`.github/workflows/play-upload.yml` builds the Google Play bundle for every release tag
and sends it to **production**. It reaches all users once Google has reviewed it, with no
testing step in between. Until this setup is done the bundle is still built and kept as a workflow
artifact, but nothing is sent to Google.

GitHub signs in to Google without a stored key. Google accepts the sign-in only from this
repository, this workflow, and a pushed `v*` tag.

## 1. Google Cloud

Create a project at <https://console.cloud.google.com/projectcreate>. Then open Cloud Shell
(the `>_` button at the top), put your project's id in the first line, and paste:

```bash
PROJECT_ID=your-project-id

gcloud config set project "$PROJECT_ID"
gcloud services enable androidpublisher.googleapis.com iam.googleapis.com \
  cloudresourcemanager.googleapis.com iamcredentials.googleapis.com sts.googleapis.com

gcloud iam service-accounts create play-upload --display-name="Carnet Play upload"
SA="play-upload@$PROJECT_ID.iam.gserviceaccount.com"

# A new project can refuse this for the first few minutes, so give yourself the role and retry.
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="user:$(gcloud config get-value account 2>/dev/null)" \
  --role=roles/iam.workloadIdentityPoolAdmin --condition=None --format=none
for i in $(seq 1 15); do
  gcloud iam workload-identity-pools create github --location=global && break
  sleep 20
done
gcloud iam workload-identity-pools providers create-oidc carnet \
  --location=global --workload-identity-pool=github \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="assertion.repository_id == '1233318130' && assertion.event_name == 'push' && assertion.ref.startsWith('refs/tags/v') && assertion.workflow_ref.startsWith('ventouxlabs/carnet/.github/workflows/play-upload.yml@')"

POOL=$(gcloud iam workload-identity-pools describe github --location=global --format='value(name)')
gcloud iam service-accounts add-iam-policy-binding "$SA" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/$POOL/attribute.repository_id/1233318130"

echo "PLAY_SERVICE_ACCOUNT=$SA"
echo "PLAY_WORKLOAD_IDENTITY_PROVIDER=$POOL/providers/carnet"
```

Keep the last two lines it prints. They are not secrets. The service account needs no role
in the Google Cloud project itself.

## 2. Play Console

1. Open **Users and permissions** (<https://play.google.com/console/developers/users-and-permissions>;
   it is in the account's menu, not the app's) and choose **Invite new users**.
2. Enter the `play-upload@…` address.
3. Under **App permissions**, add **Carnet** only. Allow **View app information**,
   **Release apps to testing tracks** and **Release to production**.
4. Send the invitation. A service account does not have to accept it.

## 3. GitHub

Using the two values from step 1:

```bash
gh variable set PLAY_SERVICE_ACCOUNT --repo ventouxlabs/carnet --body "…"
gh variable set PLAY_WORKLOAD_IDENTITY_PROVIDER --repo ventouxlabs/carnet --body "…"
```

## Each release

1. Raise `version` and `versionCode` in `apps/mobile/app.json`, and add
   `fastlane/metadata/android/en-US/changelogs/<versionCode>.txt` (500 characters at most).
   It becomes the release notes, so do not describe GitHub-only features in it.
2. Test the build on a phone. Nothing after this step waits for you.
3. Push the tag. Google reviews the release, then all users get it. To approve each release
   yourself after the review, turn on **Managed publishing** under **Publishing overview**.

Send or discard any other saved changes in the Play Console before pushing a tag. Google's
documentation does not say whether an upload also submits those.

## When it fails

A failure never affects the GitHub Release. Nothing is published on Google Play unless the
last step succeeds.

- **Version code already used:** Google needs a higher `versionCode` for each upload.
- **Changes in review:** the job stops instead of cancelling a review in progress. Re-run
  the failed job when the review is over.
- **Permission denied:** check steps 2 and 3. New Play Console permissions can take a while
  to work.

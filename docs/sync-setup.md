# Sync Carnet with your computer

Carnet writes Markdown files to a folder on your phone. [Syncthing](https://syncthing.net)
copies that folder to your computer, directly between your devices.

## 1. Pick a folder in Carnet

1. Open **Settings → Storage** and tap **Pick folder**.
2. Choose or create a folder on shared storage, for example `Documents/Carnet`, then tap
   **Use this folder** and **Allow**.
3. Scroll to the bottom of Settings and tap **Save**.

Use the picker and not the text field: the picker is what grants access on current Android.
Notes you made earlier move into the folder when you save. Before you pick one, notes live in
Carnet's private storage, which Syncthing cannot read.

## 2. Install Syncthing

**Computer**

```bash
# macOS
brew install syncthing && brew services start syncthing

# Debian or Ubuntu
sudo apt install syncthing && systemctl --user enable --now syncthing

# Windows
winget install Syncthing.Syncthing
```

Other systems: [syncthing.net/downloads](https://syncthing.net/downloads/). The web page is at
<http://localhost:8384>.

**Phone:** install
[Syncthing-Fork from F-Droid](https://f-droid.org/packages/com.github.catfriend1.syncthingfork/).
The original Syncthing app for Android was retired in 2024. In Android's settings, set the
battery use of Syncthing-Fork to **Unrestricted** so it can run in the background.

## 3. Pair the devices

1. On the phone, show the device ID as a QR code.
2. On the computer, choose **Add Remote Device** and enter that ID.
3. Accept the request on the phone.

## 4. Share the folder

1. On the phone, add the folder you picked in step 1 and share it with the computer.
2. On the computer, accept it and set the path to a folder in your vault, for example
   `~/Obsidian/Carnet`.
3. Leave the folder type as **Send & Receive** on both sides, so edits and ticked tasks
   travel both ways.

## 5. Check it

Save an idea on the phone. When both devices are online, it should appear in `Ideas/` on the
computer.

## Troubleshooting

| Problem | Try this |
|---------|----------|
| Files do not sync | Check that both devices are online and share the same folder |
| Syncing stops in the background | Set Syncthing-Fork's battery use to **Unrestricted** |
| Captures are not in the folder | Choose the folder again with **Pick folder**, then **Save** |
| Two versions of a note | Both sides changed it. Syncthing names one `sync-conflict`, and Carnet shows a banner on Home to review it |

## Offline

With an AI provider set up, captures made offline are still written as files and marked
pending, so they sync like any other note. Carnet finishes them when the provider is
reachable while the app is open, or the next time you open it.

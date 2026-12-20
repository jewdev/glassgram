<p align="center">
  <img src="docs/icon.svg" width="128" alt="Glassgram">
</p>

<h1 align="center">Glassgram</h1>

<p align="center">
  <b>The tools Instagram's website leaves out.</b><br>
  Download media, zoom profile pictures, see who's mentioned in a story, and clean up your feed.
</p>

<p align="center">
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-4c8bf5?style=flat-square">
  <img alt="Chromium browsers" src="https://img.shields.io/badge/Brave%20%C2%B7%20Chrome%20%C2%B7%20Edge-supported-2ea44f?style=flat-square">
  <img alt="Firefox" src="https://img.shields.io/badge/Firefox%20128%2B-supported-2ea44f?style=flat-square">
  <a href="LICENSE"><img alt="GPL-3.0 license" src="https://img.shields.io/badge/license-GPL--3.0-blue?style=flat-square"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="docs/SETTINGS.md">Settings</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#disclaimer">Disclaimer</a>
</p>

<p align="center">
  <sub>An unofficial project. Not affiliated with, endorsed by, or sponsored by Instagram or Meta.</sub>
</p>

---

## See Glassgram in action

<!-- markdownlint-disable-next-line MD034 -- GitHub embeds the video only from a bare URL -->
https://github.com/user-attachments/assets/2ab2f440-6069-403e-ac08-878edc5dbae2

<sub>The Instagram pages in the video are a recreation with fictional accounts. The Glassgram pages are real.</sub>

## Install

Glassgram isn't in a web store yet, so you load it by hand. It takes about a minute and needs no
coding tools. It needs Chrome, Edge or Brave version 111 or later.

1. Download **[glassgram.zip](https://github.com/jewdev/glassgram/releases/latest/download/glassgram.zip)**
   and unzip it. On Windows, right-click it and pick **Extract All**.
2. In your browser, open `brave://extensions` (or `chrome://extensions`, `edge://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the unzipped folder, the one that contains `manifest.json`.

Open Instagram and hover over a post. Pin Glassgram from the puzzle-piece menu to get quick access to its popup.

> [!IMPORTANT]
> Keep the unzipped folder where it is. The browser reads the extension from it, so moving or
> deleting it disables Glassgram.

**To update**, wait for the **NEW** badge on Glassgram's icon, or press **Check now** in the **Upkeep** card of the settings page.
The settings page shows what changed. Press **Update now**. The first time, Glassgram asks for the folder
you picked with **Load unpacked**, because browsers don't tell extensions where they live. **Show me where
it is** opens the page that lists the path, and picking the folder around it (like Downloads) works too.
Glassgram refuses any folder without its own `manifest.json`. After that, it downloads the release, checks it carries the
signature Glassgram's release build makes, writes it into that folder and reloads itself. If writing fails,
it puts the old files back. A release that asks for new permissions or sites is never installed in one
click: Glassgram lists what it wants and leaves the update to you.

One-click updates are off by default in Brave. Turn on `brave://flags/#file-system-access-api` and
restart Brave, or update by hand: download the ZIP, unzip it over the old folder, and press **Reload
Glassgram**. You can also grab the ZIP from the [Releases](https://github.com/jewdev/glassgram/releases/latest)
page yourself.

Works in any Chromium browser with Manifest V3 (Brave, Chrome, Edge, Opera, Vivaldi) on Windows,
macOS and Linux.

### 🦊 Firefox

Open **[glassgram.xpi](https://github.com/jewdev/glassgram/releases/latest/download/glassgram.xpi)** in
Firefox 128 or later and confirm the install. Mozilla signs it, and Firefox installs new versions on its
own. To get one right away, open `about:addons`, click the gear and pick **Check for Updates**.

<details>
<summary>🛠️ Build from source</summary>

You need [Node.js](https://nodejs.org) 20+ and [Git](https://git-scm.com/downloads)
(on macOS: `xcode-select --install`).

```sh
git clone https://github.com/jewdev/glassgram
cd glassgram
npm install
npm run build
```

Then load the `dist` folder with **Load unpacked** as above. To update, `git pull`, rebuild, and
press reload on the extension's card.

For Firefox, run `npm run build:firefox`, open `about:debugging#/runtime/this-firefox`, click **Load
Temporary Add-on** and pick `dist-firefox/manifest.json`. Firefox removes a temporary add-on when it
closes.

</details>

## What you get

### ⬇️ Downloads

- **Hover toolbar** on posts, reels and stories: download one or all, zoom photos full size, copy media URL or caption. Always the highest resolution.
- **Video or sound**: on any reel, video or story, the download button lets you save just the sound as MP3. Converted on your computer.
- **Filename templates** with folders, e.g. `Glassgram/{user}/{user}_{date}_{shortcode}_{index}`.
- **ZIP or separate files** for carousels and story trays.
- **Bulk profile download** of all posts or all reels (including reels the grid doesn't show), or a range by position (posts #10 to #35) or by date, or only the most liked or commented of them, or just a list as CSV with likes and comments. Photos or videos only, one ZIP or separate files. Off by default.
- **Download from links**: paste post and reel links, one per line, from the popup or a profile's tools button. Comes with bulk download.
- **Select posts to download**: tick posts and reels on a profile's grids (Posts, Reels, Tagged) and download just those. From a profile's tools button; comes with bulk download. On your Saved tab it comes with saved posts download.
- **Top posts** of a profile: the posts or reels the profile already loaded, sorted by likes, comments or views (reels), in a grid of its own. Scroll the profile or press **Load more** for older ones. Off by default.
- **Stories and highlights download** from a profile's tools button: its current stories and the highlights on its page, without marking them as seen. Comes with bulk download.
- **Saved posts download** of everything you saved or one collection, or just a list as CSV. Off by default.
- **Right-click download** and **voice message download** in chats.
- **Chat export**: in an open chat, the tools button saves the loaded messages as a web page, optionally with their photos and videos.
- **Keep unsent and edited messages**: when someone unsends a message, it stays visible with an unsent mark and its photos, videos and voice messages are saved to `DMs/Unsent/` before their links expire. A button in the chat header lists that chat's unsent messages, the Glassgram icon counts new ones, the list previews their photos, and it can be saved to a file. When someone edits a message, every earlier version shows under it and in the same list. Off by default.

### 👤 Profiles and stories

- **HD profile pictures** in a zoomable viewer.
- **Story mentions & stickers**, including hidden mentions, hashtags, locations, links and music.
- **Follow status badge**: *Follows you*, *Doesn't follow you back*, and more on click.
- **Unfollowers checker** with search, CSV export, a "since your last scan" summary of who unfollowed you (one click to the list), a history of changes between scans, and unfollowing the accounts you pick (slowly, with safety pauses and a keep list). Off by default.
- **No story auto-advance**. Off by default.

### 🧹 Feed and video

- **Declutter**: hide ads (and skip ad reels), suggested posts and accounts, stories tray, Reels and Explore tabs, Threads links.
- **Following-only feed**, **no double-click likes**.
- **Focus mode**: a daily time limit for Reels and Explore, a time-left timer and optional grayscale. Off by default.
- **Reel counter** on every reel: how many reels you've watched today. Off by default.
- **Video controls**: seek, speed, volume, loop, picture in picture, autoplay off, and next reel when one ends (off by default).

### 🔒 Privacy and links

- **Clean share links** without tracking parameters, with an optional domain swap (e.g. `kkinstagram.com`).
- **Direct links** that skip `l.instagram.com` (off by default: it also skips Instagram's harmful-link warnings), and **analytics blocking** (off by default: Instagram can tell its logs never arrive).
- **Anonymous story viewing**, **hidden typing indicator and "Seen"** in DMs. Off by default.

### ✨ Small extras

Exact timestamps, copy comment, save GIFs from comments, three glass looks (Frosted, Liquid with
refracting edges, or Clear), a searchable settings page with
export/import, a popup with quick toggles, and a **health check** in the settings page's **Upkeep** card that tells
you which features an Instagram change broke. It opens Home, a post, a profile, Reels, Explore and
your inbox in a tab of its own, never a story or a chat, and sends Instagram nothing of its own.
**Copy report** gives you a bug report without usernames or links. Every feature can be switched off;
see the [settings reference](docs/SETTINGS.md) for all options and defaults.

## Keyboard shortcuts

Act on the hovered media, or the most visible post. Rebindable in settings.

| Key | What it does |
| :---: | :--- |
| `D` | Download current photo, video or story |
| `Shift` + `D` | Download all (carousel or story tray) |
| `Z` | Open photo or profile picture full size |
| `Shift` + `C` | Copy media URL |
| `P` | Picture in picture for the video under the mouse |

In the image viewer: wheel to zoom, drag to pan, `0` to reset, `Esc` to close.

## Privacy

Everything runs in your browser: no server, no analytics, nothing sent anywhere but Instagram. Requests
use your logged-in session; the extension never sees your password. The one exception is the update
check: twice a day it asks GitHub's public API for Glassgram's releases, sending nothing about you. Turn
off **Check automatically** in the settings page's **Upkeep** card to stop it. Settings sync via
`chrome.storage.sync`; scan data and unsent and edited messages stay local.

<details>
<summary>Permissions it asks for</summary>

| Permission | Why |
| :--- | :--- |
| `downloads` | Saving files |
| `storage` | Your settings |
| `contextMenus` | The right-click entry |
| `offscreen` | Building ZIPs |
| `declarativeNetRequest` | Blocking the story "seen" request |
| `alarms` | Checking for updates twice a day |
| `instagram.com`, `cdninstagram.com`, `fbcdn.net` | Working on Instagram and loading its media |
| `api.github.com` | Reading Glassgram's releases for the update check |
| `github.com`, `release-assets.githubusercontent.com`, `objects.githubusercontent.com` | Downloading a release when you press **Update now** |

</details>

## Limitations

- Uses Instagram's private web API, which can change and break things at any time.
- Heavy use (bulk downloads, large unfollower scans) can get you rate-limited. Keep the default delays.
- Ads and suggestions are detected by label text, in English and a few other languages.
- Unsent and edited messages are only caught while Instagram is open in this browser.

## Disclaimer

Glassgram is an independent, unofficial project, not affiliated with, endorsed by, or sponsored by
Instagram or Meta Platforms, Inc. "Instagram" is a trademark of Meta Platforms, Inc. Using it may go
against Instagram's Terms of Use; you use it at your own risk. Downloaded content belongs to its
creators: don't republish it without permission.

## Contributing

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License

[GNU GPL v3.0](LICENSE)

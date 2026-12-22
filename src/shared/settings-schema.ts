// Single source of truth for every user-facing setting.
// The options page and popup are generated from SECTIONS, so adding a feature
// means: add a default here, add a schema entry below, read it in the feature.

export const DEFAULTS = {
  // Appearance of the extension's own pages (settings, popup)
  'ui.theme': 'system' as 'system' | 'light' | 'dark',
  // Glass material of the extension's pages and overlays: frosted, liquid (clearer, refracting edges) or clear
  'ui.glass': 'frosted' as 'frosted' | 'liquid' | 'clear',
  // Animations in the extension's overlays on Instagram and its own pages (set from the settings sidebar)
  'ui.animations': true,
  // Look for new releases on GitHub twice a day (set from the settings sidebar)
  'updates.check': true,

  // Media downloads
  'download.enabled': true,
  'download.showAll': true,
  'download.copyUrl': true,
  'download.copyCaption': true,
  'download.zoom': true,
  'download.audio': true,
  'download.filename': 'Glassgram/{user}/{user}_{date}_{shortcode}_{index}',
  'download.mode': 'zip' as 'folder' | 'zip',

  // Stories
  'stories.download': true,
  'stories.mentions': true,
  'stories.noAutoAdvance': false,

  // Profile
  'profile.hdPic': true,
  'profile.followBadge': true,
  'bulk.enabled': false,
  'bulk.delayMin': 1.5,
  'bulk.delayMax': 3.5,
  'profile.topPosts': false,
  'saved.enabled': false,
  'saved.delayMin': 1.5,
  'saved.delayMax': 3.5,

  // Feed
  'feed.followingOnly': false,
  'feed.noDoubleTapLike': true,

  // Video
  'video.enabled': true,
  'video.noAutoplay': false,
  'video.autoScroll': false,
  'video.speed': '1',
  'video.rememberVolume': true,
  'video.loop': true,

  // Focus mode
  'focus.enabled': false,
  'focus.limit': 30,
  'focus.timer': true,
  'focus.grayscale': 'never' as 'never' | 'limited' | 'always',
  'focus.reelCounter': false,

  // Declutter
  'declutter.ads': true,
  'declutter.suggested': false,
  'declutter.sidebarSuggestions': false,
  'declutter.reelsTab': false,
  'declutter.exploreTab': false,
  'declutter.threads': true,
  'declutter.storiesTray': false,
  'declutter.muteWords': '',

  // Shortcuts
  'shortcuts.enabled': true,
  'shortcuts.download': 'd',
  'shortcuts.downloadAll': 'shift+d',
  'shortcuts.zoom': 'z',
  'shortcuts.copyUrl': 'shift+c',
  'shortcuts.pip': 'p',

  // Info extras
  'info.timestamps': true,
  'info.timestampFormat': 'datetime' as 'datetime' | 'datetime24' | 'date',
  'info.contextMenu': true,
  'info.copyComment': true,
  'info.commentMedia': true,

  // Links
  'links.clean': true,
  'links.shareDomain': '',
  'links.direct': false,

  // Privacy
  'privacy.anonStories': false,
  'privacy.anonLive': false,
  'privacy.blockAnalytics': false,

  // Direct messages
  'dm.voiceDownload': false,
  'dm.export': true,
  'privacy.dmHideTyping': false,
  'privacy.dmHideSeen': false,
  'dm.keepUnsent': false,
  'dm.saveUnsentMedia': true,
  'dm.keepFor': '30',

  // Account tools
  'account.unfollowers': false,
  'account.scanDelay': 1,
  'account.scanPause': 10,
  'account.unfollowDelay': 4,
  'account.unfollowPause': 5,
};

export type Settings = typeof DEFAULTS;
export type SettingKey = keyof Settings;

type Base<K extends SettingKey> = {
  key: K;
  label: string;
  desc?: string;
  /** Sub-option: shown under this toggle and only active while it is on. */
  dependsOn?: SettingKey;
  /** Shown in the popup as a quick toggle. */
  quick?: boolean;
  /** Shorter label for the popup's tiles; `label` is used when unset. */
  short?: string;
  /** Status the user should know before turning it on. */
  badge?: 'experimental' | 'untested' | 'risky' | 'account';
  /** Why this setting has its badge, shown when the badge is hovered or focused. */
  badgeHint?: string;
};

export type SettingDef =
  /** `warning`: a risk to know about, shown in red. `note`: plain information, shown neutral. */
  | (Base<SettingKey> & { type: 'toggle'; warning?: string; note?: string })
  | (Base<SettingKey> & { type: 'select'; options: { value: string; label: string }[] })
  | (Base<SettingKey> & { type: 'text'; placeholder?: string; help?: string })
  | (Base<SettingKey> & { type: 'number'; min: number; max: number; step: number; unit?: string })
  | (Base<SettingKey> & { type: 'shortcut' });

/** Icon names map to SVG paths in the options page. */
export type SectionIcon = 'download' | 'eye' | 'feed' | 'focus' | 'play' | 'message' | 'link' | 'keyboard' | 'shield' | 'tools';

export interface Section {
  id: string;
  title: string;
  icon: SectionIcon;
  /** Everyday features vs. power tools (risky, experimental, account-level). */
  half: 'everyday' | 'power';
  /** A few words on the group's card on the settings page. */
  summary: string;
  intro?: string;
  items: SettingDef[];
}

export const SECTIONS: Section[] = [
  // ───────────── Everyday ─────────────
  {
    id: 'downloads',
    summary: 'Toolbar, stories, right-click, file names',
    title: 'Downloads',
    icon: 'download',
    half: 'everyday',
    intro: 'Hover any post, reel or story to get download actions.',
    items: [
      { type: 'toggle', key: 'download.enabled', label: 'Download toolbar on posts & reels', short: 'Download toolbar', desc: 'A small toolbar appears when you hover photos and videos.', quick: true },
      { type: 'toggle', key: 'download.showAll', label: '"Download all" for carousels', dependsOn: 'download.enabled' },
      { type: 'toggle', key: 'download.copyUrl', label: '"Copy media URL" button', dependsOn: 'download.enabled' },
      { type: 'toggle', key: 'download.copyCaption', label: '"Copy caption" button', dependsOn: 'download.enabled' },
      { type: 'toggle', key: 'download.zoom', label: '"View full size" button on photos', desc: 'Opens the photo in a viewer: wheel to zoom, drag to pan.', dependsOn: 'download.enabled' },
      { type: 'toggle', key: 'download.audio', label: 'Video or sound choice on downloads', desc: 'On videos, the download button asks: the video, or just its sound as an MP3. The MP3 is made on your computer.' },
      { type: 'toggle', key: 'stories.download', label: 'Download stories & highlights', short: 'Download stories', desc: 'The current story or the whole tray, from the story viewer.', quick: true },
      { type: 'toggle', key: 'info.contextMenu', label: 'Right-click "Download Instagram media"', desc: 'Adds an entry to the browser\'s context menu on instagram.com.' },
      {
        type: 'text',
        key: 'download.filename',
        label: 'Filename template',
        placeholder: DEFAULTS['download.filename'],
        help: 'Tokens: {user} {shortcode} {index} {id} {date} {time} {type}. Use / for folders inside Downloads. Leave empty to save straight to Downloads. The extension is added automatically.',
      },
      {
        type: 'select',
        key: 'download.mode',
        label: 'Saving several files',
        desc: 'For carousels, story trays and bulk downloads.',
        options: [
          { value: 'zip', label: 'One ZIP file' },
          { value: 'folder', label: 'Separate files' },
        ],
      },
    ],
  },
  {
    id: 'viewing',
    summary: 'HD pictures, mentions, follow badge',
    title: 'Profiles & stories',
    icon: 'eye',
    half: 'everyday',
    items: [
      { type: 'toggle', key: 'profile.hdPic', label: 'HD profile picture', short: 'HD profile pic', desc: 'Hover a profile picture to zoom it full size, download it or copy its URL.', quick: true },
      {
        type: 'toggle',
        key: 'profile.followBadge',
        label: 'Follow status badge',
        short: 'Follow badge',
        desc: `Shows "Follows you", "Doesn't follow you" or "Follow each other" next to the username. Click it to see close friends, mutes, restrict and more.`,
        quick: true,
      },
      {
        type: 'toggle',
        key: 'stories.mentions',
        label: 'Story mentions & stickers',
        desc: 'Lists who is mentioned in a story, including hidden mentions, plus hashtags, location, links and music.',
      },
      {
        type: 'toggle',
        key: 'stories.noAutoAdvance',
        label: "Don't auto-advance stories",
        desc: 'Each story stops at its end instead of jumping to the next one. Click the right side or press → to go on.',
      },
      { type: 'toggle', key: 'info.timestamps', label: 'Exact timestamps', desc: 'Replaces "3d" with the real date. Hover for the original.' },
      {
        type: 'select',
        key: 'info.timestampFormat',
        label: 'Timestamp format',
        dependsOn: 'info.timestamps',
        options: [
          { value: 'datetime', label: 'Date and time (12h)' },
          { value: 'datetime24', label: 'Date and time (24h)' },
          { value: 'date', label: 'Date only' },
        ],
      },
      { type: 'toggle', key: 'info.copyComment', label: 'Copy comment button', desc: 'A "Copy" item next to "Reply" under every comment.' },
      { type: 'toggle', key: 'info.commentMedia', label: 'Save GIFs from comments', desc: 'A "Save GIF" item under comments that are a GIF.' },
    ],
  },
  {
    id: 'feed',
    summary: 'Ads, suggestions, tabs, muting',
    title: 'Feed',
    icon: 'feed',
    half: 'everyday',
    items: [
      {
        type: 'toggle',
        key: 'feed.followingOnly',
        label: 'Following-only feed',
        short: 'Following feed',
        desc: 'Home always opens the chronological feed of accounts you follow.',
        quick: true,
      },
      { type: 'toggle', key: 'declutter.ads', label: 'Hide sponsored posts', short: 'Hide ads', desc: 'Also skips ad reels on the Reels tab.', quick: true },
      { type: 'toggle', key: 'declutter.suggested', label: 'Hide suggested posts & reels' },
      {
        type: 'text',
        key: 'declutter.muteWords',
        label: 'Mute words & accounts',
        placeholder: 'spoiler, giveaway, @someaccount',
        help: 'Hides posts in your Home feed that mention a word or come from an account. Separate entries with commas; start accounts with @. Words match whole words in the post, ignoring case. Leave empty to mute nothing.',
      },
      { type: 'toggle', key: 'declutter.sidebarSuggestions', label: 'Hide suggested accounts' },
      { type: 'toggle', key: 'declutter.storiesTray', label: 'Hide stories tray on Home' },
      { type: 'toggle', key: 'declutter.reelsTab', label: 'Hide Reels tab' },
      { type: 'toggle', key: 'declutter.exploreTab', label: 'Hide Explore tab' },
      { type: 'toggle', key: 'declutter.threads', label: 'Hide Threads banners & links' },
      { type: 'toggle', key: 'feed.noDoubleTapLike', label: 'Disable double-click like', desc: 'Double-clicking a photo or video no longer likes it.' },
    ],
  },
  {
    id: 'focus',
    summary: 'Daily limit, reel counter',
    title: 'Focus',
    icon: 'focus',
    half: 'everyday',
    intro: 'A daily time budget for the Reels feed and Explore. Your feed, messages and reels people send you stay open.',
    items: [
      {
        type: 'toggle',
        key: 'focus.enabled',
        label: 'Focus mode',
        desc: 'Once your time is used up, Reels and Explore stop until midnight. You can always add 5 more minutes.',
        quick: true,
        note: 'Time counts only while a Reels or Explore page is on screen. It is stored in this browser and shared by all Instagram tabs.',
      },
      { type: 'number', key: 'focus.limit', label: 'Daily limit', min: 5, max: 240, step: 5, unit: 'min', dependsOn: 'focus.enabled' },
      { type: 'toggle', key: 'focus.timer', label: 'Show time left', desc: 'A small timer at the bottom of Reels and Explore.', dependsOn: 'focus.enabled' },
      {
        type: 'select',
        key: 'focus.grayscale',
        label: 'Grayscale',
        desc: 'A colorless Instagram is less pulling.',
        dependsOn: 'focus.enabled',
        options: [
          { value: 'never', label: 'Off' },
          { value: 'limited', label: 'On Reels & Explore' },
          { value: 'always', label: 'Everywhere' },
        ],
      },
      {
        type: 'toggle',
        key: 'focus.reelCounter',
        label: 'Reel counter',
        desc: 'A counter on every reel you watch that goes up with each new one: how many reels you have seen today. Resets at midnight.',
        quick: true,
      },
    ],
  },
  {
    id: 'video',
    summary: 'Controls, autoplay, next reel',
    title: 'Video',
    icon: 'play',
    half: 'everyday',
    items: [
      { type: 'toggle', key: 'video.enabled', label: 'Video control bar', short: 'Video controls', desc: 'Seek bar, speed, volume, loop, picture in picture and fullscreen when you hover a video. Firefox has its own picture-in-picture button.', quick: true },
      {
        type: 'select',
        key: 'video.speed',
        label: 'Default speed',
        dependsOn: 'video.enabled',
        options: ['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2', '3'].map((v) => ({ value: v, label: `${v}×` })),
      },
      { type: 'toggle', key: 'video.rememberVolume', label: 'Remember volume', dependsOn: 'video.enabled' },
      { type: 'toggle', key: 'video.loop', label: 'Loop videos', dependsOn: 'video.enabled' },
      { type: 'toggle', key: 'video.noAutoplay', label: 'Disable autoplay', desc: "Videos wait until you click them. Stories still play." },
      { type: 'toggle', key: 'video.autoScroll', label: 'Next reel when one ends', desc: 'On the Reels tab, moves to the next reel when the one playing finishes, so you can watch hands-free. It stays put while the comments are open, and Focus mode still stops it at your daily limit.' },
    ],
  },
  {
    id: 'messages',
    summary: 'Voice messages, export, unsent and edited',
    title: 'Messages',
    icon: 'message',
    half: 'everyday',
    items: [
      { type: 'toggle', key: 'dm.voiceDownload', label: 'Download voice messages', desc: 'A download button on every voice message in your chats.' },
      {
        type: 'toggle',
        key: 'dm.export',
        label: 'Export a chat',
        desc: 'In an open chat, the tools button saves its messages as a web page, optionally with its photos and videos.',
        note: 'Saves the messages Instagram has loaded in the chat: scroll up first to include older ones. Nothing is sent anywhere.',
      },
      {
        type: 'toggle',
        key: 'dm.keepUnsent',
        label: 'Keep unsent and edited messages',
        desc: 'Remembers messages people send you. When someone unsends one, it stays in the chat with an unsent mark. When someone edits one, its earlier versions show under it. Both are listed in the popup. Stored only in this browser.',
        note:
          'Only catches messages that arrive while Instagram is open in this browser. Instagram can change its chat format at any time. Turning this off deletes the saved copies of received messages; unsent and edited messages stay until you clear them from the list.',
      },
      {
        type: 'toggle',
        key: 'dm.saveUnsentMedia',
        label: 'Save attachments of unsent messages',
        desc: 'When someone unsends a photo, video or voice message, saves the file to DMs/Unsent right away, before its link expires.',
        dependsOn: 'dm.keepUnsent',
      },
      {
        type: 'select',
        key: 'dm.keepFor',
        label: 'Remember received messages for',
        desc: 'How far back an unsend or edit can still be caught, up to the last 2,000 messages of each chat. Unsent and edited messages themselves are kept until you clear them.',
        dependsOn: 'dm.keepUnsent',
        options: [
          { value: '1', label: '1 day' },
          { value: '7', label: '7 days' },
          { value: '30', label: '30 days' },
          { value: '365', label: '1 year' },
          { value: '0', label: 'Forever' },
        ],
      },
    ],
  },
  {
    id: 'links',
    summary: 'Clean share links, redirects',
    title: 'Links',
    icon: 'link',
    half: 'everyday',
    items: [
      { type: 'toggle', key: 'links.clean', label: 'Clean share links', desc: '"Copy link" gives you the link without utm_source, stkn or igsh tracking.' },
      {
        type: 'text',
        key: 'links.shareDomain',
        label: 'Share domain',
        placeholder: 'instagram.com',
        help: 'Optional. Replace instagram.com in copied links, e.g. kkinstagram.com for previews in Discord or Telegram.',
        dependsOn: 'links.clean',
      },
      { type: 'toggle', key: 'links.direct', label: 'Open links directly', desc: "Outbound links skip Instagram's l.instagram.com redirect page. That page is also where Instagram warns about harmful links, so you won't see those warnings." },
    ],
  },
  {
    id: 'shortcuts',
    summary: 'Download, zoom, picture in picture',
    title: 'Keyboard shortcuts',
    icon: 'keyboard',
    half: 'everyday',
    intro: 'Act on the media under your mouse, or the most visible post. Ignored while you type.',
    items: [
      { type: 'toggle', key: 'shortcuts.enabled', label: 'Keyboard shortcuts', short: 'Shortcuts', quick: true },
      { type: 'shortcut', key: 'shortcuts.download', label: 'Download current media', dependsOn: 'shortcuts.enabled' },
      { type: 'shortcut', key: 'shortcuts.downloadAll', label: 'Download all', dependsOn: 'shortcuts.enabled' },
      { type: 'shortcut', key: 'shortcuts.zoom', label: 'Zoom photo or profile picture', dependsOn: 'shortcuts.enabled' },
      { type: 'shortcut', key: 'shortcuts.copyUrl', label: 'Copy media URL', dependsOn: 'shortcuts.enabled' },
      { type: 'shortcut', key: 'shortcuts.pip', label: 'Picture in picture', desc: 'For the video under the mouse. Needs Video controls; not in Firefox.', dependsOn: 'shortcuts.enabled' },
    ],
  },

  // ───────────── Power tools ─────────────
  {
    id: 'privacy',
    summary: 'Anonymous stories, hide "Seen"',
    title: 'Privacy',
    icon: 'shield',
    half: 'power',
    items: [
      {
        type: 'toggle',
        key: 'privacy.anonStories',
        label: 'Anonymous story viewing',
        short: 'Anonymous stories',
        desc: "Blocks the \"seen\" request, so you don't appear in a story's viewer list.",
        quick: true,
        badge: 'account',
        badgeHint: "Instagram's servers can see that you watch stories without marking them seen, which its own app never does. If that looks unusual, Instagram may ask you to confirm it's you.",
        warning: "Instagram can see that you load stories without ever marking them seen. That mismatch may get your account flagged or sent to a verification check.",
      },
      {
        type: 'toggle',
        key: 'privacy.anonLive',
        label: 'Anonymous live viewing',
        desc: "Watch live videos without joining the viewer list. The viewer count still updates.",
        badge: 'account',
        badgeHint: "Watching a live without joining it means sending requests Instagram's own app never sends. Of the privacy tools, it's the easiest for Instagram to notice.",
        warning: "Replaces the live heartbeat with repeated info lookups, a pattern no official client makes. Highest flag risk of the privacy tools. Also not tested yet: check with a friend before relying on it.",
      },
      {
        type: 'toggle',
        key: 'privacy.dmHideTyping',
        label: 'Hide typing indicator',
        desc: 'The other person won\'t see "typing…" while you write.',
        warning: 'Instagram can see your messages arrive without any typing before them. Low risk, but not invisible.',
      },
      {
        type: 'toggle',
        key: 'privacy.dmHideSeen',
        label: 'Hide "Seen" in messages',
        desc: "Opening a chat doesn't mark it as read for the other person. Sending still works.",
        badge: 'account',
        badgeHint: "Instagram's servers can see that you open chats without ever sending a read receipt. If that looks unusual, Instagram may ask you to confirm it's you.",
        warning: "Instagram can see you read messages without ever sending a read receipt. That mismatch may get your account flagged or sent to a verification check.",
      },
      {
        type: 'toggle',
        key: 'privacy.blockAnalytics',
        label: 'Block analytics',
        desc: "Blocks Instagram's event-logging requests. Some analytics travel over its live connection and can't be blocked.",
        badge: 'account',
        badgeHint: "Instagram expects every browser to send its usage logs. A session that never sends any looks different from a normal one.",
        warning: "Instagram can see that your browser never sends its usage logs, which makes your session look unlike a normal one. Leave this off to stay out of sight.",
      },
    ],
  },
  {
    id: 'account',
    summary: 'Bulk download, top posts, unfollowers',
    title: 'Account tools',
    icon: 'tools',
    half: 'power',
    intro: 'These read a lot of data from Instagram. Heavy use can get your account temporarily rate-limited.',
    items: [
      {
        type: 'toggle',
        key: 'bulk.enabled',
        label: 'Bulk download profile posts',
        desc: 'A button on profiles that downloads the latest posts, or saves just a list of them (CSV).',
        badge: 'risky',
        badgeHint: 'Downloading many posts means many requests in a short time. If there are too many, Instagram pauses your requests for a while. It ends by itself, and the waits below keep you under the limit.',
        warning: 'Many requests in a short time can get your account temporarily rate-limited. Keep the delays reasonable.',
      },
      { type: 'number', key: 'bulk.delayMin', label: 'Shortest wait between requests', min: 0.5, max: 30, step: 0.5, unit: 's', dependsOn: 'bulk.enabled' },
      { type: 'number', key: 'bulk.delayMax', label: 'Longest wait between requests', min: 1, max: 60, step: 0.5, unit: 's', dependsOn: 'bulk.enabled' },
      {
        type: 'toggle',
        key: 'profile.topPosts',
        label: 'Top posts',
        desc: "A button on profiles that shows the posts or reels the profile already loaded, sorted by likes, comments or views. It sends no request until you press Load more, which loads up to 200 at a time, spaced with the bulk download waits above. Instagram's own grid can't be reordered: it only keeps the rows on screen.",
      },
      {
        type: 'toggle',
        key: 'saved.enabled',
        label: 'Download saved posts',
        desc: 'A button on your Saved tab that downloads your saved posts or one collection, or saves just a list of them (CSV).',
        badge: 'risky',
        badgeHint: 'Downloading many posts means many requests in a short time. If there are too many, Instagram pauses your requests for a while. It ends by itself, and the waits below keep you under the limit.',
        warning: 'Many requests in a short time can get your account temporarily rate-limited. Keep the delays reasonable.',
      },
      { type: 'number', key: 'saved.delayMin', label: 'Shortest wait between requests', min: 0.5, max: 30, step: 0.5, unit: 's', dependsOn: 'saved.enabled' },
      { type: 'number', key: 'saved.delayMax', label: 'Longest wait between requests', min: 1, max: 60, step: 0.5, unit: 's', dependsOn: 'saved.enabled' },
      {
        type: 'toggle',
        key: 'account.unfollowers',
        label: 'Unfollowers checker',
        desc: "Who doesn't follow you back, who unfollowed you since your last scan, CSV export, and unfollowing the accounts you pick. Open it from the popup or your profile.",
        badge: 'risky',
        badgeHint: 'Reading whole follower lists takes many requests, and Instagram limits how fast that can happen. If it hits the limit, Instagram pauses your requests for a while. It ends by itself.',
        warning: "Reads your full follower lists page by page, the pattern of unfollower apps that Instagram watches for and rate-limits. Large accounts take a while; don't lower the delays.",
      },
      { type: 'number', key: 'account.scanDelay', label: 'Wait between pages', desc: 'Up to 30% more and a random 0.3 to 1 s are added on top.', min: 0.5, max: 30, step: 0.5, unit: 's', dependsOn: 'account.unfollowers' },
      { type: 'number', key: 'account.scanPause', label: 'Safety pause every 15 pages', desc: 'Give or take 5 s.', min: 5, max: 120, step: 1, unit: 's', dependsOn: 'account.unfollowers' },
      { type: 'number', key: 'account.unfollowDelay', label: 'Wait between unfollows', desc: 'Up to 20% more is added on top.', min: 3, max: 60, step: 0.5, unit: 's', dependsOn: 'account.unfollowers' },
      { type: 'number', key: 'account.unfollowPause', label: 'Safety pause every 5 unfollows', min: 1, max: 60, step: 1, unit: 'min', dependsOn: 'account.unfollowers' },
    ],
  },
];

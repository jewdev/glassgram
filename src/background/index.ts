import { HEALTH_TAB_KEY } from '../shared/health';
import type { DownloadResult, Message } from '../shared/messages';
import { loadSettings, onSettingsChanged } from '../shared/settings';
import { UNSENT_PREFIX, UNSENT_SEEN_KEY } from '../shared/slide';
import type { Settings } from '../shared/settings-schema';
import { findIgTab, IG_URL, tabLoaded } from '../shared/tabs';
import type { DownloadJob } from '../shared/types';
import { availableUpdate, compareVersions, loadUpdateState, onUpdateStateChanged, parseReleases, patchUpdateState, RELEASES_API, type UpdateState } from '../shared/updates';

// ---------------- download queue ----------------
const MAX_CONCURRENT = 3;
// Chrome stops an idle worker after ~30s, even mid bulk download, so the queue is kept in session
// storage and picked up again when the next download event wakes the worker.
const QUEUE_KEY = 'ige.downloadQueue';
let queue: DownloadJob[] = [];
const active = new Set<number>();
/**
 * Blob-URL downloads (ZIP parts) → cleanup once finished. Saved too: the offscreen document holding
 * the blobs stays open until they're done, even if the worker restarts in between.
 */
const blobDownloads = new Map<number, () => void>();
let pumping = false;

/**
 * Chrome's worker has no DOM, so ZIP and MP3 jobs run in an offscreen document. Firefox has no
 * offscreen API, but its background is a page with a DOM: it runs them itself. The MODE check lets
 * the Firefox build drop the offscreen code; tests take the runtime check.
 */
const IN_PAGE = import.meta.env.MODE === 'firefox' || typeof chrome.offscreen === 'undefined';

const ready = (async () => {
  try {
    const saved = (await chrome.storage.session.get(QUEUE_KEY))[QUEUE_KEY] as { queue: DownloadJob[]; active: number[]; blobs?: number[] } | undefined;
    if (!saved) return;
    queue = [...saved.queue, ...queue];
    const inProgress = async (id: number) => (await chrome.downloads.search({ id }))[0]?.state === 'in_progress';
    for (const id of saved.active) if (await inProgress(id)) active.add(id);
    // Their blob URLs died with the old worker's memory; closing the document frees them.
    for (const id of saved.blobs ?? []) if (await inProgress(id)) blobDownloads.set(id, () => {});
  } catch (e) {
    console.warn('[IGE] download queue restore failed', e);
  }
})();

function persist() {
  chrome.storage.session
    .set({ [QUEUE_KEY]: { queue, active: [...active], blobs: [...blobDownloads.keys()] } })
    .catch((e) => console.warn('[IGE] download queue save failed', e));
}

async function pump() {
  await ready;
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length && active.size < MAX_CONCURRENT) {
      const job = queue.shift()!;
      let blob = '';
      try {
        // Firefox's downloads API refuses data: URLs (the unsent-messages export); a blob URL works.
        if (IN_PAGE && job.url.startsWith('data:')) blob = URL.createObjectURL(await (await fetch(job.url)).blob());
        const id = await chrome.downloads.download({ url: blob || job.url, filename: job.filename, conflictAction: 'uniquify' });
        if (id !== undefined) active.add(id);
        if (id !== undefined && blob) blobDownloads.set(id, () => URL.revokeObjectURL(blob));
      } catch (e) {
        if (blob) URL.revokeObjectURL(blob);
        console.warn('[IGE] download failed', job.filename, e);
      }
      persist();
    }
  } finally {
    pumping = false;
  }
}

chrome.downloads.onChanged.addListener(async (delta) => {
  const state = delta.state?.current;
  if (state !== 'complete' && state !== 'interrupted') return;
  await ready;
  const cleanup = blobDownloads.get(delta.id);
  if (cleanup) {
    cleanup();
    blobDownloads.delete(delta.id);
    persist();
    closeOffscreenIfIdle();
  }
  if (active.delete(delta.id)) persist();
  pump();
});

ready.then(pump);
// A document left open by a worker that stopped mid-ZIP holds blobs nobody will download.
ready.then(closeOffscreenIfIdle);

// ---------------- ZIP and MP3: offscreen document (Chrome) or this page (Firefox) ----------------
const OFFSCREEN_URL = 'src/offscreen/offscreen.html';
let offscreenCreating: Promise<void> | null = null;
let offscreenClosing: Promise<void> | null = null;

const offscreenOpen = async () => !IN_PAGE && (await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] })).length > 0;

async function ensureOffscreen() {
  await offscreenClosing;
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] });
  if (contexts.length) return;
  // Two ZIP requests at once must share one creation: a second createDocument throws.
  offscreenCreating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.BLOBS],
      justification: "Bundle downloaded Instagram media into a ZIP file, or save a video's sound as MP3",
    })
    .finally(() => (offscreenCreating = null));
  await offscreenCreating;
}

type ZipReply = { ok: true; urls: string[]; count: number } | { ok: false; error: string };
type Mp3Reply = { ok: true; url: string } | { ok: false; error: string };

const fail = (e: any) => ({ ok: false as const, error: String(e?.message ?? e) });
const pageJobs = () => import('../offscreen/jobs');

/** Where ZIP and MP3 jobs run, and where their blob URLs live. */
const blobJobs = IN_PAGE
  ? {
      zip: (jobs: DownloadJob[], jobId: string): Promise<ZipReply> =>
        pageJobs()
          .then((m) => m.buildZip(jobs, jobId, undefined, (done, total) => forwardProgress(jobId, done, total)))
          .then((r) => ({ ok: true as const, ...r }), fail),
      mp3: (url: string, jobId: string): Promise<Mp3Reply> =>
        pageJobs()
          .then((m) => m.buildMp3(url, jobId))
          .then((u) => ({ ok: true as const, url: u }), fail),
      cancel: (jobId: string) => void pageJobs().then((m) => m.cancelJob(jobId)),
      revoke: (url: string) => URL.revokeObjectURL(url),
    }
  : {
      zip: async (jobs: DownloadJob[], jobId: string): Promise<ZipReply> => {
        await ensureOffscreen();
        return (await chrome.runtime.sendMessage({ type: 'offscreen:zip', target: 'offscreen', jobs, jobId } satisfies Message)) as ZipReply;
      },
      mp3: async (url: string, jobId: string): Promise<Mp3Reply> => {
        await ensureOffscreen();
        return (await chrome.runtime.sendMessage({ type: 'offscreen:mp3', target: 'offscreen', url, jobId } satisfies Message)) as Mp3Reply;
      },
      cancel: (jobId: string) => void chrome.runtime.sendMessage({ type: 'offscreen:cancel', target: 'offscreen', jobId } satisfies Message).catch(() => {}),
      revoke: (url: string) => void chrome.runtime.sendMessage({ type: 'offscreen:revoke', target: 'offscreen', url } satisfies Message).catch(() => {}),
    };

const revoke = (url: string) => blobJobs.revoke(url);

/** user_posts.zip → user_posts_part2.zip */
function partName(zipName: string, i: number, parts: number) {
  if (parts < 2) return zipName;
  const dot = zipName.toLowerCase().endsWith('.zip') ? zipName.length - 4 : zipName.length;
  return `${zipName.slice(0, dot)}_part${i + 1}${zipName.slice(dot)}`;
}

/** ZIPs being built: the tab that asked (for progress and Cancel), and whether it cancelled. */
const zipJobs = new Map<string, { tabId?: number; cancelled: boolean }>();
function forwardProgress(jobId: string, done: number, total: number) {
  const tabId = zipJobs.get(jobId)?.tabId;
  if (tabId !== undefined) chrome.tabs.sendMessage(tabId, { type: 'zipProgress', done, total } satisfies Message).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg: Message) => {
  if (msg.type === 'zipProgress' && msg.jobId) forwardProgress(msg.jobId, msg.done, msg.total);
  return false;
});

function cancelZips(tabId: number | undefined) {
  for (const [jobId, job] of zipJobs) {
    if (job.tabId !== tabId || job.cancelled) continue;
    job.cancelled = true;
    blobJobs.cancel(jobId);
  }
}

/** The offscreen document keeps every ZIP part in memory; close it once nothing needs them. */
async function closeOffscreenIfIdle() {
  const idle = () => !zipJobs.size && !blobDownloads.size && !offscreenCreating && !offscreenClosing;
  if (!idle() || !(await offscreenOpen()) || !idle()) return;
  offscreenClosing = chrome.offscreen
    .closeDocument()
    .catch(() => {})
    .finally(() => (offscreenClosing = null));
}

async function zipAndDownload(jobs: DownloadJob[], zipName: string, tabId?: number): Promise<DownloadResult> {
  const jobId = crypto.randomUUID();
  const job = { tabId, cancelled: false };
  zipJobs.set(jobId, job); // before the document exists, so it isn't closed under this job
  try {
    const res = await blobJobs.zip(jobs, jobId);
    if (!res?.ok) return { ok: false, error: res?.error ?? 'ZIP failed' };
    if (job.cancelled) {
      res.urls.forEach(revoke); // finished before the cancel reached it
      return { ok: false, error: 'Cancelled' };
    }
    for (const [i, url] of res.urls.entries()) {
      try {
        const id = await chrome.downloads.download({ url, filename: partName(zipName, i, res.urls.length), conflictAction: 'uniquify' });
        blobDownloads.set(id, () => revoke(url));
      } catch (e) {
        res.urls.slice(i).forEach(revoke); // never handed to Chrome, so nothing else frees them
        throw e;
      }
    }
    persist();
    return { ok: true, count: res.count };
  } finally {
    zipJobs.delete(jobId);
    closeOffscreenIfIdle();
  }
}

/** A video's sound as MP3: the offscreen document decodes and encodes it, then it's downloaded like a ZIP part. */
async function mp3AndDownload(job: DownloadJob, tabId?: number): Promise<DownloadResult> {
  const jobId = crypto.randomUUID();
  const entry = { tabId, cancelled: false };
  zipJobs.set(jobId, entry); // tracked with the ZIPs: same Cancel, and the document stays open for it
  try {
    const res = await blobJobs.mp3(job.url, jobId);
    if (!res?.ok) return { ok: false, error: res?.error ?? 'MP3 failed' };
    if (entry.cancelled) {
      revoke(res.url);
      return { ok: false, error: 'Cancelled' };
    }
    try {
      const id = await chrome.downloads.download({ url: res.url, filename: job.filename, conflictAction: 'uniquify' });
      blobDownloads.set(id, () => revoke(res.url));
    } catch (e) {
      revoke(res.url);
      throw e;
    }
    persist();
    return { ok: true, count: 1 };
  } finally {
    zipJobs.delete(jobId);
    closeOffscreenIfIdle();
  }
}

// ---------------- messages ----------------
// Job URLs come from content scripts, and some from attributes any script on the page can set
// (data-ige-voice-url). Only Instagram's media hosts get fetched or downloaded, plus the files
// Glassgram builds itself: the unsent-messages JSON and the chat export page. Those must be saved
// under their own extension, and the page may hold no script, so a page-set URL can't plant one.
const MEDIA_HOSTS = ['cdninstagram.com', 'fbcdn.net', 'fbsbx.com'];

function allowedFile(job: DownloadJob): boolean {
  if (job.url.startsWith('data:application/json')) return job.filename.endsWith('.json');
  if (!job.url.startsWith('data:text/html') || !job.filename.endsWith('.html')) return false;
  try {
    return !/<script/i.test(decodeURIComponent(job.url));
  } catch {
    return false;
  }
}

function allowedUrl(job: DownloadJob, allowFiles: boolean): boolean {
  const url = job.url;
  if (url.startsWith('data:')) return allowFiles && allowedFile(job);
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && MEDIA_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function blockedJob(jobs: DownloadJob[], allowFiles: boolean): DownloadJob | undefined {
  return jobs.find((j) => !allowedUrl(j, allowFiles));
}

const onceTaken = new Set<string>();

const BLOCKED: DownloadResult ={ ok: false, error: 'Glassgram only downloads from Instagram.' };

chrome.runtime.onMessage.addListener((msg: Message, sender, reply) => {
  if ('target' in msg) return false; // meant for the offscreen document
  const blocked =
    ((msg.type === 'download' || msg.type === 'zip') && blockedJob(msg.jobs, msg.type === 'download')) ||
    (msg.type === 'mp3' && blockedJob([msg.job], false));
  if (blocked) {
    console.warn('[IGE] blocked download from', blocked.url.slice(0, 100));
    reply(BLOCKED);
    return false;
  }
  if (msg.type === 'download') {
    // shortcut: forgotten when the worker restarts, fine for tabs that report the same unsend seconds apart.
    const jobs = msg.jobs.filter((j) => !j.once || (!onceTaken.has(j.filename) && onceTaken.add(j.filename)));
    // After the restore, so these jobs are added to the saved queue rather than racing it.
    ready.then(() => {
      queue.push(...jobs);
      persist();
      pump();
    });
    reply({ ok: true, count: jobs.length } satisfies DownloadResult);
    return false;
  }
  if (msg.type === 'cancelZip') {
    cancelZips(sender.tab?.id);
    return false;
  }
  if (msg.type === 'zip') {
    zipAndDownload(msg.jobs, msg.zipName, sender.tab?.id)
      .then(reply)
      .catch((e) => reply({ ok: false, error: String(e?.message ?? e) } satisfies DownloadResult));
    return true; // async reply
  }
  if (msg.type === 'mp3') {
    mp3AndDownload(msg.job, sender.tab?.id)
      .then(reply)
      .catch((e) => reply({ ok: false, error: String(e?.message ?? e) } satisfies DownloadResult));
    return true;
  }
  if (msg.type === 'openOnInstagram') {
    openOnInstagram(msg.panel).catch((e) => console.warn('[IGE] open panel', e));
    return false;
  }
  if (msg.type === 'ping') {
    reply({ ok: true });
    return false;
  }
  if (msg.type === 'isHealthTab') {
    // The settings page stores the tab it opened for the health check (src/options/health.ts).
    chrome.storage.session
      .get(HEALTH_TAB_KEY)
      .then((r) => reply(sender.tab?.id !== undefined && r[HEALTH_TAB_KEY] === sender.tab.id))
      .catch(() => reply(false));
    return true;
  }
  if (msg.type === 'checkUpdates') {
    checkForUpdates().then(reply);
    return true;
  }
  return false;
});

// ---------------- popup tools: open a panel on Instagram ----------------
// The popup closes as soon as another tab takes focus, so the worker does the waiting: find or open an
// Instagram tab, then ask its content script for the panel until it answers.
const PANEL_TRIES = 15;
const PANEL_RETRY_MS = 300;

async function showPanel(tabId: number, panel: Message): Promise<boolean> {
  for (let i = 0; i < PANEL_TRIES; i++) {
    try {
      await chrome.tabs.sendMessage(tabId, panel);
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, PANEL_RETRY_MS)); // content script not listening yet
    }
  }
  return false;
}

async function openOnInstagram(panel: 'openUnfollowers' | 'openUnsent' | 'openLinksDownload') {
  const msg = { type: panel } satisfies Message;
  let tab = await findIgTab();
  if (tab?.id === undefined) {
    tab = await chrome.tabs.create({ url: IG_URL });
    if (tab.id === undefined) return;
    await tabLoaded(tab.id);
    await showPanel(tab.id, msg);
    return;
  }
  await chrome.tabs.update(tab.id, { active: true });
  if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  if (await showPanel(tab.id, msg)) return;
  // A tab opened before Glassgram was reloaded has no content script: reload it once.
  await chrome.tabs.reload(tab.id);
  await tabLoaded(tab.id);
  await showPanel(tab.id, msg);
}

// ---------------- update check (GitHub Releases) ----------------
const UPDATE_ALARM = 'update-check';
const CHECK_EVERY_MIN = 12 * 60;
const CURRENT_VERSION = chrome.runtime.getManifest().version;

async function checkForUpdates(): Promise<UpdateState> {
  try {
    const res = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!res.ok) {
      throw new Error(res.status === 403 || res.status === 429 ? 'GitHub is limiting update checks. Try again in an hour.' : `GitHub answered with an error (${res.status}).`);
    }
    return await patchUpdateState({ releases: parseReleases(await res.json()), checkedAt: Date.now(), error: undefined });
  } catch (e) {
    const error = e instanceof TypeError ? "Couldn't reach GitHub. Check your connection." : (e as Error).message;
    return await patchUpdateState({ checkedAt: Date.now(), error });
  }
}

let updateState: UpdateState | undefined;
/** Messages unsent since the full unsent list was last opened. */
let newUnsent = 0;
let keepUnsent: boolean | undefined;

/** The icon shows new unsent messages first, then an available update. */
function syncBadge() {
  const update = updateState && availableUpdate(updateState, CURRENT_VERSION);
  const titles = [
    newUnsent && `${newUnsent} new unsent message${newUnsent > 1 ? 's' : ''}`,
    update && `v${update.version} is available`,
  ].filter(Boolean);
  chrome.action.setBadgeText({ text: newUnsent ? (newUnsent > 99 ? '99+' : String(newUnsent)) : update ? 'NEW' : '' });
  chrome.action.setTitle({ title: titles.length ? `Glassgram: ${titles.join(' · ')}` : 'Glassgram' });
  if (newUnsent || update) {
    chrome.action.setBadgeBackgroundColor({ color: newUnsent ? '#ff3040' : '#4b48e0' });
    chrome.action.setBadgeTextColor({ color: '#ffffff' });
  }
}

async function countNewUnsent() {
  let n = 0;
  // Read here, not only in applySettings: a restarted worker doesn't get that call.
  if ((await loadSettings())['dm.keepUnsent']) {
    // getKeys() needs Chrome 130; older builds read everything once.
    const keys = (await (chrome.storage.local.getKeys?.() ?? chrome.storage.local.get(null).then(Object.keys))).filter((k) => k.startsWith(UNSENT_PREFIX));
    const r = await chrome.storage.local.get([...keys, UNSENT_SEEN_KEY]);
    const seen = Number(r[UNSENT_SEEN_KEY]) || 0;
    for (const k of keys) if (((r[k] as { unsentAt?: number } | undefined)?.unsentAt ?? 0) > seen) n++;
  }
  if (n !== newUnsent) {
    newUnsent = n;
    syncBadge();
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.keys(changes).some((k) => k === UNSENT_SEEN_KEY || k.startsWith(UNSENT_PREFIX))) countNewUnsent();
});

async function syncUpdateAlarm(s: Settings) {
  if (!s['updates.check']) {
    await chrome.alarms.clear(UPDATE_ALARM);
    return;
  }
  // A short first delay so a fresh install or re-enable checks soon, then twice a day.
  if (!(await chrome.alarms.get(UPDATE_ALARM))) chrome.alarms.create(UPDATE_ALARM, { delayInMinutes: 1, periodInMinutes: CHECK_EVERY_MIN });
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === UPDATE_ALARM) checkForUpdates();
});
const setUpdateState = (s: UpdateState) => {
  updateState = s;
  syncBadge();
};
onUpdateStateChanged(setUpdateState);
loadUpdateState().then(setUpdateState);
countNewUnsent();

// ---------------- context menu ----------------
const MENU_ID = 'ige-download';

function syncContextMenu(s: Settings) {
  chrome.contextMenus.removeAll(() => {
    if (!s['info.contextMenu']) return;
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'Download Instagram media',
      contexts: ['page', 'image', 'video', 'link'],
      documentUrlPatterns: ['https://www.instagram.com/*'],
    });
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID && tab?.id !== undefined) {
    chrome.tabs.sendMessage(tab.id, { type: 'contextDownload' } satisfies Message).catch(() => {});
  }
});

// ---------------- anonymous stories: backup network rule for the REST endpoint ----------------
const DNR_RULE_ID = 1;
const ANALYTICS_RULE_IDS = [2, 3];
// String values, not chrome.declarativeNetRequest.RuleActionType and friends: Firefox doesn't have
// those enum objects.
type Dnr = typeof chrome.declarativeNetRequest;
const BLOCK = 'block' as Dnr['RuleActionType']['BLOCK'];
const MODIFY_HEADERS = 'modifyHeaders' as Dnr['RuleActionType']['MODIFY_HEADERS'];
const REMOVE = 'remove' as Dnr['HeaderOperation']['REMOVE'];
const SET = 'set' as Dnr['HeaderOperation']['SET'];
const XHR = 'xmlhttprequest' as Dnr['ResourceType']['XMLHTTPREQUEST'];
const PING = 'ping' as Dnr['ResourceType']['PING'];
const OTHER = 'other' as Dnr['ResourceType']['OTHER'];
const BEACON_TYPES = [XHR, PING, OTHER];

function analyticsRules(): chrome.declarativeNetRequest.Rule[] {
  return [
    {
      id: ANALYTICS_RULE_IDS[0],
      priority: 1,
      action: { type: BLOCK },
      condition: { regexFilter: '^https://www\\.instagram\\.com/(ajax/bz|ajax/qm/|logging/)', resourceTypes: BEACON_TYPES },
    },
    {
      id: ANALYTICS_RULE_IDS[1],
      priority: 1,
      action: { type: BLOCK },
      condition: { regexFilter: '^https://graph\\.instagram\\.com/logging_client_events', resourceTypes: BEACON_TYPES },
    },
  ];
}

// ---------------- downloads: look like the page fetching its own media ----------------
// Media we download (offscreen fetch, chrome.downloads) leaves from the extension, not from a tab:
// without this the CDN sees `Origin: chrome-extension://<id>` (moz-extension:// in Firefox) and no Referer.
const CDN_RULE_ID = 4;
const NO_TAB = -1; // chrome.tabs.TAB_ID_NONE

const cdnRule = (): chrome.declarativeNetRequest.Rule => ({
  id: CDN_RULE_ID,
  priority: 1,
  action: {
    type: MODIFY_HEADERS,
    requestHeaders: [
      { header: 'origin', operation: REMOVE },
      { header: 'referer', operation: SET, value: 'https://www.instagram.com/' },
    ],
  },
  condition: { tabIds: [NO_TAB], requestDomains: ['cdninstagram.com', 'fbcdn.net'], resourceTypes: [XHR, OTHER] },
});

async function syncDnr(s: Settings) {
  // On its own: a browser that refuses it must not lose the rules below.
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [CDN_RULE_ID], addRules: [cdnRule()] }).catch((e) => console.warn('[IGE] CDN rule', e));
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: ANALYTICS_RULE_IDS,
    addRules: s['privacy.blockAnalytics'] ? analyticsRules() : [],
  });
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [DNR_RULE_ID],
    addRules: s['privacy.anonStories']
      ? [
          {
            id: DNR_RULE_ID,
            priority: 1,
            action: { type: BLOCK },
            condition: {
              regexFilter: '^https://(www\\.|i\\.)?instagram\\.com/api/v[12]/(stories/reel/seen|media/seen)',
              resourceTypes: [XHR, OTHER],
            },
          },
        ]
      : [],
  });
}

// Settings change for every toggle and keystroke on the settings page; only redo the menu, the
// network rules and the alarm when a setting they read changed. In memory only: a restarted worker
// applies everything again.
let lastMenu: boolean | undefined;
let lastDnr = '';
let lastAlarm: boolean | undefined;

function applySettings(s: Settings) {
  if (s['dm.keepUnsent'] !== keepUnsent) {
    keepUnsent = s['dm.keepUnsent'];
    countNewUnsent();
  }
  if (s['info.contextMenu'] !== lastMenu) {
    lastMenu = s['info.contextMenu'];
    syncContextMenu(s);
  }
  const dnr = `${s['privacy.blockAnalytics']}|${s['privacy.anonStories']}`;
  if (dnr !== lastDnr) {
    lastDnr = dnr;
    syncDnr(s).catch((e) => {
      lastDnr = ''; // try again on the next change
      console.warn('[IGE] DNR', e);
    });
  }
  if (s['updates.check'] !== lastAlarm) {
    lastAlarm = s['updates.check'];
    syncUpdateAlarm(s).catch((e) => {
      lastAlarm = undefined;
      console.warn('[IGE] update alarm', e);
    });
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  applySettings(await loadSettings());
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
  // A real version change (not a reload of the same build): remember it for the "What's new" card.
  if (details.reason === 'update' && details.previousVersion && details.previousVersion !== CURRENT_VERSION) {
    await patchUpdateState({ updatedFrom: details.previousVersion, skipped: undefined });
    checkForUpdates(); // fetch notes for the version just installed
  }
  if (details.reason === 'update') await confirmOneClickInstall();
});

/** After "Update now" reloads the extension: reopen settings on the result, or say why it didn't take. */
async function confirmOneClickInstall() {
  const { installing } = await loadUpdateState();
  if (!installing) return;
  const ok = compareVersions(CURRENT_VERSION, installing) >= 0;
  await patchUpdateState({
    installing: undefined,
    installError: ok ? undefined : `Glassgram reloaded but is still on ${CURRENT_VERSION}. The folder you picked may not be the one it's loaded from. Use another folder and try again.`,
  });
  chrome.runtime.openOptionsPage();
}
chrome.runtime.onStartup.addListener(async () => applySettings(await loadSettings()));
onSettingsChanged(applySettings);

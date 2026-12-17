import { send, type DownloadResult } from '../../shared/messages';
import { EDITED_PREFIX, UNSENT_PREFIX, UNSENT_SEEN_KEY, type DmEvent, type DmMessage } from '../../shared/slide';
import { myUserId } from '../core/api';
import { bridgeSafe, onFound, onPage, requestScan } from '../core/bridge';
import { inRootFolder } from '../core/download';
import { renderFilename } from '../core/filename';
import { extFromUrl } from '../core/media';
import { onDomChange } from '../core/observer';
import { getSettings } from '../core/state';
import { h, icon, shadowHost } from '../ui/dom';
import { openModal } from '../ui/modal';
import { toast } from '../ui/toast';
import { chatKey } from './dm-export';
import { chatHeaderButtons, HEADER_BTN_CSS } from './profile-tools';
import type { Feature } from './types';

// While dm.keepUnsent is on, the page script forwards decoded DM events, and points us at chat
// lists and their rows (message id, time, chat) when we ask it to scan.

// Storage layout (chrome.storage.local, private to the extension):
//   ige.dm.u.<id>       one unsent message, kept until you clear them
//   ige.dm.e.<id>       one edited message with its earlier texts, kept until you clear them
//   ige.dm.t.<thread>   recent messages of one chat, so a later unsend can be matched
// Unsent messages get a key each so two Instagram tabs never write over each other's.
const THREAD_PREFIX = 'ige.dm.t.';
const OLD_UNSENT_KEY = 'ige.dm.unsent';
const LEGACY_KEY = 'ige.dmArchive';
/** Per-chat cap, also when recent messages are kept forever. */
const MAX_PER_THREAD = 2000;
const SAVE_DELAY = 1000;

export interface ArchivedMessage extends DmMessage {
  /** When the sender unsent it. */
  unsentAt?: number;
  /** Its attachments were sent to the download queue. */
  mediaSaved?: boolean;
  /** The id in the chat's link, which differs from `thread`. */
  chat?: string;
  /** Earlier texts, oldest first, each with when it was replaced. */
  edits?: { text: string; at: number }[];
}

type Shard = Record<string, ArchivedMessage>;

let unsent: Shard | null = null;
/** Loaded together with `unsent`. */
let edited: Shard = {};
// Promises, not values: two event batches arriving together must share one load, or the
// second copy replaces the first and the messages written into it are lost.
let unsentLoad: Promise<Shard> | null = null;
const shards = new Map<string, Shard>();
const shardLoads = new Map<string, Promise<Shard>>();
const dirtyThreads = new Set<string>();
const dirtyUnsent = new Set<string>(); // message ids
const dirtyEdited = new Set<string>(); // message ids: written if in `edited`, else removed
let saveTimer: number | undefined;
let saving: Promise<void> = Promise.resolve();

async function keysWith(prefix: string): Promise<string[]> {
  // getKeys() needs Chrome 130; older builds fall back to reading everything.
  const keys = await (chrome.storage.local.getKeys?.() ?? chrome.storage.local.get(null).then(Object.keys));
  return keys.filter((k) => k.startsWith(prefix));
}

/** Other tabs add and clear unsent and edited messages too; keep this tab's copy in step. */
function onStorageChanged(changes: Record<string, chrome.storage.StorageChange>, area: string) {
  if (area !== 'local' || !unsent) return;
  let changed = false;
  for (const [key, { newValue }] of Object.entries(changes)) {
    const [map, prefix] = key.startsWith(UNSENT_PREFIX) ? [unsent, UNSENT_PREFIX] : key.startsWith(EDITED_PREFIX) ? [edited, EDITED_PREFIX] : [];
    if (!map || !prefix) continue;
    const id = key.slice(prefix.length);
    if (newValue) map[id] = newValue as ArchivedMessage;
    else delete map[id];
    changed = true;
  }
  if (changed) renderGhosts();
}

function loadUnsent(): Promise<Shard> {
  unsentLoad ??= (async () => {
    const keys = await keysWith(UNSENT_PREFIX);
    const editedKeys = await keysWith(EDITED_PREFIX);
    const r = await chrome.storage.local.get([...keys, ...editedKeys, OLD_UNSENT_KEY, LEGACY_KEY]);
    const un: Shard = {};
    for (const k of keys) if (r[k]) un[k.slice(UNSENT_PREFIX.length)] = r[k] as ArchivedMessage;
    for (const k of editedKeys) if (r[k]) edited[k.slice(EDITED_PREFIX.length)] = r[k] as ArchivedMessage;
    // One-time moves from older versions: everything under one key, then all unsent ones under one key.
    const moved: Shard = {};
    for (const m of Object.values((r[LEGACY_KEY] as Shard | undefined) ?? {})) if (m.unsentAt) moved[m.id] = m;
    Object.assign(moved, r[OLD_UNSENT_KEY] as Shard | undefined);
    if (r[LEGACY_KEY] || r[OLD_UNSENT_KEY]) {
      await chrome.storage.local.set(Object.fromEntries(Object.values(moved).map((m) => [UNSENT_PREFIX + m.id, m])));
      await chrome.storage.local.remove([OLD_UNSENT_KEY, LEGACY_KEY]);
    }
    unsent = { ...moved, ...un };
    chrome.storage.onChanged.addListener(onStorageChanged);
    return unsent;
  })().catch((e) => {
    unsentLoad = null;
    throw e;
  });
  return unsentLoad;
}

function loadShard(thread: string): Promise<Shard> {
  let p = shardLoads.get(thread);
  if (!p) {
    const key = THREAD_PREFIX + thread;
    p = chrome.storage.local.get(key).then(
      (r) => {
        const s = (r[key] as Shard | undefined) ?? {};
        shards.set(thread, s);
        return s;
      },
      (e) => {
        shardLoads.delete(thread);
        throw e;
      },
    );
    shardLoads.set(thread, p);
  }
  return p;
}

/** Retention in days; 0 = forever. */
const keepDays = () => Number(getSettings()['dm.keepFor']) || 0;

function prune(s: Shard) {
  const days = keepDays();
  const cutoff = days ? Date.now() - days * 86_400_000 : 0;
  Object.values(s)
    .sort((a, b) => b.ts - a.ts)
    .forEach((m, i) => {
      if (m.ts < cutoff || i >= MAX_PER_THREAD || unsent?.[m.id]) delete s[m.id];
    });
}

async function save() {
  const threads = [...dirtyThreads];
  const ids = [...dirtyUnsent];
  const editedIds = [...dirtyEdited];
  dirtyThreads.clear();
  dirtyUnsent.clear();
  dirtyEdited.clear();
  const out: Record<string, unknown> = {};
  for (const id of ids) if (unsent?.[id]) out[UNSENT_PREFIX + id] = unsent[id];
  for (const id of editedIds) if (edited[id]) out[EDITED_PREFIX + id] = edited[id];
  const gone = editedIds.filter((id) => !edited[id]).map((id) => EDITED_PREFIX + id);
  if (gone.length) await chrome.storage.local.remove(gone);
  if (threads.length) {
    // Another tab may have saved the same chat since this one loaded it: merge, don't replace.
    const stored = await chrome.storage.local.get(threads.map((t) => THREAD_PREFIX + t));
    for (const t of threads) {
      const s = shards.get(t);
      if (!s) continue;
      for (const [id, m] of Object.entries((stored[THREAD_PREFIX + t] as Shard | undefined) ?? {})) s[id] ??= m;
      prune(s);
      out[THREAD_PREFIX + t] = s;
    }
  }
  if (Object.keys(out).length) await chrome.storage.local.set(out);
}

function flush(): Promise<void> {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  // One save at a time, so a slow one can't land after a newer one.
  saving = saving.then(save).catch((e) => console.warn('[IGE] DM archive save failed', e));
  return saving;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flush, SAVE_DELAY);
}

/** Only web links from DM payloads become hrefs. */
const safeUrl = (url: string) => (/^https:\/\//i.test(url) ? url : undefined);

export function describeContent(m: ArchivedMessage): string {
  if (m.text) return m.text;
  const kind = m.kind.toLowerCase().replace(/^slidemessage/, '').replace(/_/g, ' ');
  return `[${kind || 'attachment'}]`;
}

const who = (m: ArchivedMessage) => (m.username ? `@${m.username}` : m.name || 'Someone');
const fmt = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** One URL per CDN path: an image message carries size variants of the same file. The biggest wins. Exported for tests. */
export function uniqueMediaUrls(urls: string[]): string[] {
  // A `_s<w>x<h>` in the signed params caps the size; no cap means the original file.
  const score = (u: string) => {
    const m = /_s(\d+)x(\d+)/.exec(u);
    return m ? Number(m[1]) * Number(m[2]) : Infinity;
  };
  const byPath = new Map<string, string>();
  for (const u of urls) {
    let key = u;
    try {
      key = new URL(u).pathname;
    } catch {
      /* not a URL: keep it whole */
    }
    const prev = byPath.get(key);
    if (!prev || score(u) > score(prev)) byPath.set(key, u);
  }
  return [...byPath.values()];
}

/** Exported for tests. */
export function unsentMediaJobs(m: ArchivedMessage) {
  const urls = uniqueMediaUrls(m.media.filter((u) => safeUrl(u)));
  const fallback = /voice|audio/i.test(m.kind) ? 'm4a' : /video|clip/i.test(m.kind) ? 'mp4' : 'jpg';
  const user = m.username || m.name || 'unknown';
  return urls.map((url, i) => ({
    url,
    filename: inRootFolder(`DMs/Unsent/${renderFilename('{user}_{date}_{time}_{id}_{index}', { user, shortcode: '', index: i + 1, id: m.id.slice(-6), takenAt: m.ts / 1000, type: '' }, extFromUrl(url, fallback))}`),
    once: true,
  }));
}

/** Saves an unsent message's files before their links expire. True when queued. */
async function saveUnsentMedia(m: ArchivedMessage): Promise<boolean> {
  const jobs = unsentMediaJobs(m);
  if (!jobs.length) return false;
  const res = await send<DownloadResult>({ type: 'download', jobs }).catch(() => undefined);
  if (!res?.ok) {
    toast('Saving the unsent attachments failed', 'error');
    return false;
  }
  m.mediaSaved = true;
  dirtyUnsent.add(m.id);
  scheduleSave();
  return true;
}

function remember(m: ArchivedMessage, key: string) {
  m.chat = key;
  dirtyUnsent.add(m.id);
  scheduleSave();
}

/** The chat's link id, asked of Instagram's page data when not known yet. It has the chats your inbox loaded. */
async function chatOf(m: ArchivedMessage): Promise<string | undefined> {
  if (m.chat) return m.chat;
  const key = await bridgeSafe<string | null>('getThreadKey', { thread: m.thread }, null);
  if (key) remember(m, key);
  return key ?? undefined;
}

/** Exported for tests. */
export async function handle(events: DmEvent[]) {
  const me = myUserId();
  const un = await loadUnsent();
  let fresh = false;
  for (const e of events) {
    if (e.type === 'message') {
      const m = e.message;
      // Only other people's messages: you already know what you sent.
      if (m.senderId === me || un[m.id]) continue;
      const s = await loadShard(m.thread);
      s[m.id] = { ...s[m.id], ...m };
      dirtyThreads.add(m.thread);
    } else if (e.type === 'edit') {
      const s = await loadShard(e.thread);
      // Only messages we kept: other people's, received while listening. The edited copy outlives the chat's.
      const m = edited[e.id] ?? s[e.id];
      if (!m || m.text === e.text || un[e.id]) continue;
      const next: ArchivedMessage = { ...m, text: e.text, edits: [...(m.edits ?? []), { text: describeContent(m), at: e.at }] };
      edited[e.id] = next;
      dirtyEdited.add(e.id);
      // The chat's copy too, so an unsend after the edit keeps the history.
      if (s[e.id]) {
        s[e.id] = next;
        dirtyThreads.add(e.thread);
      }
      fresh = true;
      const was = describeContent(m);
      toast(`${who(m)} edited a message. It was: "${was.length > 80 ? `${was.slice(0, 80)}…` : was}"`, 'info', 8000);
    } else {
      if (un[e.id]) continue;
      const s = await loadShard(e.thread);
      const m = s[e.id] ?? edited[e.id];
      if (!m) continue; // arrived before we were listening — nothing to show
      un[e.id] = { ...m, unsentAt: Date.now() };
      delete s[e.id];
      // Listed once, as unsent, with its edits.
      if (edited[e.id]) {
        delete edited[e.id];
        dirtyEdited.add(e.id);
      }
      dirtyThreads.add(e.thread);
      dirtyUnsent.add(e.id);
      fresh = true;
      if (getSettings()['dm.saveUnsentMedia']) void saveUnsentMedia(un[e.id]);
      void chatOf(un[e.id]);
      const preview = describeContent(m);
      toast(`${who(m)} unsent: "${preview.length > 80 ? `${preview.slice(0, 80)}…` : preview}"`, 'info', 8000);
    }
  }
  if (dirtyThreads.size || dirtyUnsent.size || dirtyEdited.size) scheduleSave();
  if (fresh) renderGhosts();
}

// ---------------- in-chat overlay ----------------

const UNSENT_ICON = '<path d="M3 7h18"/><path d="M8 7V4h8v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>';

/** Chat message lists the page script found. */
const lists = new Set<Element>();
/** Instagram's message rows → what the page script read from them. */
const rowInfo = new WeakMap<Element, { mid: string; ts: number; thread: string }>();
/** Our ghost rows → the unsent message they show. */
const ghostInfo = new WeakMap<Element, { id: string; ts: number }>();
const ghosts = new Set<HTMLElement>();

const rowsOf = (list: Element) => [...list.children].filter((c) => rowInfo.has(c));
// An edit line counts as its message's time, so an unsent ghost goes after it rather than between the two.
const tsOf = (el: Element) => rowInfo.get(el)?.ts ?? ghostInfo.get(el)?.ts ?? noteTs.get(el) ?? NaN;

/** Left edge of incoming bubbles in this list (they sit after the avatar column). */
function incomingInset(list: Element): number {
  const lr = list.getBoundingClientRect();
  for (const row of rowsOf(list)) {
    for (const d of row.querySelectorAll('div')) {
      const s = getComputedStyle(d);
      if (s.backgroundColor === 'rgba(0, 0, 0, 0)' || parseFloat(s.borderRadius) < 10) continue;
      const r = d.getBoundingClientRect();
      if (r.left - lr.left < lr.right - r.right) return Math.round(r.left - lr.left);
      break; // outgoing bubble — try the next row
    }
  }
  return 52;
}

function ghostFor(m: ArchivedMessage, inset: number): HTMLElement {
  const host = shadowHost('div', ghostContent(m, inset));
  ghostInfo.set(host, { id: m.id, ts: m.ts });
  ghosts.add(host);
  return host;
}

function ghostContent(m: ArchivedMessage, inset: number): HTMLElement {
  return h(
    'div',
    { class: 'ige-root ige-ghost', style: { paddingLeft: `${inset}px` } },
    h(
      'div',
      { class: 'ige-ghost__bubble', title: `Unsent by ${who(m)}\nSent ${fmt(m.ts)}\nUnsent ${fmt(m.unsentAt!)}` },
      h('span', { class: 'ige-ghost__text' }, describeContent(m)),
      // Edited before it was unsent: its earlier versions, as under a message still in the chat.
      ...(m.edits?.length ? [h('div', { class: 'ige-ghost__versions' }, h('div', {}, m.edits.length > 1 ? `Edited ${m.edits.length} times. Before:` : 'Edited. Before:'), ...versions(m, 'ige-edited__v'))] : []),
      ...m.media.map((url, i) => h('a', { class: 'ige-ghost__link', href: safeUrl(url), target: '_blank', rel: 'noopener noreferrer' }, `Attachment ${i + 1}${m.mediaSaved ? ' (saved)' : ''}`)),
    ),
    h('span', { class: 'ige-ghost__icon', title: 'Unsent', 'aria-label': 'Unsent message', html: icon(UNSENT_ICON, 14) }),
  );
}

/** Line under an edited message: what it said before. Keyed to the message and how many edits it shows. */
const editNotes = new WeakMap<Element, string>();
const noteTs = new WeakMap<Element, number>();
const noteKey = (m: ArchivedMessage) => `${m.id}#${m.edits?.length ?? 0}`;

/** Each earlier text, oldest first, with when it was replaced. */
const versions = (m: ArchivedMessage, cls: string) =>
  m.edits!.map((v) => h('div', { class: cls }, h('span', { class: 'ige-edited__was' }, v.text), h('span', { class: 'ige-edited__until' }, ` · until ${fmt(v.at)}`)));

function editNote(m: ArchivedMessage, inset: number): HTMLElement {
  const n = m.edits!.length;
  const host = shadowHost(
    'div',
    h('div', { class: 'ige-root ige-edited', style: { paddingLeft: `${inset}px` } }, h('div', {}, n > 1 ? `Edited ${n} times. Before:` : 'Edited. Before:'), ...versions(m, 'ige-edited__v')),
  );
  editNotes.set(host, noteKey(m));
  noteTs.set(host, m.ts);
  return host;
}

/** Put the earlier texts under each edited message on screen, and drop lines that no longer fit. */
function renderEdits(rows: Element[]) {
  // Lines left behind when Instagram redrew or moved their message.
  for (const c of [...(rows[0]?.parentElement?.children ?? [])]) {
    const prev = c.previousElementSibling;
    if (editNotes.has(c) && !(prev && editNotes.get(c)!.startsWith(`${rowInfo.get(prev)?.mid}#`))) c.remove();
  }
  let inset: number | undefined;
  for (const row of rows) {
    const m = edited[rowInfo.get(row)!.mid];
    const next = row.nextElementSibling;
    const note = next && editNotes.has(next) ? next : null;
    if (note && (!m?.edits?.length || editNotes.get(note) !== noteKey(m))) note.remove();
    if (!m?.edits?.length || (note && note.isConnected)) continue;
    inset ??= row.parentElement ? incomingInset(row.parentElement) : 0;
    row.insertAdjacentElement('afterend', editNote(m, inset));
  }
}

/**
 * The chat on screen, as the thread id its messages are filed under. The link's id is a different
 * key (see shared/relay.ts), so this comes from the message rows the page script found.
 */
function currentThread(): string | undefined {
  for (const list of lists) {
    const row = list.isConnected ? rowsOf(list)[0] : undefined;
    const thread = row && rowInfo.get(row)?.thread;
    if (thread) return thread;
  }
}

/** Header button for the open chat's unsent messages, with their count. Shown only when there are some. */
let unsentBtn: { host: HTMLElement; btn: HTMLElement; count: HTMLElement; thread: string } | null = null;

function renderUnsentButton() {
  const thread = currentThread();
  const n = thread && unsent ? [...Object.values(unsent), ...Object.values(edited)].filter((m) => m.thread === thread).length : 0;
  if (!thread || !n) {
    unsentBtn?.host.remove();
    return;
  }
  if (!unsentBtn) {
    const count = h('span', { class: 'count' });
    const btn = h('button', { type: 'button', onClick: () => unsentBtn && openUnsentMessages(unsentBtn.thread), html: icon(UNSENT_ICON, 24) }, count);
    const css = `${HEADER_BTN_CSS} :host { order: -2; } button { position: relative; } .count { position: absolute; top: 2px; right: 0; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 8px; background: #ff3040; color: #fff; font: 700 10px/16px -apple-system, system-ui, sans-serif; text-align: center; }`;
    unsentBtn = { host: shadowHost('div', btn, css), btn, count, thread };
  }
  unsentBtn.thread = thread;
  // The open chat tells us its link for free.
  const key = chatKey();
  if (key) for (const m of [...Object.values(unsent!), ...Object.values(edited)]) if (m.thread === thread && m.chat !== key) remember(m, key);
  unsentBtn.count.textContent = n > 99 ? '99+' : String(n);
  const label = `${n} unsent or edited message${n > 1 ? 's' : ''} in this chat`;
  unsentBtn.btn.title = label;
  unsentBtn.btn.setAttribute('aria-label', label);
  if (!unsentBtn.host.isConnected) chatHeaderButtons()?.prepend(unsentBtn.host);
}

function renderGhosts() {
  renderUnsentButton();
  if (!unsent) return;
  const byThread = new Map<string, ArchivedMessage[]>();
  for (const m of Object.values(unsent)) byThread.set(m.thread, [...(byThread.get(m.thread) ?? []), m]);

  for (const g of ghosts) if (!g.isConnected) ghosts.delete(g);
  for (const list of lists) {
    if (!list.isConnected) {
      lists.delete(list);
      continue;
    }
    const rows = rowsOf(list);
    const thread = rows[0] && rowInfo.get(rows[0])?.thread;
    if (thread) renderEdits(rows);
    const wanted = (thread && byThread.get(thread)) || [];
    const listGhosts = [...list.children].filter((c) => ghostInfo.has(c));
    // Drop ghosts that no longer belong here (other chat now shown, or cleared).
    for (const g of listGhosts) {
      if (!wanted.some((m) => m.id === ghostInfo.get(g)!.id)) g.remove();
    }
    if (!wanted.length) continue;
    const firstTs = tsOf(rows[0]);
    let inset: number | undefined;
    for (const m of wanted.sort((a, b) => a.ts - b.ts)) {
      if (m.ts < firstTs) continue; // older than the loaded history — appears once you scroll up
      if (rows.some((r) => rowInfo.get(r)!.mid === m.id)) continue; // Instagram still shows it
      const existing = listGhosts.find((g) => g.isConnected && ghostInfo.get(g)!.id === m.id);
      // Insert after the last message (or ghost) that is not newer than this one.
      let after: Element | null = null;
      for (const child of list.children) {
        if (child === existing) continue;
        const ts = tsOf(child);
        if (Number.isFinite(ts) && ts > 0 && ts <= m.ts) after = child;
      }
      if (!after) continue;
      if (existing && existing.previousElementSibling === after) continue;
      inset ??= incomingInset(list);
      after.insertAdjacentElement('afterend', existing ?? ghostFor(m, inset));
    }
  }
}

// ---------------- list panel ----------------

/** Save the unsent list as readable JSON (newest first) to e.g. Glassgram/DMs/Unsent/unsent_2026-10-09_18-30-05.json. */
async function saveToFile(items: ArchivedMessage[]) {
  const messages = items.map((m) => ({
    ...m,
    from: m.username ? `@${m.username}` : m.name || null,
    text: describeContent(m),
    type: m.unsentAt ? 'unsent' : 'edited',
    sent: new Date(m.ts).toISOString(),
    unsent: m.unsentAt ? new Date(m.unsentAt).toISOString() : null,
    edits: m.edits?.map((v) => ({ text: v.text, until: new Date(v.at).toISOString() })),
    chat: `https://www.instagram.com/direct/t/${m.thread}/`,
  }));
  const json = JSON.stringify({ savedAt: new Date().toISOString(), count: messages.length, messages }, null, 2);
  // A data URL so the background can save it through chrome.downloads, which is what makes the folders.
  const url = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
  const name = renderFilename('unsent_{date}_{time}', { user: '', shortcode: '', index: 1, id: '', takenAt: Date.now() / 1000, type: 'json' }, 'json');
  const res = await send<DownloadResult>({ type: 'download', jobs: [{ url, filename: inRootFolder(`DMs/Unsent/${name}`) }] });
  toast(res?.ok ? 'Saving the list' : 'Saving failed', res?.ok ? 'success' : 'error');
}

const isImage = (url: string) => /^(jpg|png|webp|heic)$/.test(extFromUrl(url, ''));

/** A message's attachments in the list: photos as previews while their links still work, the rest as links. */
function attachments(x: ArchivedMessage): HTMLElement[] {
  const note = x.mediaSaved ? ' (saved to DMs/Unsent)' : ' (may have expired)';
  const urls = uniqueMediaUrls(x.media);
  const link = (url: string, i: number) => h('a', { class: 'ige-sd__link', href: safeUrl(url), target: '_blank', rel: 'noopener noreferrer' }, `Attachment ${i + 1}${note}`);
  const thumbs = urls.flatMap((url, i) => {
    if (!isImage(url) || !safeUrl(url)) return [];
    const a = h('a', { class: 'ige-dmu__thumb', href: url, target: '_blank', rel: 'noopener noreferrer', title: `Attachment ${i + 1}` });
    // An expired link fails to load: show the plain link instead.
    a.append(h('img', { src: url, alt: `Attachment ${i + 1}`, loading: 'lazy', onError: () => a.replaceWith(link(url, i)) }));
    return [a];
  });
  return [
    ...(thumbs.length ? [h('div', { class: 'ige-dmu__thumbs' }, ...thumbs)] : []),
    ...urls.flatMap((url, i) => (isImage(url) && safeUrl(url) ? [] : [link(url, i)])),
  ];
}

/** When it was unsent, or last edited. */
const eventAt = (x: ArchivedMessage) => x.unsentAt ?? x.edits?.at(-1)?.at ?? x.ts;

/** Panel listing the messages unsent while Instagram was open: all of them, or one chat's when `thread` is given. */
export async function openUnsentMessages(thread?: string) {
  const m = openModal(thread ? 'Unsent and edited in this chat' : 'Unsent and edited messages', { width: 520 });
  // Seeing the whole list clears the count on the extension icon.
  if (!thread) void chrome.storage.local.set({ [UNSENT_SEEN_KEY]: Date.now() });
  const un = await loadUnsent();
  const list = () =>
    [...Object.values(un), ...Object.values(edited)].filter((x) => !thread || x.thread === thread).sort((x, y) => eventAt(y) - eventAt(x));

  const render = () => {
    m.body.replaceChildren();
    const items = list();
    if (!items.length) {
      m.body.append(h('p', { class: 'ige-muted ige-empty' }, 'Nothing yet. Messages people unsend or edit while Instagram is open in this browser show up here.'));
      return;
    }
    m.body.append(
      h(
        'div',
        { class: 'ige-userlist ige-dmu' },
        ...items.map((x) =>
          h(
            'div',
            { class: 'ige-dmu__item' },
            h(
              'div',
              { class: 'ige-dmu__head' },
              x.username ? h('a', { href: `/${x.username}/`, target: '_blank', rel: 'noopener' }, h('strong', {}, `@${x.username}`)) : h('strong', {}, x.name || 'Unknown'),
              h(
                'a',
                {
                  class: 'ige-muted',
                  href: x.chat ? `/direct/t/${x.chat}/` : '/direct/inbox/',
                  title: 'Open the chat',
                  onClick: async (e: MouseEvent) => {
                    if (x.chat) return;
                    e.preventDefault();
                    const key = await chatOf(x);
                    if (key) location.assign(`/direct/t/${key}/`);
                    else toast("Couldn't find this chat. Open your inbox, then try again.", 'error');
                  },
                },
                'chat',
              ),
            ),
            h('p', { class: 'ige-dmu__text' }, describeContent(x)),
            ...(x.edits?.length ? [h('div', { class: 'ige-dmu__versions' }, h('span', { class: 'ige-muted' }, `Edited ${x.edits.length > 1 ? `${x.edits.length} times` : 'once'}. Before:`), ...versions(x, 'ige-dmu__v'))] : []),
            ...(x.unsentAt ? attachments(x) : []),
            ...(x.unsentAt && x.media.length && !x.mediaSaved
              ? [h('button', { class: 'ige-btn ige-btn--ghost', type: 'button', onClick: async () => (await saveUnsentMedia(x)) && render() }, 'Save attachments')]
              : []),
            h('span', { class: 'ige-muted ige-dmu__time' }, `Sent ${fmt(x.ts)} · ${x.unsentAt ? `unsent ${fmt(x.unsentAt)}` : `edited ${fmt(eventAt(x))}`}`),
          ),
        ),
      ),
    );
  };
  render();

  m.footer.append(
    h('span', { class: 'ige-muted ige-dmu__hint' }, 'Saved in this browser. Use Save to file to keep a copy.'),
    h(
      'button',
      {
        class: 'ige-btn ige-btn--ghost',
        type: 'button',
        onClick: () => {
          const items = list();
          if (items.length) saveToFile(items);
          else toast('Nothing to save yet', 'info');
        },
      },
      'Save to file',
    ),
    h(
      'button',
      {
        class: 'ige-btn ige-btn--ghost',
        type: 'button',
        onClick: async () => {
          const items = list();
          if (!items.length) return;
          for (const x of items) {
            delete un[x.id];
            delete edited[x.id];
            dirtyUnsent.delete(x.id);
            dirtyEdited.delete(x.id);
          }
          // Every tab's, not just the ones this tab knows about. One chat's list clears only that chat.
          await chrome.storage.local.remove(
            thread ? items.map((x) => (x.unsentAt ? UNSENT_PREFIX : EDITED_PREFIX) + x.id) : [...(await keysWith(UNSENT_PREFIX)), ...(await keysWith(EDITED_PREFIX))],
          );
          render();
          renderGhosts();
          toast('Cleared', 'success');
        },
      },
      thread ? 'Clear this chat' : 'Clear all',
    ),
  );
}

/** Keep incoming DMs locally and show the ones the sender unsends, in the chat and in a list. */
export const dmArchive: Feature = {
  id: 'dm-archive',
  isEnabled: (s) => s['dm.keepUnsent'],
  start() {
    const offs = [
      onPage('dm-events', (m) => {
        if (Array.isArray(m.events)) handle(m.events).catch((err) => console.debug('[IGE] DM archive', err));
      }),
      onFound('dm-list', (list) => lists.add(list)),
      onFound('dm-row', (row, f) => rowInfo.set(row, { mid: f.mid, ts: f.ts, thread: f.thread })),
      onPage('scanned', renderGhosts),
      // Instagram changed the DOM: ask the page script to look at the chat again, then draw.
      onDomChange(requestScan),
    ];
    loadUnsent().then(renderGhosts);
    return () => {
      offs.forEach((off) => off());
      ghosts.forEach((g) => g.remove());
      ghosts.clear();
      unsentBtn?.host.remove();
      lists.clear();
      // Turning the feature off forgets the recent-message buffer; unsent ones stay until cleared.
      dirtyThreads.clear();
      shards.clear();
      shardLoads.clear();
      flush() // a message unsent just before this must still reach storage
        .then(() => keysWith(THREAD_PREFIX))
        .then((keys) => chrome.storage.local.remove(keys));
    };
  },
};

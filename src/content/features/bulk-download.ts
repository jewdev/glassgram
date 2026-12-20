import { send, type DownloadResult } from '../../shared/messages';
import type { DownloadJob, ResolvedPost } from '../../shared/types';
import { ApiError, getHighlights, getPostByShortcode, getProfileSummary, getReelItems, getSavedPage, getUserFeedPage, getUserId, getUserReelsPage, jitter } from '../core/api';
import { jobsForPost, zipNameFor } from '../core/download';
import { dayBounds, pickRange, postsCsv, rankPosts, saveCsv, shortcodesIn, type PostRank } from '../core/post-csv';
import { getSettings } from '../core/state';
import { h } from '../ui/dom';
import { openModal } from '../ui/modal';
import { toast } from '../ui/toast';

const CHUNK = 25;

type Page = { posts: ResolvedPost[]; next?: string };

/** What to download: a profile's posts or your saved posts. */
interface Source {
  title: string;
  /** Base name of the ZIP and CSV files. */
  fileName: string;
  /**
   * Label of the "to #" field, which comes with "from #" and a date range; without one, everything
   * is downloaded.
   */
  countLabel?: string;
  /** What is being collected, for the progress line: "posts", "stories". */
  noun: string;
  /** Offer ranking by likes or comments (the posts carry their counts). */
  rankable?: boolean;
  /** "123 posts" line, loaded when the dialog opens. */
  summary: () => Promise<{ total?: number; text: string }>;
  /** `cancelled` turns true when the dialog closes: a page that takes several requests stops early. */
  page: (cursor: string | undefined, cancelled: () => boolean) => Promise<Page>;
  /** Wait between page requests, in seconds. */
  delay: () => { min: number; max: number };
  /** An extra field at the top of the form, such as the links box. */
  field?: HTMLElement;
  /** Checked on Start, before anything is requested: an error message stops it. */
  validate?: () => string | undefined;
}

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

function checkbox(label: string, checked: boolean) {
  const input = h('input', { type: 'checkbox', checked });
  return { input, el: h('label', { class: 'ige-check' }, input, h('span', {}, label)) };
}

export function openBulkDownload(username: string) {
  return openBulk({
    title: `Download posts · @${username}`,
    fileName: `${username}_posts`,
    countLabel: 'To post #',
    noun: 'posts',
    rankable: true,
    summary: async () => {
      // Post count is nice-to-have; pagination only needs the username.
      let profile: { mediaCount?: number; isPrivate?: boolean } = {};
      try {
        profile = await getProfileSummary(username);
      } catch (e) {
        console.debug('[IGE] profile summary unavailable', e);
      }
      const total = profile.mediaCount;
      return { total, text: `${total ? total.toLocaleString() : 'Unknown number of'} posts${profile.isPrivate ? ' · private account (you must follow it)' : ''}` };
    },
    page: (cursor) => getUserFeedPage(username, cursor),
    delay: () => ({ min: getSettings()['bulk.delayMin'], max: getSettings()['bulk.delayMax'] }),
  });
}

/**
 * A profile's Reels tab, which also lists the reels its posts grid doesn't show. A reel the tab's
 * query sent without its video is looked up on its own.
 */
export function openReelsDownload(username: string) {
  const delay = () => ({ min: getSettings()['bulk.delayMin'], max: getSettings()['bulk.delayMax'] });
  return openBulk({
    title: `Download reels · @${username}`,
    fileName: `${username}_reels`,
    countLabel: 'To reel #',
    noun: 'reels',
    rankable: true,
    summary: async () => ({ text: "Every reel on this profile's Reels tab, newest first, including the ones its posts grid doesn't show." }),
    page: async (cursor, cancelled) => {
      const page = await getUserReelsPage(username, cursor);
      const posts: ResolvedPost[] = [];
      for (const reel of page.posts) {
        if (cancelled()) break;
        if (reel.items.some((it) => it.type === 'video') || !reel.shortcode) posts.push(reel);
        else {
          await jitter(delay().min, delay().max);
          if (cancelled()) break;
          posts.push(await getPostByShortcode(reel.shortcode));
        }
      }
      return { ...page, posts };
    },
    delay,
  });
}

/** One post per page, looked up by shortcode. A link that fails is skipped, not the whole run. */
function byShortcode(codes: () => string[]): Source['page'] {
  return async (cursor) => {
    const list = codes();
    const i = Number(cursor ?? 0);
    const next = i + 1 < list.length ? String(i + 1) : undefined;
    try {
      return { posts: [await getPostByShortcode(list[i])], next };
    } catch (e) {
      if (e instanceof ApiError && e.rateLimited) throw e;
      // One deleted or private post shouldn't stop the rest.
      toast(`Skipped ${list[i]}: ${(e as Error).message}`, 'error', 6000);
      return { posts: [], next };
    }
  };
}

const bulkDelay = () => ({ min: getSettings()['bulk.delayMin'], max: getSettings()['bulk.delayMax'] });

/** Posts and reels from pasted links, one request per link. */
export function openLinksDownload() {
  const box = h('textarea', {
    class: 'ige-input ige-links',
    rows: 6,
    placeholder: 'https://www.instagram.com/p/…\nhttps://www.instagram.com/reel/…',
    'aria-label': 'Post and reel links, one per line',
  });
  let codes: string[] = [];
  return openBulk({
    title: 'Download from links',
    fileName: 'instagram_links',
    noun: 'posts',
    summary: async () => ({ text: 'Paste post or reel links, one per line.' }),
    field: box,
    validate: () => {
      codes = shortcodesIn(box.value);
      return codes.length ? undefined : 'Paste at least one post or reel link.';
    },
    page: byShortcode(() => codes),
    delay: bulkDelay,
  });
}

/** The posts picked on a profile's grids (see grid-select.ts). */
export function openSelectedDownload(codes: string[], fileName: string) {
  const n = codes.length;
  return openBulk({
    title: `Download ${n} selected ${n === 1 ? 'post' : 'posts'}`,
    fileName,
    noun: 'posts',
    summary: async () => ({ text: 'The posts and reels you picked, in the order you picked them.' }),
    page: byShortcode(() => codes),
    delay: bulkDelay,
  });
}

/** Your saved posts: `collection` is 'all' or a collection's id. */
export function openSavedDownload(collection: string) {
  const all = collection === 'all';
  return openBulk({
    title: all ? 'Download saved posts' : 'Download this collection',
    fileName: all ? 'saved_posts' : `saved_${collection}`,
    countLabel: 'To post #',
    noun: 'posts',
    summary: async () => ({ text: all ? 'All posts you saved, newest first.' : 'The posts in this collection, newest first.' }),
    page: (cursor) => getSavedPage(collection, cursor),
    delay: () => ({ min: getSettings()['saved.delayMin'], max: getSettings()['saved.delayMax'] }),
  });
}

/**
 * A profile's current stories and the highlights its page loaded, one reel per request. Read with
 * Instagram's story query, which marks nothing as seen.
 */
export function openStoriesDownload(username: string) {
  let reels: string[] = [];
  return openBulk({
    title: `Download stories · @${username}`,
    fileName: `${username}_stories`,
    noun: 'stories',
    summary: async () => {
      let userId: string;
      try {
        userId = await getUserId(username);
      } catch (e) {
        return { text: `Couldn't look up @${username}: ${(e as Error).message}` };
      }
      const hl = await getHighlights(userId);
      const n = hl?.highlights.length ?? 0;
      reels = [userId, ...(hl?.highlights.map((x) => x.id) ?? [])];
      const which = !n ? 'no highlights loaded' : `${hl!.more ? 'the first ' : ''}${n} ${n === 1 ? 'highlight' : 'highlights'}`;
      return { text: `Current stories and ${which}. Nothing is marked as seen.` };
    },
    page: async (cursor) => {
      const i = Number(cursor ?? 0);
      if (!reels[i]) return { posts: [] };
      return { posts: await getReelItems(reels[i]), next: i + 1 < reels.length ? String(i + 1) : undefined };
    },
    delay: () => ({ min: getSettings()['bulk.delayMin'], max: getSettings()['bulk.delayMax'] }),
  });
}

async function openBulk(src: Source) {
  const m = openModal(src.title, {
    width: 460,
    onClose: () => {
      cancelled = true;
      // The ZIP is built in the background; stop it there too.
      if (zipping) send({ type: 'cancelZip' }).catch(() => {});
    },
  });
  let cancelled = false;
  let zipping = false;
  m.body.append(h('p', { class: 'ige-muted' }, 'Loading…'));

  const { total = 0, text } = await src.summary();
  const s = getSettings();
  const delay = src.delay();

  const photos = checkbox('Photos', true);
  const videos = checkbox('Videos & reels', true);
  const carousel = checkbox('All items of carousels (not just the cover)', true);
  // Empty "to" means all of them, for when Instagram didn't say how many there are.
  const limit = h('input', { class: 'ige-input', type: 'number', min: '1', max: total ? String(total) : undefined, value: total ? String(total) : '', placeholder: 'All', 'aria-label': src.countLabel });
  const fromLabel = `From ${src.noun.replace(/s$/, '')} #`;
  const from = h('input', { class: 'ige-input', type: 'number', min: '1', value: '1', 'aria-label': fromLabel });
  const sinceDay = h('input', { class: 'ige-input', type: 'date', 'aria-label': 'Posted on or after' });
  const untilDay = h('input', { class: 'ige-input', type: 'date', 'aria-label': 'Posted on or before' });
  const mode = h(
    'select',
    { class: 'ige-input', 'aria-label': 'Save as' },
    h('option', { value: 'zip', selected: s['download.mode'] === 'zip' }, 'One ZIP file'),
    h('option', { value: 'folder', selected: s['download.mode'] === 'folder' }, 'Separate files'),
    h('option', { value: 'csv' }, 'List only (CSV, no media)'),
  );
  const rank = h(
    'select',
    { class: 'ige-input', 'aria-label': 'Order' },
    h('option', { value: 'newest' }, 'Newest first'),
    h('option', { value: 'likes' }, 'Most liked'),
    h('option', { value: 'comments' }, 'Most commented'),
  );
  const top = h('input', { class: 'ige-input', type: 'number', min: '1', value: '12', 'aria-label': 'Keep the top' });
  const topField = h('label', { class: 'ige-field' }, h('span', {}, 'Keep the top'), top);
  const syncRank = () => (topField.style.display = rank.value === 'newest' ? 'none' : '');
  rank.addEventListener('change', syncRank);
  syncRank();
  const filters = [photos.el, videos.el, carousel.el];
  // A list has no files to filter.
  const syncMode = () => filters.forEach((el) => (el.style.display = mode.value === 'csv' ? 'none' : ''));
  mode.addEventListener('change', syncMode);
  const progress = h('div', { class: 'ige-progress', hidden: true }, h('div', { class: 'ige-progress__fill' }));
  const status = h('p', { class: 'ige-muted', 'aria-live': 'polite' });

  m.body.replaceChildren(
    h('p', {}, text),
    h('div', { class: 'ige-form' },
      src.field ?? null,
      ...filters,
      src.countLabel ? h('label', { class: 'ige-field' }, h('span', {}, fromLabel), from) : null,
      src.countLabel ? h('label', { class: 'ige-field' }, h('span', {}, src.countLabel), limit) : null,
      src.countLabel ? h('label', { class: 'ige-field' }, h('span', {}, 'Posted from (optional)'), sinceDay) : null,
      src.countLabel ? h('label', { class: 'ige-field' }, h('span', {}, 'Posted until (optional)'), untilDay) : null,
      src.rankable ? h('label', { class: 'ige-field' }, h('span', {}, 'Order'), rank) : null,
      src.rankable ? topField : null,
      h('label', { class: 'ige-field' }, h('span', {}, 'Save as'), mode),
    ),
    h('p', { class: 'ige-warn' }, `Requests are spaced ${delay.min}–${delay.max}s apart to avoid rate limits. Long lists take a while.`),
    progress,
    status,
  );
  syncMode();

  const startBtn = h('button', { class: 'ige-btn ige-btn--primary', type: 'button' }, 'Start');
  const cancelBtn = h('button', { class: 'ige-btn ige-btn--ghost', type: 'button', onClick: () => m.close() }, 'Close');
  m.footer.append(cancelBtn, startBtn);

  const setProgress = (done: number, of: number, text: string) => {
    progress.hidden = false;
    (progress.firstElementChild as HTMLElement).style.transform = `scaleX(${of ? Math.min(1, done / of) : 0})`;
    status.textContent = text;
  };

  startBtn.addEventListener('click', async () => {
    const invalid = src.validate?.();
    if (invalid) {
      status.textContent = invalid;
      status.className = 'ige-error';
      return;
    }
    status.className = 'ige-muted';
    startBtn.disabled = true;
    m.body.querySelectorAll('input, select, textarea').forEach((el) => ((el as HTMLInputElement).disabled = true));
    cancelBtn.textContent = 'Cancel';
    // A "to" below 1 (typed: the field's min doesn't stop it) means all, like an empty one.
    const to = Number(limit.value);
    const max = src.countLabel ? (to >= 1 ? Math.floor(to) : total || Infinity) : Infinity;
    const first = src.countLabel ? Math.max(1, Number(from.value) || 1) : 1;
    const { since, until } = src.countLabel ? dayBounds(sinceDay.value, untilDay.value) : {};
    const posts: ResolvedPost[] = [];
    let next: string | undefined;

    try {
      // 1) Collect posts page by page.
      do {
        if (cancelled) return;
        const page = await src.page(next, () => cancelled);
        posts.push(...page.posts);
        next = page.next;
        const found = Math.min(posts.length, max);
        setProgress(found, max === Infinity ? 0 : max, max === Infinity ? `Found ${found} ${src.noun}…` : `Found ${found} / ${max} ${src.noun}…`);
        // Newest first, so once a page ends before "posted from" the rest is older still. Pinned posts
        // come first whatever their date, so only a page's last post decides.
        const last = page.posts.at(-1)?.takenAt;
        if (since !== undefined && last && last < since) next = undefined;
        if (next && posts.length < max) await jitter(delay.min, delay.max);
      } while (next && posts.length < max);
      if (cancelled) return;
      const inRange = pickRange(posts, first, max, since, until);
      if (!inRange.length) {
        status.textContent = `No ${src.noun} in that range.`;
        return;
      }
      // Ranking picks the best of the range: Instagram only pages from the newest.
      const picked = rankPosts(inRange, src.rankable ? (rank.value as PostRank) : 'newest', Number(top.value) || 12);

      if (mode.value === 'csv') {
        saveCsv(`${src.fileName}_${new Date().toISOString().slice(0, 10)}.csv`, postsCsv(picked));
        setProgress(1, 1, `Done — list of ${picked.length} ${src.noun} saved.`);
        toast('List saved', 'success');
        return;
      }

      // 2) Build download jobs with filters.
      const jobs: DownloadJob[] = [];
      for (const post of picked) {
        const indices = (carousel.input.checked ? post.items.map((_, i) => i) : [0]).filter((i) => {
          const t = post.items[i]?.type;
          return (t === 'image' && photos.input.checked) || (t === 'video' && videos.input.checked);
        });
        jobs.push(...jobsForPost(post, indices));
      }
      if (!jobs.length) {
        status.textContent = 'No files match the selected filters.';
        return;
      }

      // 3) Hand off to the background worker.
      if (mode.value === 'zip') {
        setProgress(0, jobs.length, `Downloading & zipping ${files(jobs.length)}… keep this tab open.`);
        const onMsg = (msg: { type?: string; done?: number; total?: number }) => {
          if (msg?.type === 'zipProgress') setProgress(msg.done!, msg.total!, `Zipping ${msg.done} / ${msg.total} files…`);
        };
        chrome.runtime.onMessage.addListener(onMsg);
        zipping = true;
        try {
          const res = await send<DownloadResult>({ type: 'zip', jobs, zipName: zipNameFor(jobs, src.fileName) });
          if (cancelled) return;
          if (!res?.ok) throw new Error(res?.error);
          setProgress(1, 1, `Done — ZIP with ${files(res.count)} saved.`);
        } finally {
          zipping = false;
          chrome.runtime.onMessage.removeListener(onMsg);
        }
      } else {
        for (let i = 0; i < jobs.length; i += CHUNK) {
          if (cancelled) return;
          const res = await send<DownloadResult>({ type: 'download', jobs: jobs.slice(i, i + CHUNK) });
          if (!res?.ok) throw new Error(res?.error);
          setProgress(Math.min(i + CHUNK, jobs.length), jobs.length, `Queued ${Math.min(i + CHUNK, jobs.length)} / ${jobs.length} files…`);
        }
        setProgress(1, 1, `Done — ${files(jobs.length)} queued. Check your Downloads.`);
      }
      toast('Bulk download finished', 'success');
    } catch (e) {
      const msg = e instanceof ApiError && e.rateLimited ? `${e.message} Collected ${posts.length} ${src.noun} before stopping.` : (e as Error).message;
      status.textContent = msg;
      status.className = 'ige-error';
    } finally {
      cancelBtn.textContent = 'Close';
    }
  });
}

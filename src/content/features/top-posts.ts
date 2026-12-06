import type { ResolvedPost } from '../../shared/types';
import { ApiError, getLoadedGrid, getUserFeedPage, getUserReelsPage, jitter } from '../core/api';
import { rankPosts, type PostRank } from '../core/post-csv';
import { getSettings } from '../core/state';
import { h } from '../ui/dom';
import { openModal } from '../ui/modal';

// Instagram's profile grid can't be reordered: it keeps only the rows on screen and swaps them as
// you scroll. So this shows, in a grid of its own, every post the profile already loaded, sorted,
// and loads older ones only when asked.

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const stat = (label: string, n: number | undefined) => (n === undefined ? null : h('span', { title: `${n.toLocaleString()} ${label}` }, `${compact.format(n)} ${label}`));

function tile(p: ResolvedPost, reels: boolean): HTMLElement {
  const isReel = reels || p.items[0]?.type === 'video';
  return h(
    'a',
    { class: 'ige-top__tile', href: `/${isReel ? 'reel' : 'p'}/${p.shortcode}/`, target: '_blank', rel: 'noopener' },
    p.thumb ? h('img', { src: p.thumb, alt: '', loading: 'lazy' }) : null,
    h('span', { class: 'ige-top__stats' }, stat('views', p.views), stat('likes', p.likes), stat('comments', p.comments)),
  );
}

export function openTopPosts(username: string) {
  let run = 0; // bumped to stop a load: a new one, a new tab, or the panel closing
  const m = openModal(`Top posts · @${username}`, { width: 980, onClose: () => run++ });
  const kind = h('select', { class: 'ige-input', 'aria-label': 'Show' }, h('option', { value: 'posts' }, 'Posts'), h('option', { value: 'reels' }, 'Reels'));
  kind.value = /\/reels\/?$/.test(location.pathname) ? 'reels' : 'posts';
  const sort = h(
    'select',
    { class: 'ige-input', 'aria-label': 'Sort by' },
    h('option', { value: 'likes' }, 'Most liked'),
    h('option', { value: 'comments' }, 'Most commented'),
    h('option', { value: 'views' }, 'Most viewed'),
  );
  const count = h('input', { class: 'ige-input', type: 'number', min: '12', max: '200', step: '12', value: '48', 'aria-label': 'How many more to load' });
  const more = h('button', { class: 'ige-btn', type: 'button' }, 'Load more');
  const status = h('p', { class: 'ige-muted', 'aria-live': 'polite' });
  const grid = h('div', { class: 'ige-top__grid' });
  m.body.append(
    h('div', { class: 'ige-top__bar' },
      h('label', { class: 'ige-field' }, h('span', {}, 'Show'), kind),
      h('label', { class: 'ige-field' }, h('span', {}, 'Sort by'), sort),
      h('label', { class: 'ige-field' }, h('span', {}, 'More'), count),
      more,
    ),
    status,
    grid,
  );

  let posts: ResolvedPost[] = [];
  let next: string | undefined;
  const render = () => grid.replaceChildren(...rankPosts(posts, sort.value as PostRank, posts.length).map((p) => tile(p, kind.value === 'reels')));
  const add = (page: ResolvedPost[]) => {
    const seen = new Set(posts.map((p) => p.shortcode));
    posts.push(...page.filter((p) => !seen.has(p.shortcode)));
  };
  const setStatus = (text: string, error = false) => {
    status.textContent = text;
    status.className = error ? 'ige-error' : 'ige-muted';
  };
  const done = () => {
    more.disabled = !next;
    setStatus(
      posts.length
        ? `The ${posts.length} ${kind.value} loaded so far, sorted.${next ? ' Scroll the profile or press Load more for older ones.' : ' That is all of them.'}`
        : `Instagram hasn't loaded any ${kind.value} yet. Open the profile's ${kind.value === 'reels' ? 'Reels' : 'Posts'} tab, or press Load more.`,
    );
  };

  // What the profile's grid already loaded: no request.
  const fromPage = async () => {
    const my = ++run;
    // Posts carry no view counts: views only make sense for reels.
    const views = sort.querySelector<HTMLOptionElement>('option[value="views"]')!;
    views.disabled = kind.value !== 'reels';
    if (views.disabled && sort.value === 'views') sort.value = 'likes';
    else if (!views.disabled && sort.value === 'likes') sort.value = 'views';
    posts = [];
    const loaded = await getLoadedGrid(username, kind.value as 'posts' | 'reels');
    if (my !== run) return;
    add(loaded.posts);
    next = loaded.next;
    // The Reels tab's grid may not have loaded: then start from the newest.
    if (!posts.length) next = undefined;
    more.disabled = false;
    render();
    done();
  };

  more.addEventListener('click', async () => {
    const my = ++run;
    const want = posts.length + Math.max(12, Math.min(200, Number(count.value) || 48)); // so one press sends at most about 17 requests
    const page = kind.value === 'reels' ? getUserReelsPage : getUserFeedPage;
    const s = getSettings();
    more.disabled = true;
    try {
      do {
        const res = await page(username, next);
        if (my !== run) return;
        add(res.posts);
        next = res.next;
        setStatus(`Loaded ${posts.length} ${kind.value}…`);
        render();
        if (next && posts.length < want) await jitter(s['bulk.delayMin'], s['bulk.delayMax']);
        if (my !== run) return;
      } while (next && posts.length < want);
      done();
    } catch (e) {
      if (my !== run) return;
      more.disabled = false;
      setStatus(`${(e as Error).message}${e instanceof ApiError && e.rateLimited ? ` Showing the ${posts.length} loaded before it stopped.` : ''}`, true);
    }
  });
  kind.addEventListener('change', fromPage);
  sort.addEventListener('change', render);
  fromPage();
}

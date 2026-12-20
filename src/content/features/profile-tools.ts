import { getUserId, myUserId } from '../core/api';
import { onDomChange } from '../core/observer';
import { currentRoute, onRouteChange, type Route } from '../core/router';
import { getSettings } from '../core/state';
import { h, icon, ICONS, shadowHost, uiLayer } from '../ui/dom';
import { openBulkDownload, openLinksDownload, openReelsDownload, openSavedDownload, openStoriesDownload } from './bulk-download';
import { stopGridSelect, toggleGridSelect } from './grid-select';
import { chatKey, openChatExport } from './dm-export';
import { openTopPosts } from './top-posts';
import { openUnfollowers } from './unfollowers';
import type { Feature } from './types';

let refresh: (() => void) | undefined;

/**
 * The call and info buttons at the top right of an open chat. Found by place, not by aria-label,
 * so it works in every language: the parent holding two or more icon buttons near the top of the right half.
 */
export function chatHeaderButtons(): HTMLElement | null {
  for (const b of document.querySelectorAll<HTMLElement>('[role="button"]')) {
    const r = b.getBoundingClientRect();
    if (r.top > 100 || r.left < innerWidth / 2 || !b.querySelector('svg')) continue;
    const row = b.parentElement;
    if (row && [...row.children].filter((c) => c.matches('[role="button"]') && c.querySelector('svg')).length >= 2) return row;
  }
  return null;
}

/** How long a chat may take to show its header before Export falls back to the floating button. */
const FALLBACK_DELAY = 2000;

/** Styled like Instagram's own header icons: 40px hit area around a 24px icon. */
export const HEADER_BTN_CSS =
  ':host { display: flex; flex: none; } button { display: flex; padding: 8px; border: 0; background: none; color: inherit; cursor: pointer; border-radius: 50%; } button:hover { opacity: 0.6; } button:focus-visible { outline: 2px solid #0095f6; }';

/** Floating action button on profile pages (bulk download of posts and stories, saved posts, unfollowers) and in chats (export). */
export const profileTools: Feature = {
  id: 'profile-tools',
  isEnabled: (s) => s['bulk.enabled'] || s['saved.enabled'] || s['account.unfollowers'] || s['dm.export'] || s['profile.topPosts'],
  start() {
    const menu = h('div', { class: 'ige-fab__menu', role: 'menu' });
    const fab = h('button', { class: 'ige-fab__btn', type: 'button', title: 'Glassgram tools', 'aria-haspopup': 'menu', html: icon(ICONS.spark, 20) });
    const root = h('div', { class: 'ige-fab' }, menu, fab);
    uiLayer().append(root);

    const toggle = (open?: boolean) => root.classList.toggle('is-open', open);
    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
    });
    // Clicks inside our shadow root reach the document retargeted to its host, so stop them here
    // and let any click that does reach the document close the menu.
    root.addEventListener('click', (e) => e.stopPropagation());
    const onDocClick = () => toggle(false);
    document.addEventListener('click', onDocClick);

    // In a chat, export sits in Instagram's header next to the call buttons rather than floating.
    const exportBtn = h('button', { type: 'button', title: 'Export this chat', 'aria-label': 'Export this chat', onClick: () => openChatExport(), html: icon(ICONS.download, 24) });
    // `order` keeps our buttons in one place whichever is added first: Unsent (-2), Export (-1), then Instagram's.
    const exportHost = shadowHost('div', exportBtn, `${HEADER_BTN_CSS} :host { order: -1; }`);
    let inChat = false;
    let chatSince = 0;
    let fallbackTimer = 0;
    const placeExport = () => {
      if (!inChat) return exportHost.remove();
      if (exportHost.isConnected) return;
      const row = chatHeaderButtons();
      if (row) row.prepend(exportHost);
      // Header not found (Instagram changed it): fall back to the floating button above the message box.
      // Not while the chat is still loading, or it flashes before the header shows up.
      root.classList.toggle('is-visible', !row && performance.now() - chatSince >= FALLBACK_DELAY);
    };
    const offDom = onDomChange(placeExport);

    let token = 0;
    const update = async (r: Route) => {
      const my = ++token;
      toggle(false);
      root.classList.remove('is-visible', 'is-chat');
      const s = getSettings();
      inChat = r.kind === 'direct' && !!chatKey() && s['dm.export'];
      exportHost.remove(); // a new chat has a new header
      if (inChat) {
        menu.replaceChildren(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openChatExport()), html: `${icon(ICONS.download, 16)}<span>Export this chat</span>` }));
        root.classList.add('is-chat');
        chatSince = performance.now();
        clearTimeout(fallbackTimer);
        fallbackTimer = window.setTimeout(placeExport, FALLBACK_DELAY); // in case the page goes quiet before then
        placeExport();
        return;
      }
      if (r.kind !== 'profile' || !r.username) return;
      const username = r.username;
      const items: HTMLElement[] = [];
      if (r.saved) {
        // Instagram shows the Saved tab only on your own profile.
        const saved = r.saved;
        const label = saved === 'all' ? 'Download saved posts' : 'Download this collection';
        if (s['saved.enabled']) items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openSavedDownload(saved)), html: `${icon(ICONS.grid, 16)}<span>${label}</span>` }));
      } else if (s['bulk.enabled']) {
        items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openBulkDownload(username)), html: `${icon(ICONS.grid, 16)}<span>Download all posts</span>` }));
        items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openReelsDownload(username)), html: `${icon(ICONS.play, 16)}<span>Download all reels</span>` }));
        items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openStoriesDownload(username)), html: `${icon(ICONS.downloadAll, 16)}<span>Download stories &amp; highlights</span>` }));
        items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openLinksDownload()), html: `${icon(ICONS.link, 16)}<span>Download from links</span>` }));
      }
      if (r.saved ? s['saved.enabled'] : s['bulk.enabled']) {
        items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), toggleGridSelect()), html: `${icon(ICONS.check, 16)}<span>Select posts to download</span>` }));
      }
      if (!r.saved && s['profile.topPosts']) {
        items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openTopPosts(username)), html: `${icon(ICONS.grid, 16)}<span>Top posts</span>` }));
      }
      if (s['account.unfollowers']) {
        // Only from Instagram's page data: no lookup request just to decide whether to show a menu item.
        // Its profile query may land a moment after navigation, so look twice.
        const mine = () => getUserId(username, true).then((id) => id === myUserId());
        const own = await mine().catch(() => new Promise<boolean>((r) => setTimeout(() => mine().then(r, () => r(false)), 1500)));
        if (my !== token) return;
        if (own) items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openUnfollowers()), html: `${icon(ICONS.users, 16)}<span>Unfollowers checker</span>` }));
      }
      menu.replaceChildren(...items);
      root.classList.toggle('is-visible', items.length > 0);
    };

    refresh = () => update(currentRoute());
    refresh();
    const off = onRouteChange(update);
    return () => {
      refresh = undefined;
      off();
      offDom();
      clearTimeout(fallbackTimer);
      document.removeEventListener('click', onDocClick);
      root.remove();
      exportHost.remove();
      stopGridSelect();
    };
  },
  onSettings: () => refresh?.(),
};

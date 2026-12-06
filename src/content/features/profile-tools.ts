import { getUserId, myUserId } from '../core/api';
import { currentRoute, onRouteChange, type Route } from '../core/router';
import { getSettings } from '../core/state';
import { h, icon, ICONS, uiLayer } from '../ui/dom';
import { openBulkDownload, openSavedDownload, openStoriesDownload } from './bulk-download';
import { chatKey, openChatExport } from './dm-export';
import { openTopPosts } from './top-posts';
import { openUnfollowers } from './unfollowers';
import type { Feature } from './types';

let refresh: (() => void) | undefined;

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

    let token = 0;
    const update = async (r: Route) => {
      const my = ++token;
      toggle(false);
      root.classList.remove('is-visible');
      const s = getSettings();
      if (r.kind === 'direct' && chatKey() && s['dm.export']) {
        menu.replaceChildren(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openChatExport()), html: `${icon(ICONS.download, 16)}<span>Export this chat</span>` }));
        root.classList.add('is-visible');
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
        items.push(h('button', { class: 'ige-menuitem', type: 'button', role: 'menuitem', onClick: () => (toggle(false), openStoriesDownload(username)), html: `${icon(ICONS.downloadAll, 16)}<span>Download stories &amp; highlights</span>` }));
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
      document.removeEventListener('click', onDocClick);
      root.remove();
    };
  },
  onSettings: () => refresh?.(),
};

import { onDomChange } from '../core/observer';
import { currentRoute, onRouteChange } from '../core/router';
import { shortcodeFromHref } from '../core/selectors';
import { h, icon, ICONS, releaseHost, shadowHost, uiLayer } from '../ui/dom';
import { openSelectedDownload } from './bulk-download';

/** Grid tiles are at least this wide; smaller post links (captions, comments) are left alone. */
const MIN_TILE = 100;
const MARK_HOST_CSS = ':host { position: absolute; inset: 0; z-index: 2; pointer-events: none; }';

let stop: (() => void) | undefined;

/** Ends picking, if it's on (the profile tools feature stopping). */
export function stopGridSelect() {
  stop?.();
}

/** Turns picking posts on a profile's grids on or off (from the profile tools menu). */
export function toggleGridSelect() {
  if (stop) stop();
  else stop = start();
}

/** The shortcode of a grid tile: a post link in the page's main column, big enough to be a tile. */
function tileCode(a: Element | null | undefined): string | undefined {
  if (!(a instanceof HTMLAnchorElement) || !a.closest('main')) return;
  const code = shortcodeFromHref(a.getAttribute('href'));
  return code && a.getBoundingClientRect().width >= MIN_TILE ? code : undefined;
}

function start(): () => void {
  const owner = currentRoute().username;
  const username = owner ?? 'instagram';
  // Shortcodes in the order picked; kept across the profile's tabs (posts, reels, tagged).
  const picked = new Set<string>();
  const marks = new Map<HTMLAnchorElement, { host: HTMLElement; box: HTMLElement; code: string; tile: HTMLElement; position: string }>();

  const paint = (box: HTMLElement, on: boolean) => {
    box.classList.toggle('is-on', on);
    box.firstElementChild!.innerHTML = on ? icon(ICONS.check, 16) : '';
  };

  const count = h('span', { class: 'ige-gsel__count', 'aria-live': 'polite' });
  const download = h('button', { class: 'ige-btn ige-btn--primary', type: 'button', onClick: () => openSelectedDownload([...picked], `${username}_selected`) }, 'Download');
  const update = () => {
    count.textContent = picked.size ? `${picked.size} selected` : 'Click posts to select them';
    download.disabled = !picked.size;
    for (const m of marks.values()) paint(m.box, picked.has(m.code));
  };
  const selectAll = () => {
    for (const m of marks.values()) if (m.host.isConnected) picked.add(m.code);
    update();
  };
  const bar = h(
    'div',
    { class: 'ige-gsel', role: 'toolbar', 'aria-label': 'Select posts' },
    count,
    h('button', { class: 'ige-btn ige-btn--ghost', type: 'button', onClick: selectAll }, 'Select all loaded'),
    h('button', { class: 'ige-btn ige-btn--ghost', type: 'button', onClick: () => (picked.clear(), update()) }, 'Clear'),
    download,
    h('button', { class: 'ige-btn ige-btn--ghost', type: 'button', onClick: () => toggleGridSelect() }, 'Done'),
  );
  uiLayer().append(bar);

  // A check mark over each tile, in our own host inside the tile's link.
  const scan = () => {
    for (const [a, m] of marks) {
      if (a.isConnected) continue;
      releaseHost(m.box);
      marks.delete(a);
    }
    for (const a of document.querySelectorAll<HTMLAnchorElement>('main a[href]')) {
      if (marks.has(a)) continue;
      const code = tileCode(a);
      if (!code) continue;
      const box = h('div', { class: 'ige-gsel__mark' }, h('span', { class: 'ige-gsel__check' }));
      const host = shadowHost('div', box, MARK_HOST_CSS);
      // An inline link gives an absolute child no box: anchor on its first block child, the tile.
      const tile = getComputedStyle(a).display === 'inline' && a.firstElementChild instanceof HTMLElement ? a.firstElementChild : a;
      const position = tile.style.position;
      if (getComputedStyle(tile).position === 'static') tile.style.position = 'relative';
      tile.append(host);
      marks.set(a, { host, box, code, tile, position });
      paint(box, picked.has(code));
    }
    update();
  };
  const offDom = onDomChange(scan);

  // While picking, a click on a tile toggles it instead of opening the post. Window capture runs
  // before Instagram's own handlers.
  const onClick = (e: MouseEvent) => {
    const a = (e.target as Element | null)?.closest?.('a');
    const code = tileCode(a);
    if (!code) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== 'click') return;
    if (picked.has(code)) picked.delete(code);
    else picked.add(code);
    update();
  };
  const types = ['click', 'auxclick'] as const;
  types.forEach((t) => window.addEventListener(t, onClick, true));

  const offRoute = onRouteChange((r) => {
    if (r.kind !== 'profile' || r.username !== owner) toggleGridSelect();
  });

  scan();
  return () => {
    stop = undefined;
    offDom();
    offRoute();
    types.forEach((t) => window.removeEventListener(t, onClick, true));
    for (const m of marks.values()) {
      releaseHost(m.box);
      m.host.remove();
      m.tile.style.position = m.position;
    }
    bar.remove();
  };
}

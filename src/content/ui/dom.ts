import css from './styles.css?inline';
import { addHost } from './hosts';

type Props =Record<string, unknown> & { class?: string; style?: Partial<CSSStyleDeclaration> | string };
type Child = Node | string | null | undefined | false;

/** Tiny hyperscript helper. `onX` props become event listeners. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c != null && c !== false) el.append(c);
  return el;
}

// ---------------- shadow hosts ----------------
// Instagram sees our UI only as a bare element; classes, styles and the theme live in a closed
// shadow root it can't look into. Manifest CSS would need marks on Instagram's DOM to hook onto.

const sheets = new Map<string, CSSStyleSheet>();
function sheet(text: string): CSSStyleSheet {
  let s = sheets.get(text);
  if (!s) {
    s = new CSSStyleSheet();
    s.replaceSync(text);
    sheets.set(text, s);
  }
  return s;
}

function addStyles(root: ShadowRoot, hostCss: string) {
  try {
    root.adoptedStyleSheets = [sheet(css), ...(hostCss ? [sheet(hostCss)] : [])];
    return;
  } catch {
    /* constructed sheets refused: fall back to a <style> inside the shadow root */
  }
  const style = document.createElement('style');
  style.textContent = css + hostCss;
  root.append(style);
}

let theme = 'system';
let glass = 'frosted';
let motion = true;
/** Top elements of our shadow roots; they carry the theme and the animations setting. */
const themed = new Set<HTMLElement>();

/** Instagram's own theme, for UI that sits inline in its page (the follow badge). */
const igTheme = () => (document.documentElement.classList.contains('__fb-dark-mode') ? 'dark' : 'light');
let igThemeWatched = false;

function applyLook(el: HTMLElement) {
  el.setAttribute('data-theme', theme);
  el.setAttribute('data-glass', glass);
  el.setAttribute('data-motion', motion ? 'on' : 'off');
  // Not :host-context(html.__fb-dark-mode): Firefox has no :host-context().
  el.setAttribute('data-ig-theme', igTheme());
  if (!igThemeWatched) {
    igThemeWatched = true;
    new MutationObserver(refreshLook).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
}

/** Stop theming `top` (see shadowHost): for hosts made and removed often, which would pile up here. */
export function releaseHost(top: HTMLElement) {
  themed.delete(top);
}

function refreshLook() {
  for (const el of themed) {
    if (el.isConnected) applyLook(el);
    else themed.delete(el);
  }
}

/** Our floating UI follows the extension's Appearance setting, not Instagram's own theme. */
export function setTheme(next: string) {
  theme = next;
  refreshLook();
}

/** The glass material of our UI: frosted, liquid or clear (see styles.css). */
export function setGlass(next: string) {
  glass = next;
  refreshLook();
}

/** Turns our UI's animations and transitions on or off. */
export function setMotion(on: boolean) {
  motion = on;
  refreshLook();
}

/** A bare `tag` element showing `top` in a closed shadow root. `hostCss` styles the host (`:host { … }`). */
export function shadowHost<K extends keyof HTMLElementTagNameMap>(tag: K, top: HTMLElement, hostCss = ''): HTMLElementTagNameMap[K] {
  const host = document.createElement(tag);
  const root = host.attachShadow({ mode: 'closed' });
  addStyles(root, hostCss);
  applyLook(top);
  themed.add(top);
  root.append(top);
  addHost(host);
  return host;
}

let layer: HTMLElement | undefined;

/** Fixed full-viewport layer that hosts all our floating UI. */
export function uiLayer(): HTMLElement {
  if (layer?.isConnected) return layer;
  layer = h('div', { class: 'ige-root ige-layer' });
  // A real (empty) box, so hit tests on our UI find the host (see isOwnUi), above Instagram's layers.
  (document.body ?? document.documentElement).append(shadowHost('div', layer, ':host { position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483000; }'));
  return layer;
}

export function icon(svgPath: string, size = 18): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svgPath}</svg>`;
}

export const ICONS = {
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  downloadAll: '<path d="M12 2v9"/><path d="m8 7 4 4 4-4"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 17.5h.01M11 17.5h.01"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/>',
  caption: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  zoom: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>',
  open: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
  pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z" fill="currentColor"/>',
  volume: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  mute: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>',
  loop: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  pip: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor"/>',
  fullscreen: '<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M17 11l2 2 4-4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
};

export function iconButton(name: keyof typeof ICONS, title: string, onClick: (e: MouseEvent) => void, extraClass = ''): HTMLButtonElement {
  return h('button', {
    class: `ige-btn ${extraClass}`.trim(),
    type: 'button',
    title,
    'aria-label': title,
    html: icon(ICONS[name]),
    onClick: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onClick(e);
    },
  });
}

/** An icon button that copies something and shows a check mark for a moment once it worked. */
export function copyButton(name: keyof typeof ICONS, title: string, copy: () => Promise<unknown>): HTMLButtonElement {
  let timer: number | undefined;
  const btn = iconButton(name, title, async () => {
    if ((await copy()) !== true) return;
    btn.innerHTML = icon(ICONS.check);
    clearTimeout(timer);
    timer = window.setTimeout(() => (btn.innerHTML = icon(ICONS[name])), 1500);
  });
  return btn;
}

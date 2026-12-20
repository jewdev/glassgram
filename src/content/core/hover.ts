import { isCommentGif, isOnTopLayer, isOwnUi, shortcodeFromHref } from './selectors';

/** An image, a video, or a grid tile painted as a background (the profile Reels tab has no <img>). */
export type MediaEl = HTMLImageElement | HTMLVideoElement | HTMLDivElement;

export interface Hovered {
  el: MediaEl;
  rect: DOMRect;
}

type Sub = (h: Hovered | null) => void;

const MIN_SIZE = 100;
const subs = new Set<Sub>();
let current: Hovered | null = null;
let pointer: { x: number; y: number } | null = null;
let frame = 0;
let hideTimer: number | undefined;
let started = false;

/** A post link's thumbnail drawn with an inline background-image, as on a profile's Reels tab. */
function isTile(e: Element): e is HTMLDivElement {
  return e instanceof HTMLDivElement && !!e.style.backgroundImage && !!shortcodeFromHref(e.closest('a')?.getAttribute('href'));
}

function isMedia(e: Element): e is MediaEl {
  if (!(e instanceof HTMLImageElement || e instanceof HTMLVideoElement || isTile(e))) return false;
  // Comment GIFs have their own "Save" item; the post toolbar would download the post instead.
  if (isOwnUi(e) || isCommentGif(e)) return false;
  const r = e.getBoundingClientRect();
  return r.width >= MIN_SIZE && r.height >= MIN_SIZE && isOnTopLayer(e);
}

function emit(next: Hovered | null) {
  current = next;
  subs.forEach((s) => s(next));
}

function evaluate() {
  frame = 0;
  if (!pointer) return;
  const stack = document.elementsFromPoint(pointer.x, pointer.y);
  const at = stack.findIndex(isMedia);
  // elementsFromPoint also lists what is painted over, e.g. the explore grid under a reel opened on top of it.
  const media = at >= 0 && !isCovered(stack.slice(0, at), stack[at].getBoundingClientRect()) ? (stack[at] as MediaEl) : undefined;
  const onOwnUi = stack.length > 0 && isOwnUi(stack[0]);

  if (media) {
    clearTimeout(hideTimer);
    hideTimer = undefined;
    const rect = visibleRect(media);
    if (media !== current?.el || !sameRect(rect, current.rect)) emit({ el: media, rect });
    return;
  }
  if (onOwnUi && current) {
    clearTimeout(hideTimer);
    hideTimer = undefined;
    return;
  }
  if (current && hideTimer === undefined) {
    hideTimer = window.setTimeout(() => {
      hideTimer = undefined;
      emit(null);
    }, 250);
  }
}

/** Whether a colour from getComputedStyle is (nearly) opaque: `rgb(…)`, or `rgba(…)` with alpha 0.9 or more. */
function isOpaque(color: string): boolean {
  const m = /^rgba?\(([^)]+)\)$/.exec(color.trim());
  if (!m) return false;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean);
  return parts.length < 4 || Number(parts[3]) >= 0.9;
}

/**
 * Whether any of `above` (elements painted over the media) hides it: an opaque box over at least half
 * of `rect`. Instagram's transparent tap layers and small buttons over a video don't count.
 */
export function isCovered(above: Element[], rect: DOMRect): boolean {
  const area = rect.width * rect.height;
  return above.some((e) => {
    if (isOwnUi(e)) return false;
    const r = e.getBoundingClientRect();
    const w = Math.min(r.right, rect.right) - Math.max(r.left, rect.left);
    const h = Math.min(r.bottom, rect.bottom) - Math.max(r.top, rect.top);
    return w > 0 && h > 0 && w * h >= area / 2 && isOpaque(getComputedStyle(e).backgroundColor);
  });
}

/**
 * The media's on-screen box, cut down to what its clipping ancestors actually show. Profile-grid
 * reels are taller than their tile and translated inside an `overflow: hidden` wrapper, so the raw
 * rect pokes out above/below the tile and anything anchored to it lands in the wrong place.
 */
function visibleRect(el: Element): DOMRect {
  let { left, top, right, bottom } = el.getBoundingClientRect();
  for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
    const cs = getComputedStyle(a);
    const clipX = cs.overflowX !== 'visible';
    const clipY = cs.overflowY !== 'visible';
    if (clipX || clipY) {
      const r = a.getBoundingClientRect();
      if (clipX) {
        left = Math.max(left, r.left);
        right = Math.min(right, r.right);
      }
      if (clipY) {
        top = Math.max(top, r.top);
        bottom = Math.min(bottom, r.bottom);
      }
    }
    if (cs.position === 'fixed') break;
  }
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

function sameRect(a: DOMRect, b: DOMRect) {
  return Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
}

function queue() {
  if (!frame) frame = requestAnimationFrame(evaluate);
}

function start() {
  started = true;
  document.addEventListener('mousemove', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    queue();
  }, { passive: true, capture: true });
  addEventListener('scroll', queue, { passive: true, capture: true });
  addEventListener('resize', queue, { passive: true });
  document.documentElement.addEventListener('mouseleave', () => {
    pointer = null;
    emit(null);
  });
}

export function onHover(sub: Sub): () => void {
  if (!started) start();
  subs.add(sub);
  return () => subs.delete(sub);
}

export function getHovered(): Hovered | null {
  if (current && !current.el.isConnected) current = null;
  return current;
}

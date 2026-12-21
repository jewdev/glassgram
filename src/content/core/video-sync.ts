import { isCovered } from './hover';
import { isOnTopLayer, isOwnUi } from './selectors';

// Instagram keeps its own playing/paused flag per video and flips it on each tap. When Glassgram
// plays or pauses a video behind its back, the flag goes stale: the next tap calls pause() on a
// paused video (or play() on a playing one) and nothing happens, so the user has to tap twice.
// Videos we touched are marked; a tap that leaves a marked video unchanged is toggled here.

/** Videos whose state Glassgram changed, so Instagram's flag may be stale. */
const stale = new WeakSet<HTMLVideoElement>();
let tap: { v: HTMLVideoElement; paused: boolean; muted: boolean } | null = null;
let started = false;

/** The interactive element a tap landed on, if it is a layer covering most of the video (not a small control). */
export function isTapLayer(target: Element, video: DOMRect): boolean {
  const c = target.closest('a, button, input, textarea, select, [role="button"]');
  if (!c) return true;
  if (c.matches('a, button, input, textarea, select')) return false;
  const r = c.getBoundingClientRect();
  return r.width >= video.width * 0.8 && r.height >= video.height * 0.8;
}

function onTapStart(e: MouseEvent) {
  tap = null;
  const t = e.target;
  if (!e.isTrusted || e.button !== 0 || !(t instanceof Element) || isOwnUi(t)) return;
  const stack = document.elementsFromPoint(e.clientX, e.clientY);
  const at = stack.findIndex((el) => el instanceof HTMLVideoElement);
  const v = stack[at] as HTMLVideoElement | undefined;
  if (!v || !stale.has(v) || isOwnUi(v)) return;
  // A video behind a dialog or an opaque page isn't what the user tapped.
  const r = v.getBoundingClientRect();
  if (!isOnTopLayer(v) || isCovered(stack.slice(0, at), r) || !isTapLayer(t, r)) return;
  tap = { v, paused: v.paused, muted: v.muted };
}

// Runs after Instagram's (React's root) click handler, which calls play()/pause() synchronously.
function onTapEnd() {
  const t = tap;
  tap = null;
  if (!t) return;
  // Instagram toggled it (or toggled sound instead): its flag matches the video again.
  if (t.v.paused !== t.paused || t.v.muted !== t.muted) {
    stale.delete(t.v);
    return;
  }
  if (t.v.paused) t.v.play().catch(() => {});
  else t.v.pause();
}

function markStale(v: HTMLVideoElement) {
  stale.add(v);
  if (started) return;
  started = true;
  window.addEventListener('click', onTapStart, true);
  window.addEventListener('click', onTapEnd);
}

/** Pause a video from Glassgram, keeping Instagram's own tap-to-pause working afterwards. */
export function pauseVideo(v: HTMLVideoElement) {
  markStale(v);
  v.pause();
}

/** Play a video from Glassgram, keeping Instagram's own tap-to-pause working afterwards. */
export function playVideo(v: HTMLVideoElement) {
  markStale(v);
  return v.play().catch(() => {});
}

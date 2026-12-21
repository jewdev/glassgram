// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { isTapLayer, pauseVideo } from '../src/content/core/video-sync';

const rect = new DOMRect(0, 0, 300, 400);

function el(html: string, r: DOMRect) {
  const wrap = document.createElement('div');
  wrap.innerHTML = html;
  const e = wrap.firstElementChild as HTMLElement;
  e.getBoundingClientRect = () => r;
  document.body.append(wrap);
  return e;
}

/** A video whose paused flag the test controls, under Instagram's full-size tap layer. */
function setup() {
  const v = document.createElement('video');
  let paused = false;
  Object.defineProperty(v, 'paused', { get: () => paused });
  v.pause = vi.fn(() => void (paused = true));
  v.play = vi.fn(() => ((paused = false), Promise.resolve()));
  v.getBoundingClientRect = () => rect;
  document.body.append(v);
  const layer = el('<div role="button"></div>', rect);
  document.elementsFromPoint = () => [layer, v];
  // A trusted click; happy-dom's isTrusted is false for dispatched events.
  const tap = (instagram: () => void) => {
    const e = new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 });
    Object.defineProperty(e, 'isTrusted', { value: true });
    layer.addEventListener('click', instagram, { once: true });
    layer.dispatchEvent(e);
  };
  return { v, tap };
}

describe('isTapLayer', () => {
  it('a full-size role=button layer is a tap layer', () => {
    expect(isTapLayer(el('<div role="button"><span></span></div>', rect).firstElementChild!, rect)).toBe(true);
  });
  it('a small control over the video is not', () => {
    expect(isTapLayer(el('<div role="button"></div>', new DOMRect(10, 10, 40, 40)), rect)).toBe(false);
  });
  it('a link or button is not', () => {
    expect(isTapLayer(el('<button></button>', rect), rect)).toBe(false);
  });
});

describe('tap after Glassgram paused a video', () => {
  it("plays it when Instagram's stale tap does nothing", () => {
    const { v, tap } = setup();
    pauseVideo(v);
    tap(() => v.pause()); // Instagram still thinks it's playing
    expect(v.paused).toBe(false);
    tap(() => v.play()); // Instagram now thinks it's paused: still stale, still toggles
    expect(v.paused).toBe(true);
  });

  it('leaves a video behind an open dialog alone', () => {
    const { v, tap } = setup();
    const dialog = el('<div role="dialog"></div>', new DOMRect(0, 0, 800, 600));
    pauseVideo(v);
    tap(() => {}); // a click on the dialog's empty area
    expect(v.paused).toBe(true);
    dialog.remove();
  });

  it("leaves it alone once Instagram's tap works", () => {
    const { v, tap } = setup();
    pauseVideo(v);
    tap(() => v.play());
    expect(v.paused).toBe(false);
    tap(() => v.pause());
    tap(() => {}); // no longer marked: a tap Instagram ignores stays ignored
    expect(v.paused).toBe(true);
  });
});

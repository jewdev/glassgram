// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { isCovered } from '../src/content/core/hover';

const video = new DOMRect(0, 0, 300, 400);

function box(rect: DOMRect, background: string): HTMLElement {
  const el = document.createElement('div');
  el.style.backgroundColor = background;
  el.getBoundingClientRect = () => rect;
  document.body.append(el);
  return el;
}

describe('isCovered', () => {
  it('nothing above: not covered', () => {
    expect(isCovered([], video)).toBe(false);
  });

  it('a page opened on top with an opaque background covers it', () => {
    expect(isCovered([box(new DOMRect(0, 0, 1600, 900), 'rgb(0, 0, 0)')], video)).toBe(true);
  });

  it("Instagram's transparent tap layers don't", () => {
    expect(isCovered([box(new DOMRect(0, 0, 300, 400), 'rgba(0, 0, 0, 0)')], video)).toBe(false);
  });

  it("a small opaque button over the video doesn't", () => {
    expect(isCovered([box(new DOMRect(10, 10, 80, 30), 'rgb(255, 255, 255)')], video)).toBe(false);
  });

  it('a nearly opaque backdrop covers it, a see-through one does not', () => {
    expect(isCovered([box(new DOMRect(0, 0, 1600, 900), 'rgba(0, 0, 0, 0.95)')], video)).toBe(true);
    expect(isCovered([box(new DOMRect(0, 0, 1600, 900), 'rgba(0, 0, 0, 0.5)')], video)).toBe(false);
  });
});

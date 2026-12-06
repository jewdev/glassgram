import { watchGlass, type GlassChoice } from './theme';

// Liquid glass: the edges of each .glass panel bend what is behind them, like the rim of a lens.
// An SVG displacement map per panel size, used through `backdrop-filter: url(#…)` (glass.css reads
// it from --lens). Only Chromium draws SVG filters in backdrop-filter; elsewhere Liquid stays a
// clearer frost.

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * How far each point of a `w`×`h` rounded rect (corner radius `r`) samples from, as RGBA bytes at
 * one pixel per `step` px: R and G hold x and y (128 = none), pointing inward within `rim` px of
 * the edge, strongest at the edge itself.
 */
export function lensMap(w: number, h: number, r: number, rim: number, step = 2): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const width = Math.max(1, Math.ceil(w / step));
  const height = Math.max(1, Math.ceil(h / step));
  const data = new Uint8ClampedArray(width * height * 4);
  const hw = w / 2;
  const hh = h / 2;
  r = Math.min(r, hw, hh);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const px = (i + 0.5) * step - hw;
      const py = (j + 0.5) * step - hh;
      const qx = Math.abs(px) - (hw - r);
      const qy = Math.abs(py) - (hh - r);
      // Distance in from the edge, and the outward direction there.
      let depth: number;
      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy) || 1;
        depth = r - len;
        nx = (qx / len) * Math.sign(px);
        ny = (qy / len) * Math.sign(py);
      } else if (qx > qy) {
        depth = r - qx;
        nx = Math.sign(px);
      } else {
        depth = r - qy;
        ny = Math.sign(py);
      }
      const m = depth >= rim || depth < 0 ? 0 : (1 - depth / rim) ** 2;
      const o = (j * width + i) * 4;
      data[o] = 128 - nx * m * 127;
      data[o + 1] = 128 - ny * m * 127;
      data[o + 2] = 128;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

let defs: SVGSVGElement | undefined;
let serial = 0;
const set = (el: Element, attrs: Record<string, string>) => Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));

/** Points `filter` (made on first use) at a lens for a `w`×`h` panel with corner radius `r`. */
function drawLens(filter: SVGFilterElement | undefined, w: number, h: number, r: number): SVGFilterElement | undefined {
  const rim = Math.min(22, Math.min(w, h) / 3);
  const map = lensMap(w, h, r, rim);
  const canvas = document.createElement('canvas');
  canvas.width = map.width;
  canvas.height = map.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return filter;
  ctx.putImageData(new ImageData(map.data, map.width, map.height), 0, 0);
  if (!defs) {
    defs = document.createElementNS(SVG_NS, 'svg');
    defs.setAttribute('aria-hidden', 'true');
    defs.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    document.body.append(defs);
  }
  if (!filter) {
    filter = document.createElementNS(SVG_NS, 'filter');
    filter.id = `lens-${++serial}`;
    filter.append(document.createElementNS(SVG_NS, 'feImage'), document.createElementNS(SVG_NS, 'feDisplacementMap'));
    defs.append(filter);
  }
  const [img, shift] = filter.children;
  set(filter, { x: '0', y: '0', width: String(w), height: String(h), filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  set(img, { href: canvas.toDataURL(), x: '0', y: '0', width: String(w), height: String(h), preserveAspectRatio: 'none', result: 'map' });
  set(shift, { in: 'SourceGraphic', in2: 'map', scale: String(Math.round(rim * 1.1)), xChannelSelector: 'R', yChannelSelector: 'G' });
  return filter;
}

/** Firefox draws no SVG filter in backdrop-filter (and reduced transparency turns glass solid). */
const supported = () => !navigator.userAgent.includes('Firefox/') && !matchMedia('(prefers-reduced-transparency: reduce)').matches;

/** Gives every `.glass` panel, now and later, a lens for its size. Returns a stop function. */
export function startLenses(selector = '.glass'): () => void {
  if (!supported()) return () => {};
  const lenses = new Map<HTMLElement, SVGFilterElement>();
  const drawn = new Map<HTMLElement, string>(); // the size each lens was drawn for
  const observed = new Set<HTMLElement>();
  const fit = (el: HTMLElement) => {
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    const lens = lenses.get(el);
    if (!el.isConnected || w < 8 || h < 8 || w * h > 4_000_000) {
      el.style.removeProperty('--lens');
      if (!el.isConnected) {
        lens?.remove();
        lenses.delete(el);
        drawn.delete(el);
        observed.delete(el);
        sizes.unobserve(el);
      }
      return;
    }
    const r = Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
    const size = `${w}x${h}r${r}`;
    if (lens && drawn.get(el) === size) return;
    drawn.set(el, size);
    const filter = drawLens(lens, w, h, r);
    if (!filter) return;
    lenses.set(el, filter);
    el.style.setProperty('--lens', `url(#${filter.id})`);
  };
  // Drawing a map takes a few ms: wait until a resize, or a burst of new panels, settles. Observing a
  // panel reports its size once, which draws its first lens.
  const pending = new Set<HTMLElement>();
  let timer = 0;
  const sizes = new ResizeObserver((entries) => {
    entries.forEach((e) => pending.add(e.target as HTMLElement));
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      pending.forEach(fit);
      pending.clear();
    }, 120);
  });
  const scan = () => {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (observed.has(el)) continue;
      observed.add(el);
      sizes.observe(el);
    }
    // Panels the page removed: drop their lenses.
    for (const el of observed) if (!el.isConnected) fit(el);
  };
  const added = new MutationObserver(scan);
  added.observe(document.body, { childList: true, subtree: true });
  scan();
  return () => {
    added.disconnect();
    sizes.disconnect();
    clearTimeout(timer);
    for (const [el, lens] of lenses) {
      el.style.removeProperty('--lens');
      lens.remove();
    }
    lenses.clear();
    drawn.clear();
    observed.clear();
  };
}

/** Starts the lenses while the glass is Liquid and stops them otherwise; `onChange` sees every change. */
export function followGlass(onChange?: (choice: GlassChoice) => void) {
  let stop: (() => void) | undefined;
  watchGlass((choice) => {
    onChange?.(choice);
    if (choice === 'liquid') stop ??= startLenses();
    else {
      stop?.();
      stop = undefined;
    }
  });
}

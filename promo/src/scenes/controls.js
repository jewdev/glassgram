import { h, prog, ease, kf, lerp, style, vis, clamp, pointIn } from '../lib.js';
import { SCENES, FE, VI, PR, SE, GL } from '../timeline.js';
import { caption, chips, cursor, ggButton, ggIcon, ggLayer } from '../kit.js';
import { browserWindow, navRail, avatarEl, igIcon, PEOPLE } from '../ig.js';
import { ocean, lake } from '../art.js';
import { homeFeed } from './intro.js';

const P = PEOPLE;
window.PROMO_SETTINGS = {
  feed: { 'declutter.ads': false },
  glass: {},
  privacy: {},
  settings: {},
  popup: {},
};

// The settings scene shows the one-click update to v2.0.0 as a v1.9.0 install sees it: the real
// release (notes, assets and digest from GitHub), held in the same storage the background check fills.
const V200_NOTES = [
  '## New',
  "- **Glass:** Three looks for Glassgram's settings page, popup, toolbars and dialogs: **Frosted**, **Liquid** and **Clear**",
  '- **Top posts:** Sort the posts or reels a profile loaded by likes, comments or views',
  '- **Messages:** Export an open chat as a web page, optionally with its photos and videos',
  "- **Download:** Download a profile's current stories and its highlights",
  '- **Video:** Press `P` for picture in picture',
].join('\n');
const V200 = 'https://github.com/jewdev/glassgram/releases';
window.PROMO_VERSION = { settings: '1.9.0' };
window.PROMO_LOCAL = {
  settings: {
    updates: {
      releases: [
        {
          version: '2.0.0',
          name: 'v2.0.0',
          notes: V200_NOTES,
          url: `${V200}/tag/v2.0.0`,
          zipUrl: `${V200}/download/v2.0.0/glassgram.zip`,
          zipSha256: '1e42dc6852348adc1b2c6a411a42403f10ba408625bf10c8efd120af631a8acc',
          zipSigUrl: `${V200}/download/v2.0.0/glassgram.zip.sig`,
          publishedAt: '2026-12-07T20:40:38Z',
        },
      ],
      checkedAt: 0,
    },
  },
};
// What src/content/health.ts reports on each page of the full check, with the default settings.
const checks = (rows) => rows.map(([id, label, status, detail]) => ({ id, label, status, detail }));
window.PROMO_HEALTH = {
  home: checks([
    ['session', 'Logged in', 'ok', 'Instagram session found.'],
    ['page', 'Page script', 'ok', 'Connected.'],
    ['relay', "Instagram's page data", 'ok', 'Found and readable.'],
    ['cooldown', 'Rate limit', 'ok', 'Not rate-limited.'],
    ['feed', 'Post layout', 'ok', 'Recognized 4 of 4 posts on screen.'],
    ['media', 'Post data', 'ok', 'Read the media of a post on screen (4 files).'],
    ['nav', 'Navigation', 'ok', 'Found the Reels and Explore links.'],
    ['stories', 'Stories tray', 'ok', 'Found the stories at the top of the feed.'],
    ['sidebar', 'Suggested accounts', 'ok', 'Found the suggested accounts list.'],
  ]),
  post: checks([
    ['feed', 'Post layout', 'ok', 'Found the post on this page.'],
    ['media', 'Post data', 'ok', 'Read the media of a post on screen (4 files).'],
    ['comments', 'Comments', 'ok', 'Found 12 comments with their text.'],
  ]),
  profile: checks([
    ['profile', 'Profile layout', 'ok', 'Found the profile header, picture and username.'],
    ['profile-page', 'Profile lookup', 'ok', "Read the account's id and picture from its profile page."],
    ['bulk', 'Bulk download', 'skip', 'Bulk download is off.'],
  ]),
  reels: checks([['reels', 'Reels player', 'ok', 'Found the reel video.']]),
  explore: checks([['explore', 'Explore grid', 'ok', 'Found 24 posts in the grid.']]),
  direct: checks([['direct', 'Messages', 'ok', "Opened your inbox. The check doesn't open a chat, so nothing is marked as read."]]),
};

/** The built extension page (dist/), running for real inside an iframe with the chrome.* shim. */
export function extFrame(name, src, w, height) {
  const iframe = h('iframe', { class: 'frame', name, src, width: String(w), height: String(height), style: { width: `${w}px`, height: `${height}px` } });
  const ready = new Promise((ok) => iframe.addEventListener('load', () => setTimeout(ok, 300)));
  return { iframe, ready, doc: () => iframe.contentDocument };
}

/** Width of the real toolbar popup (body width in src/popup/popup.css). */
export const POPUP_W = 440;

/** Flip a real switch on the video's clock: knob animates via --p, the checkbox changes at the midpoint. `prefix` is `set-` on the settings page, `quick-` in the popup. */
function driveSwitch(doc, key, t, t0, from = false, prefix = 'set-') {
  const input = doc?.getElementById(`${prefix}${key}`);
  if (!input) return null;
  const sw = input.parentElement;
  const p = prog(t, t0, t0 + 0.28, ease.out);
  const v = from ? 1 - p : p;
  sw.style.setProperty('--p', String(v));
  sw.style.setProperty('--press', String(clamp(1 - Math.abs(t - t0 - 0.05) / 0.14)));
  const want = from ? p < 0.5 : p >= 0.5;
  if (input.checked !== want) {
    input.checked = want;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return sw;
}

function scrollTo(doc, y) {
  const se = doc?.scrollingElement;
  if (se && Math.abs(se.scrollTop - y) > 0.5) se.scrollTop = y;
}
/** Type `text` into a real input on the video's clock: one more letter every `step` seconds from t0. */
function typeInto(input, text, t, t0, step = 0.08) {
  if (!input) return;
  const v = text.slice(0, Math.max(0, Math.min(text.length, Math.floor((t - t0) / step) + 1)) * (t >= t0 ? 1 : 0));
  if (input.value !== v) input.value = v;
}
const secTop = (doc, id) => {
  const el = doc?.getElementById(id);
  return el ? el.getBoundingClientRect().top + doc.scrollingElement.scrollTop : 0;
};

// ======================= Cleaner feed =======================
export function feed() {
  const [start, end] = SCENES.feed;
  const root = h('div');
  const cap = caption({ eyebrow: 'Feed', icon: 'feed', title: 'Your feed. *Your rules.', x: 110, y: 64, width: 1100, size: 70 });
  const home = homeFeed({ w: 1040, h: 800, sponsoredFirst: true, giveaway: true });
  style(home.el, { left: '110px', top: '250px' });
  const sw = browserWindow({ w: 640, h: 960, url: 'chrome-extension://glassgram/src/options/index.html', title: 'Glassgram · Settings', favicon: 'gg' });
  style(sw.el, { left: '1190px', top: '60px' });
  // v2 shows one group at a time: the address picks Feed
  const fr = extFrame('feed', '/src/options/index.html#feed', 640, 960 - 84);
  sw.view.append(fr.iframe);
  const cur = cursor(root);
  root.append(cap.el, home.el, sw.el, cur.el);

  const keys = ['declutter.ads', 'declutter.suggested', 'declutter.sidebarSuggestions', 'declutter.storiesTray', 'declutter.reelsTab', 'declutter.exploreTab'];
  const targets = [home.posts.sponsored, home.posts.suggested, home.side, home.tray, home.rail.querySelector('[data-nav=reels]'), home.rail.querySelector('[data-nav=explore]')];
  const flash = targets.map((el) => {
    const f = h('div', { class: 'abs', style: { inset: '0', borderRadius: '8px', background: 'rgb(255 110 110 / 0.16)', boxShadow: 'inset 0 0 0 2px rgb(255 130 120 / 0.9)', pointerEvents: 'none', zIndex: '5' } });
    el.style.position = 'relative';
    el.append(f);
    return f;
  });
  let natural = null;
  let naturalGv = 0;
  const gvFlash = h('div', { class: 'abs', style: { inset: '0', borderRadius: '8px', background: 'rgb(255 110 110 / 0.16)', boxShadow: 'inset 0 0 0 2px rgb(255 130 120 / 0.9)', pointerEvents: 'none', zIndex: '5' } });
  home.posts.giveaway.style.position = 'relative';
  home.posts.giveaway.append(gvFlash);

  return {
    root,
    ready: fr.ready,
    update(t) {
      cap.update(t, start + 0.2);
      const doc = fr.doc();
      const muteIn = doc?.getElementById('set-declutter.muteWords');
      // keep the control in use in view: scroll from one to the next between beats
      const beats = [[FE.toggles[0], keys[0]], [FE.toggles[1], keys[1]], [FE.mute, null], [FE.toggles[2], keys[2]], [FE.toggles[3], keys[3]], [FE.toggles[4], keys[4]], [FE.toggles[5], keys[5]]];
      const yOf = (k) => {
        const el = k ? doc?.getElementById(`set-${k}`) : muteIn;
        return el ? Math.max(0, el.getBoundingClientRect().top + doc.scrollingElement.scrollTop - 380) : 0;
      };
      if (doc) scrollTo(doc, kf(t, [[start, secTop(doc, 'feed') - 12], ...beats.map(([b, k]) => [b - 0.15, yOf(k), ease.inOut])]));
      natural ??= targets.map((el) => ({ h: el.offsetHeight, w: el.offsetWidth }));
      const switches = keys.map((k, i) => driveSwitch(doc, k, t, FE.toggles[i]));
      // mute a word: typed into the real field; the post that mentions it folds away like an ad
      typeInto(muteIn, 'giveaway', t, FE.mute);
      const ms = doc?.getElementById('mute-status');
      if (ms) ms.textContent = t >= FE.muted ? 'Muting 1 word.' : 'Nothing muted.';
      if (muteIn) muteIn.style.boxShadow = t >= FE.mute - 0.1 && t < FE.muted + 0.3 ? '0 0 0 2px rgb(157 156 255 / 0.6)' : '';
      const gv = home.posts.giveaway;
      naturalGv ||= gv.offsetHeight;
      const gc = prog(t, FE.muted + 0.15, FE.muted + 0.7, ease.inOut);
      const gfl = prog(t, FE.muted - 0.05, FE.muted + 0.1) * (1 - prog(t, FE.muted + 0.2, FE.muted + 0.4));
      vis(gvFlash, gfl);
      style(gv, { opacity: String(1 - gc), height: gc ? `${naturalGv * (1 - gc)}px` : '', marginBottom: gc ? `${14 * (1 - gc)}px` : '', paddingBottom: gc ? `${18 * (1 - gc)}px` : '', borderBottomWidth: gc > 0.95 ? '0' : '' });
      targets.forEach((el, i) => {
        const t0 = FE.toggles[i] + 0.12;
        const fl = prog(t, t0, t0 + 0.15) * (1 - prog(t, t0 + 0.35, t0 + 0.55));
        vis(flash[i], fl);
        const c = prog(t, t0 + 0.3, t0 + 0.85, ease.inOut);
        if (el === home.side) {
          style(el, { opacity: String(1 - c), transform: `translateX(${c * 30}px)`, width: `${natural[i].w * (1 - c)}px`, flex: 'none' });
          el.parentElement.style.gap = `${64 * (1 - c)}px`;
        } else if (el.dataset.nav) {
          style(el, { opacity: String(1 - c), height: `${48 * (1 - c)}px`, marginTop: `${-6 * c}px`, transform: `scale(${1 - c * 0.4})` });
        } else {
          style(el, { opacity: String(1 - c), height: c ? `${natural[i].h * (1 - c)}px` : '', marginBottom: c ? `${14 * (1 - c)}px` : '', paddingBottom: c ? `${18 * (1 - c)}px` : '', borderBottomWidth: c > 0.95 ? '0' : '' });
        }
      });
      const path = [[start + 0.3, { x: 1240, y: 900 }]];
      FE.toggles.forEach((t0, i) => {
        const at = () => pointIn(switches[i] ?? sw.view, root, 0.5, 0.55);
        if (i === 2) {
          const mt = () => pointIn(muteIn ?? sw.view, root, 0.3, 0.6);
          path.push([FE.mute - 0.15, mt], [FE.muted + 0.2, mt]);
        }
        path.push([t0 - 0.12, at], [t0 + 0.25, at]);
      });
      path.push([end + 0.5, { x: 1500, y: 980 }]);
      cur.update(t, { path, clicks: [...FE.toggles, FE.mute - 0.08], shapes: [[0, 'hand'], [FE.mute - 0.2, 'arrow'], [FE.toggles[2] - 0.3, 'hand']], show: [start + 0.3, end + 1] });
      // the feed window leans forward once it's clean
      const z = kf(t, [[start, 1], [FE.toggles[5] + 0.6, 1], [end + 0.3, 1.05]]);
      style(home.el, { transformOrigin: '30% 40%', transform: `scale(${z})` });
    },
  };
}

// ======================= Video controls =======================
export function video() {
  const [start, end] = SCENES.video;
  const root = h('div');
  const cap = caption({ eyebrow: 'Video', icon: 'play', title: ['More', '*control.'], sub: 'Seek, speed, volume, loop and picture in picture (press P) on every video and reel. Reels can move on by themselves when one ends.', x: 1290, y: 260, width: 520 });
  const win = browserWindow({ w: 1100, h: 840, url: 'instagram.com/reels/DBq2Rt7wN/' });
  style(win.el, { left: '110px', top: '120px' });
  const vh = 840 - 84;
  const ch = vh - 36;
  // wider than 9:16 so the full control bar (with picture in picture and fullscreen) fits
  const cw = Math.round(ch * 0.66);
  const cl = Math.round((1100 - 74 - cw) / 2) + 74 - 30;
  const art = h('div', { class: 'abs', style: { inset: '0' } });
  const vid = h('div', { class: 'ig-card', style: { left: `${cl}px`, top: '18px', width: `${cw}px`, height: `${ch}px`, borderRadius: '8px' } }, art);
  const side = h(
    'div',
    { class: 'ig-reel__side', style: { left: `${cl + cw + 22}px`, bottom: '40px' } },
    h('div', { html: igIcon('heart', 28) + '<span>48.2K</span>' }),
    h('div', { html: igIcon('comment', 28) + '<span>612</span>' }),
    h('div', { html: igIcon('share', 26) }),
    h('div', { html: igIcon('save', 26) }),
    h('div', { html: igIcon('more', 26) }),
    avatarEl(P.mara, 30),
  );
  const capt = h('div', { class: 'ig-reel__cap', style: { bottom: '120px' } }, h('div', { class: 'ig-reel__who' }, avatarEl(P.mara, 32), P.mara.user, h('em', {}, 'Follow')), h('div', {}, 'Golden hour on the coast ☀️'));
  vid.append(capt);
  const ig = h('div', { class: 'ig' }, navRail({ active: 'reels' }), h('div', { style: { position: 'absolute', inset: '0' } }, vid, side));
  win.view.append(ig);

  // the real control bar (src/content/features/video-controls.ts)
  const layer = ggLayer(win.view);
  const SPEEDS = ['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2', '3'];
  const playBtn = h('button', { class: 'ige-btn ige-btn--sm', type: 'button', html: ggIcon('pause', 16) });
  const time = h('span', { class: 'ige-vbar__time' }, '0:00 / 0:24');
  const seek = h('input', { class: 'ige-range ige-vbar__seek', type: 'range', min: '0', max: '1000', value: '0', step: '1' });
  const speed = h('select', { class: 'ige-vbar__speed' }, ...SPEEDS.map((v) => h('option', { value: v }, `${v}×`)));
  const muteBtn = h('button', { class: 'ige-btn ige-btn--sm', type: 'button', html: ggIcon('volume', 16) });
  const vol = h('input', { class: 'ige-range ige-vbar__vol', type: 'range', min: '0', max: '1', step: '0.05', value: '1' });
  const loopBtn = h('button', { class: 'ige-btn ige-btn--sm is-active', type: 'button', html: ggIcon('loop', 16) });
  const pipBtn = h('button', { class: 'ige-btn ige-btn--sm', type: 'button', title: 'Picture in picture', html: ggIcon('pip', 16) });
  const fsBtn = h('button', { class: 'ige-btn ige-btn--sm', type: 'button', title: 'Fullscreen', html: ggIcon('fullscreen', 16) });
  const bar = h('div', { class: 'ige-vbar' }, playBtn, time, seek, speed, muteBtn, vol, loopBtn, pipBtn, fsBtn);
  // picture in picture: the browser's floating window over the desktop, and the P key that opens it
  const pipArt = h('div', { class: 'abs', style: { inset: '0' } });
  const pipWin = h('div', { class: 'abs', style: { left: '1440px', top: '700px', width: '400px', height: '225px', borderRadius: '12px', overflow: 'hidden', background: '#000', boxShadow: '0 30px 70px -10px rgb(0 0 0 / 0.8), 0 0 0 1px rgb(255 255 255 / 0.12)', zIndex: '30' } }, pipArt);
  const pKey = h('kbd', { class: 'abs', style: { left: '1290px', top: '760px', minWidth: '64px', height: '64px', display: 'grid', placeItems: 'center', borderRadius: '14px', background: '#2a2d3d', boxShadow: '0 5px 0 #0b0c12, inset 0 1px 0 rgb(255 255 255 / 0.16)', font: '700 30px/1 var(--text)', color: '#fff' } }, 'P');
  layer.append(bar);
  const tag = (text) => h('div', { class: 'abs', style: { padding: '6px 12px', borderRadius: '999px', background: 'rgb(30 32 44 / 0.85)', boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.2), 0 8px 20px rgb(0 0 0 / 0.4)', font: '600 13px/1 var(--text)', color: '#fff', whiteSpace: 'nowrap', zIndex: '9' } }, text);
  const tags = { seek: tag('Seek'), speed: tag('Speed'), vol: tag('Volume'), loop: tag('Loop') };
  Object.values(tags).forEach((el) => layer.append(el));
  const cur = cursor(win.view);
  root.append(cap.el, win.el, pipWin, pKey);

  const D = 24;
  const rateAt = (t) => (t >= VI.speed[1] ? 2 : t >= VI.speed[0] ? 1.5 : 1);
  /** Video position (s): plays at the current rate, jumps while the seek bar is dragged. */
  function videoTime(t) {
    const base = 7;
    if (t < VI.seekFrom) return base + Math.max(0, t - start);
    const atSeek = base + (VI.seekFrom - start);
    const target = 17;
    if (t < VI.seekTo) return lerp(atSeek, target, ease.inOut(clamp((t - VI.seekFrom) / (VI.seekTo - VI.seekFrom))));
    let v = target;
    let t0 = VI.seekTo;
    for (const s of [...VI.speed, Infinity]) {
      const t1 = Math.min(t, s);
      if (t1 > t0) v += (t1 - t0) * rateAt(t0 + 0.0001);
      t0 = Math.max(t0, t1);
      if (t <= s) break;
    }
    return v % D;
  }
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  return {
    root,
    update(t) {
      cap.update(t, start + 0.25);
      const vt = videoTime(t);
      art.innerHTML = ocean({ t: vt * 0.8 });
      // bar geometry exactly as video-controls.ts places it over the hovered video
      const r = { left: cl, top: 18, right: cl + cw, bottom: 18 + ch };
      style(bar, { left: `${r.left + 8}px`, width: `${r.right - r.left - 16}px`, top: `${r.bottom - 44}px` });
      vis(bar, prog(t, VI.hover, VI.hover + 0.14));
      time.textContent = `${fmt(vt)} / ${fmt(D)}`;
      seek.value = String(Math.round((vt / D) * 1000));
      speed.value = String(rateAt(t));
      vol.value = String(kf(t, [[VI.volFrom, 1], [VI.volTo, 0.4, ease.inOut]]));
      speed.style.boxShadow = Math.abs(t - VI.speed[0]) < 0.25 || Math.abs(t - VI.speed[1]) < 0.25 ? '0 0 0 2px rgb(255 255 255 / 0.7)' : '';

      const showTag = (el, anchor, a, b) => {
        const p = Math.min(prog(t, a, a + 0.25, ease.outBack), 1 - prog(t, b, b + 0.25));
        const pt = pointIn(anchor, win.view, 0.5, 0);
        vis(el, clamp(p));
        el.style.transform = `translate(calc(${pt.x}px - 50%), ${pt.y - 40 - p * 6}px)`;
        el.style.left = '0';
        el.style.top = '0';
      };
      showTag(tags.seek, seek, VI.seekFrom, VI.seekTo + 0.4);
      showTag(tags.speed, speed, VI.speed[0], VI.speed[1] + 0.35);
      showTag(tags.vol, vol, VI.volFrom, VI.volTo + 0.3);
      showTag(tags.loop, loopBtn, VI.loop, VI.pip - 0.2);
      // P: the video pops out into its own window; the bar marks the button active
      const kp = clamp(1 - Math.abs(t - VI.pip) / 0.12);
      const kIn = prog(t, VI.pip - 0.5, VI.pip - 0.25, ease.outBack);
      vis(pKey, kIn);
      style(pKey, { transform: `translateY(${(1 - kIn) * 14 + kp * 4}px)`, boxShadow: `0 ${5 - kp * 4}px 0 #0b0c12, inset 0 1px 0 rgb(255 255 255 / 0.16)`, background: kp > 0.3 ? '#3a3d52' : '#2a2d3d' });
      pipBtn.classList.toggle('is-active', t >= VI.pip);
      const pp = prog(t, VI.pip + 0.05, VI.pip + 0.5, ease.outQuart);
      vis(pipWin, pp);
      pipWin.style.transform = `translateY(${(1 - pp) * 30}px) scale(${lerp(0.85, 1, pp)})`;
      if (pp > 0) pipArt.innerHTML = ocean({ w: 1600, h: 900, t: vt * 0.8 });

      const seekPt = (f) => () => {
        const a = pointIn(seek, win.view, 0, 0.5);
        const b = pointIn(seek, win.view, 1, 0.5);
        return { x: lerp(a.x, b.x, f), y: a.y };
      };
      const volPt = (f) => () => {
        const a = pointIn(vol, win.view, 0.04, 0.5);
        const b = pointIn(vol, win.view, 0.96, 0.5);
        return { x: lerp(a.x, b.x, f), y: a.y };
      };
      const f0 = (7 + (VI.seekFrom - start)) / D;
      cur.update(t, {
        path: [
          [start + 0.3, { x: 820, y: 560 }],
          [VI.hover, { x: cl + cw * 0.6, y: 520 }],
          [VI.seekFrom - 0.05, seekPt(f0)],
          [VI.seekFrom + 0.05, seekPt(f0)],
          [VI.seekTo, seekPt(17 / D)],
          [VI.speed[0] - 0.1, () => pointIn(speed, win.view, 0.5, 0.55)],
          [VI.speed[1] + 0.2, () => pointIn(speed, win.view, 0.5, 0.55)],
          [VI.volFrom, volPt(1)],
          [VI.volTo, volPt(0.4)],
          [VI.loop - 0.05, () => pointIn(loopBtn, win.view, 0.5, 0.55)],
        ],
        clicks: [VI.seekFrom, ...VI.speed, VI.volFrom],
        shapes: [[0, 'arrow'], [VI.seekFrom - 0.2, 'hand']],
        show: [start + 0.3, end + 1],
      });
      // camera: push in on the bar so its 12px labels read at 1080p
      const z = kf(t, [[start, 1], [VI.hover, 1.0], [VI.seekFrom, 1.5], [end + 0.5, 1.56, ease.linear]]);
      style(win.view.firstElementChild, { transformOrigin: `${cl + cw / 2}px ${18 + ch - 30}px`, transform: `scale(${z})` });
      style(layer, { transformOrigin: `${cl + cw / 2}px ${18 + ch - 30}px`, transform: `scale(${z})` });
    },
  };
}

// ======================= Links + privacy =======================
export function privacy() {
  const [start, end] = SCENES.privacy;
  const root = h('div');
  const capA = caption({ eyebrow: 'Links', icon: 'link', title: ['Cleaner', '*links.'], sub: '“Copy link” drops utm_source, igsh and other tracking. Outbound links skip the l.instagram.com redirect.', x: 130, y: 300, width: 540 });
  const capB = caption({ eyebrow: 'Privacy', icon: 'shield', title: ['Privacy', '*first.'], sub: 'Block Instagram’s analytics requests. View stories without showing up in the viewer list — off until you turn it on.', x: 130, y: 300, width: 540 });

  // Instagram's own post-options menu, with "Copy link"
  const items = ['Report', 'Unfollow', 'Add to favourites', 'Go to post', 'Share to…', 'Copy link', 'Embed', 'About this account', 'Cancel'];
  const menu = h('div', { class: 'abs', style: { left: '960px', top: '150px', width: '400px', borderRadius: '14px', background: '#262626', overflow: 'hidden', font: '14px/1 -apple-system, "Segoe UI", sans-serif', color: '#f5f5f5', boxShadow: '0 40px 90px -30px rgb(0 0 0 / 0.9)' } }, ...items.map((txt, i) => h('div', { style: { height: '48px', display: 'grid', placeItems: 'center', borderTop: i ? '1px solid #363636' : '0', color: i < 2 ? '#ed4956' : '', fontWeight: i < 2 ? '700' : '400' } }, txt)));
  const copyRow = menu.children[5];
  const DIRTY = '?utm_source=ig_web_copy_link&igsh=MzRlODBiNWFlZA==';
  const clean = h('span', {}, 'https://www.instagram.com/p/DAx7Lm2pQ/');
  const dirty = h('span', { style: { display: 'inline-block', whiteSpace: 'nowrap', overflow: 'hidden', verticalAlign: 'bottom', borderRadius: '6px' } }, DIRTY);
  const url = h('div', { style: { font: '500 21px/1.5 Consolas, "Cascadia Mono", ui-monospace, monospace', color: '#e9ecf5', whiteSpace: 'nowrap', letterSpacing: '0' } }, clean, dirty);
  const okBadge = h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '8px', marginTop: '18px', padding: '8px 14px', borderRadius: '999px', background: 'rgb(94 227 154 / 0.14)', color: 'var(--ok)', font: '600 17px/1 var(--text)' }, html: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>Tracking removed' });
  const clip = h('div', { class: 'panel', style: { left: '720px', top: '640px', padding: '26px 30px', width: '1100px' } }, h('div', { style: { font: '600 15px/1 var(--text)', color: 'var(--ink-3)', marginBottom: '14px', letterSpacing: '0.02em' } }, 'CLIPBOARD'), url, okBadge);
  const curA = cursor(root);

  const win = browserWindow({ w: 1060, h: 880, url: 'chrome-extension://glassgram/src/options/index.html', title: 'Glassgram · Settings', favicon: 'gg' });
  style(win.el, { left: '760px', top: '110px' });
  const fr = extFrame('privacy', '/src/options/index.html#privacy', 1060, 880 - 84);
  win.view.append(fr.iframe);
  const curB = cursor(win.view);
  const partA = h('div', { class: 'abs', style: { inset: '0' } }, capA.el, menu, clip, curA.el);
  const partB = h('div', { class: 'abs', style: { inset: '0' } }, capB.el, win.el);
  root.append(partA, partB);

  return {
    root,
    ready: fr.ready,
    update(t) {
      // part A: copy link → tracking stripped
      const aOut = prog(t, PR.cut - 0.25, PR.cut + 0.25);
      style(partA, { opacity: String(1 - aOut), transform: `translateX(${-aOut * 60}px)`, display: aOut >= 1 ? 'none' : '' });
      if (aOut < 1) {
        capA.update(t, start + 0.25);
        const mp = prog(t, start + 0.35, start + 0.75, ease.outQuart) * (1 - prog(t, PR.copy + 0.25, PR.copy + 0.55));
        style(menu, { opacity: String(mp), transform: `scale(${lerp(1.06, 1, mp)})` });
        copyRow.style.background = t > PR.copy - 0.35 && t < PR.copy + 0.3 ? '#363636' : '';
        const cp = prog(t, PR.copy + 0.2, PR.copy + 0.7, ease.outQuart);
        style(clip, { opacity: String(cp), transform: `translateY(${lerp(30, -210, prog(t, PR.copy + 0.35, PR.copy + 1.0, ease.inOut))}px)` });
        const red = prog(t, PR.clean - 0.4, PR.clean - 0.2);
        style(dirty, { background: `rgb(255 90 90 / ${0.22 * red})`, color: red > 0 ? `color-mix(in srgb, #ff8a7a ${red * 100}%, #e9ecf5)` : '', textDecoration: red > 0.5 ? 'line-through' : 'none' });
        const shrink = prog(t, PR.clean, PR.clean + 0.5, ease.inOut);
        dirty.style.maxWidth = `${(1 - shrink) * 900}px`;
        dirty.style.opacity = String(1 - shrink);
        const ok = prog(t, PR.clean + 0.45, PR.clean + 0.8, ease.outBack);
        style(okBadge, { opacity: String(clamp(ok)), transform: `scale(${lerp(0.8, 1, ok)})` });
        curA.update(t, {
          path: [[start + 0.4, { x: 1300, y: 900 }], [PR.copy - 0.15, () => pointIn(copyRow, root, 0.5, 0.55)], [PR.copy + 0.6, () => pointIn(copyRow, root, 0.62, 0.7)]],
          clicks: [PR.copy],
          shapes: [[0, 'hand']],
          show: [start + 0.4, PR.copy + 0.6],
        });
      }
      // part B: the real privacy settings
      const bIn = prog(t, PR.cut - 0.1, PR.cut + 0.45, ease.outQuart);
      style(partB, { opacity: String(bIn), transform: `translateX(${(1 - bIn) * 60}px)`, display: bIn <= 0 ? 'none' : '' });
      if (bIn > 0) {
        capB.update(t, PR.cut);
        const doc = fr.doc();
        scrollTo(doc, secTop(doc, 'privacy') - 12);
        const swEl = driveSwitch(doc, 'privacy.anonStories', t, PR.toggle);
        curB.update(t, {
          path: [[PR.cut + 0.2, { x: 700, y: 640 }], [PR.toggle - 0.12, () => pointIn(swEl ?? win.view, win.view, 0.5, 0.55)], [end + 0.5, () => pointIn(swEl ?? win.view, win.view, 0.3, 1.6)]],
          clicks: [PR.toggle],
          shapes: [[0, 'hand']],
          show: [PR.cut + 0.2, end + 1],
        });
      }
    },
  };
}

// ======================= Settings showcase =======================
export function settings() {
  const [start, end] = SCENES.settings;
  const root = h('div');
  const capA = caption({ title: 'You choose what *Glassgram does.', x: 0, y: 58, width: 1920, size: 64 });
  const capB = caption({ title: 'Every feature has a *switch.', x: 0, y: 58, width: 1920, size: 64 });
  const capC = caption({ title: 'Checks itself. *Updates in one click.', x: 0, y: 58, width: 1920, size: 64 });
  capA.el.style.textAlign = capB.el.style.textAlign = capC.el.style.textAlign = 'center';
  const win = browserWindow({ w: 1500, h: 860, url: 'chrome-extension://glassgram/src/options/index.html', title: 'Glassgram · Settings', favicon: 'gg' });
  style(win.el, { left: '210px', top: '190px' });
  const fr = extFrame('settings', '/src/options/index.html', 1500, 860 - 84);
  win.view.append(fr.iframe);
  // the toolbar popup, anchored under the Glassgram icon like Chromium's extension popups
  const pop = extFrame('popup', '/src/popup/index.html', POPUP_W, 620);
  const popWrap = h('div', { class: 'abs', style: { left: `${1696 - POPUP_W}px`, top: '268px', width: `${POPUP_W}px`, height: '620px', borderRadius: '12px', overflow: 'hidden', background: '#080a12', boxShadow: '0 30px 70px -10px rgb(0 0 0 / 0.75), 0 0 0 1px rgb(255 255 255 / 0.1)' } }, pop.iframe);
  pop.iframe.style.position = 'static';
  const cur = cursor(root);
  root.append(capA.el, capB.el, capC.el, win.el, popWrap, cur.el);

  return {
    root,
    ready: Promise.all([fr.ready, pop.ready]),
    update(t) {
      capA.update(t, start + 0.15, SE.swap - 0.45);
      capB.update(t, SE.swap, SE.back - 0.45);
      capC.update(t, SE.back);
      const doc = fr.doc();
      const max = doc ? doc.scrollingElement.scrollHeight - doc.scrollingElement.clientHeight : 0;
      // down through the open group; back up to Upkeep's "Run check", then the results, then the update card
      const top = Math.max(0, secTop(doc, 'update') - 24);
      const runY = Math.max(0, secTop(doc, 'health-run') - 520);
      const resY = Math.max(0, secTop(doc, 'health') - 24);
      scrollTo(doc, kf(t, [[start + 0.4, top], [SE.popup + 0.2, max * 0.92, ease.inOut], [SE.back, max * 0.92], [SE.health - 0.25, runY, ease.inOut], [SE.health + 0.2, runY], [SE.health + 0.7, resY, ease.inOut], [SE.update - 0.45, resY], [SE.update - 0.1, top, ease.inOut]]));

      const pp = Math.min(prog(t, SE.popup, SE.popup + 0.3, ease.outQuart), 1 - prog(t, SE.popupClose, SE.popupClose + 0.2));
      style(popWrap, { opacity: String(pp), transform: `translateY(${(1 - pp) * -10}px) scale(${lerp(0.96, 1, pp)})`, transformOrigin: '90% 0', visibility: pp ? 'visible' : 'hidden' });
      const pdoc = pop.doc();
      if (pdoc) {
        pdoc.documentElement.style.background = '#080a12';
        // height of the real popup content, so the frame hugs it
        const hgt = pdoc.body.scrollHeight;
        if (hgt && Math.abs(popWrap.offsetHeight - hgt) > 1) {
          popWrap.style.height = `${hgt}px`;
          pop.iframe.style.height = `${hgt}px`;
        }
      }
      const tile = driveSwitch(pdoc, 'feed.followingOnly', t, SE.popupToggle, false, 'quick-');
      // the popup's "Find a setting" box (it opens the settings page with the search filled in)
      const find = pdoc?.getElementById('find');
      typeInto(find, 'mute', t, SE.find, 0.07);

      // the health check, run for real against the shim's Instagram tab ("Run again" runs the same check)
      const card = doc?.getElementById('health');
      if (card) {
        if (t >= SE.health && card.hidden && !card.dataset.running) {
          card.dataset.running = '1';
          doc.getElementById('health-again').click();
        } else if (t < SE.health && !card.hidden) {
          card.hidden = true;
          delete card.dataset.running;
          doc.getElementById('health-status').textContent = 'Not checked yet';
        }
        if (t < SE.health) delete card.dataset.running;
        const hp = prog(t, SE.health + 0.05, SE.health + 0.4, ease.outQuart);
        style(card, { opacity: String(hp), transform: `translateY(${(1 - hp) * 10}px)` });
      }
      const runBtn = doc?.getElementById('health-run');
      if (runBtn) runBtn.style.filter = Math.abs(t - SE.health) < 0.18 ? 'brightness(1.6)' : '';
      const install = doc?.getElementById('update-install');
      if (install) install.style.boxShadow = t >= SE.update ? `0 0 0 ${3 * prog(t, SE.update, SE.update + 0.25)}px rgb(157 156 255 / 0.55)` : '';

      const icon = win.el.querySelector('.win__gg');
      cur.update(t, {
        path: [
          [start + 0.5, { x: 1400, y: 980 }],
          [SE.popup - 0.12, () => pointIn(icon, root)],
          [SE.popup + 0.3, () => pointIn(icon, root)],
          [SE.popupToggle - 0.12, () => pointIn(tile ?? popWrap, root, 0.5, 0.55)],
          [SE.popupToggle + 0.15, () => pointIn(tile ?? popWrap, root, 0.5, 0.55)],
          [SE.find - 0.1, () => pointIn(find ?? popWrap, root, 0.35, 0.6)],
          [SE.popupClose + 0.1, () => pointIn(find ?? popWrap, root, 0.35, 0.6)],
          [SE.health - 0.12, () => pointIn(runBtn ?? win.view, root, 0.5, 0.55)],
          [SE.health + 0.3, () => pointIn(runBtn ?? win.view, root, 0.5, 0.55)],
          [SE.update, () => pointIn(install ?? win.view, root, 0.5, 0.6)],
          [end + 0.5, () => pointIn(install ?? win.view, root, 0.5, 0.6)],
        ],
        clicks: [SE.popup - 0.05, SE.popupToggle, SE.find - 0.05, SE.health],
        shapes: [[0, 'arrow'], [SE.popup - 0.3, 'hand']],
        show: [start + 0.5, end + 1],
      });
    },
  };
}

// ======================= Glass looks =======================
/** The look picked at video time t: Frosted, then each click in GL.looks (Liquid, Clear, back to Frosted). */
const lookAt = (t) => ['Frosted', 'Liquid', 'Clear', 'Frosted'][GL.looks.filter((c) => t >= c).length];

export function glass() {
  const [start, end] = SCENES.glass;
  const root = h('div');
  // one headline per look, named as it is picked (glass notes in release-notes/v2.0.0.md and styles.css)
  const caps = ['Glassgram 2.0. *Pick your glass.', '*Liquid bends the light at its edges.', '*Clear has no blur at all.', '*Frosted, the default.'].map((title) => {
    const c = caption({ title, x: 0, y: 58, width: 1920, size: 64 });
    c.el.style.textAlign = 'center';
    return c;
  });
  const win = browserWindow({ w: 1500, h: 860, url: 'chrome-extension://glassgram/src/options/index.html', title: 'Glassgram · Settings', favicon: 'gg' });
  style(win.el, { left: '210px', top: '190px' });
  const fr = extFrame('glass', '/src/options/index.html', 1500, 860 - 84);
  win.view.append(fr.iframe);
  const cur = cursor(root);
  root.append(...caps.map((c) => c.el), win.el, cur.el);

  return {
    root,
    ready: fr.ready,
    update(t) {
      const at = [start + 0.15, ...GL.looks];
      caps.forEach((c, i) => c.update(t, at[i], at[i + 1] === undefined ? Infinity : at[i + 1] - 0.45));
      const doc = fr.doc();
      const look = lookAt(t);
      // press the real Appearance → Glass control (renderSegmented() in options.ts) whenever the picked look differs
      const opts = [...(doc?.querySelectorAll('#glass .segmented__opt') ?? [])];
      const btn = (n) => opts.find((b) => b.title === n);
      const want = btn(look);
      if (want && want.getAttribute('aria-checked') !== 'true') want.click();
      const target = btn(lookAt(GL.looks.find((c) => t < c + 0.3) ?? Infinity)) ?? want;
      opts.forEach((b) => (b.style.transform = GL.looks.some((c) => Math.abs(t - c) < 0.1 && btn(lookAt(c + 0.01)) === b) ? 'scale(0.94)' : ''));
      const pt = () => pointIn(target ?? win.view, root, 0.5, 0.6);
      cur.update(t, {
        path: [[start + 0.4, { x: 1500, y: 980 }], ...GL.looks.flatMap((c) => [[c - 0.15, pt], [c + 0.3, pt]]), [end + 0.5, pt]],
        clicks: GL.looks,
        shapes: [[0, 'hand']],
        show: [start + 0.4, end + 1],
      });
      // camera: lean into the glass cards
      // small zoom, anchored at the window's bottom, so the headline stays clear
      const z = kf(t, [[start, 1], [end + 0.5, 1.06, ease.linear]]);
      style(win.el, { transformOrigin: '72% 100%', transform: `scale(${z})` });
    },
  };
}

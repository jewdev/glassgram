import { onHover } from '../core/hover';
import { pauseVideo, playVideo } from '../core/video-sync';
import { contextFor, resolveTarget } from '../core/resolve';
import { currentRoute } from '../core/router';
import { isOwnUi } from '../core/selectors';
import { getSettings } from '../core/state';
import { h, icon, ICONS, uiLayer } from '../ui/dom';
import { toast } from '../ui/toast';
import { comboFromEvent } from '../../shared/keys';
import { isTyping } from './shortcuts';
import type { Feature } from './types';

const VOLUME_KEY = 'video.volume';
const MUTED_KEY = 'video.muted';
const SPEEDS = ['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2', '3'];
/** Instagram re-mutes a video shortly after it starts; undo that within this window. */
const ENFORCE_MS = 1500;

/** Last audible level (never 0), so unmuting goes back to it. */
let savedVolume: number | undefined;
/** Whether the user left videos muted (volume button or slider at 0). Unset until they choose. */
let savedMuted: boolean | undefined;
const playedAt = new WeakMap<HTMLVideoElement, number>();
/** Videos whose speed the user changed manually — don't override them on play. */
const manualSpeed = new WeakSet<HTMLVideoElement>();
/** Loop state the user picked with the loop button, per video. */
const manualLoop = new WeakMap<HTMLVideoElement, boolean>();
/** When (and on which source) a video last reached its end, to catch Instagram restarting it. */
const endedAt = new WeakMap<HTMLVideoElement, { at: number; src: string }>();
/** Instagram restarts a finished video itself; a play this soon after `ended` with no user input is that. */
const REPLAY_MS = 1000;

function fmt(t: number) {
  if (!Number.isFinite(t)) return '0:00';
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Stories advance when their video ends, so a looping story video would replay forever. */
function onStoryRoute() {
  const k = currentRoute().kind;
  return k === 'stories' || k === 'highlight';
}

/** How far up from the video's bottom edge Instagram's story footer (reply box, like, share) can reach. */
const STORY_FOOTER_ABOVE = 140;
/** How far below the video's bottom edge the footer can start, when Instagram puts it under the video. */
const STORY_FOOTER_BELOW = 80;

/**
 * Bottom edge of Instagram's story footer controls around `v`, found by position rather than class names.
 * Picks the lowest control that starts near the video's bottom edge and overlaps it horizontally;
 * falls back to the video's own bottom edge when none is found.
 */
function storyFooterBottom(v: HTMLVideoElement, r: DOMRect): number {
  const root = v.closest('section') ?? document.body;
  let bottom = r.bottom;
  for (const el of root.querySelectorAll('textarea, input, button, [role="button"], a, svg')) {
    if (isOwnUi(el)) continue;
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height || b.height > 80) continue;
    if (b.right <= r.left || b.left >= r.right) continue;
    if (b.top < r.bottom - STORY_FOOTER_ABOVE || b.top >= r.bottom + STORY_FOOTER_BELOW) continue;
    bottom = Math.max(bottom, b.bottom);
  }
  return bottom;
}

function wantsLoop(v: HTMLVideoElement) {
  return manualLoop.get(v) ?? (onStoryRoute() ? false : getSettings()['video.loop']);
}

function applyDefaults(v: HTMLVideoElement) {
  const s = getSettings();
  if (!manualSpeed.has(v)) v.playbackRate = Number(s['video.speed']) || 1;
  v.loop = wantsLoop(v);
  if (s['video.rememberVolume']) applyVolume(v);
}

function applyVolume(v: HTMLVideoElement) {
  if (savedVolume !== undefined && Math.abs(v.volume - savedVolume) > 0.01) v.volume = savedVolume;
  if (savedMuted === undefined || v.muted === savedMuted) return;
  // Browsers pause a video unmuted before the user has interacted with the page; leave it muted then.
  if (!savedMuted && !navigator.userActivation?.hasBeenActive) return;
  v.muted = savedMuted;
}

export const videoControls: Feature = {
  id: 'video-controls',
  isEnabled: (s) => s['video.enabled'],
  start() {
    // Videos already on the page played before the saved volume loaded, so apply it once it arrives.
    chrome.storage.local
      .get([VOLUME_KEY, MUTED_KEY])
      .then((r) => {
        savedVolume = r[VOLUME_KEY] as number | undefined;
        savedMuted = r[MUTED_KEY] as boolean | undefined;
        document.querySelectorAll('video').forEach(applyDefaults);
      })
      .catch(() => {}); // extension reloaded under this tab: keep Instagram's own volume
    // Keep other tabs in step with the volume picked here.
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local') return;
      if (VOLUME_KEY in changes) savedVolume = changes[VOLUME_KEY].newValue as number | undefined;
      if (MUTED_KEY in changes) savedMuted = changes[MUTED_KEY].newValue as boolean | undefined;
    };
    chrome.storage.onChanged.addListener(onStorage);

    let lastInput = -Infinity;
    const onInput = () => (lastInput = performance.now());
    document.addEventListener('pointerdown', onInput, true);
    document.addEventListener('keydown', onInput, true);

    const onPlay = (e: Event) => {
      const v = e.target;
      if (!(v instanceof HTMLVideoElement)) return;
      const ended = endedAt.get(v);
      endedAt.delete(v);
      // Instagram loops by restarting the video from script, so the loop attribute alone isn't enough.
      if (ended && ended.src === v.currentSrc && !wantsLoop(v) && lastInput < ended.at && performance.now() - ended.at < REPLAY_MS) {
        pauseVideo(v);
        return;
      }
      playedAt.set(v, performance.now());
      applyDefaults(v);
    };
    document.addEventListener('play', onPlay, true);
    const onEnded = (e: Event) => {
      if (e.target instanceof HTMLVideoElement) endedAt.set(e.target, { at: performance.now(), src: e.target.currentSrc });
    };
    document.addEventListener('ended', onEnded, true);
    // Instagram can also turn the loop attribute back on after the video starts.
    const onTime = (e: Event) => {
      const v = e.target;
      if (v instanceof HTMLVideoElement && v.loop !== wantsLoop(v)) v.loop = wantsLoop(v);
    };
    document.addEventListener('timeupdate', onTime, true);
    // Instagram sets its own mute state right after a video starts; put the remembered one back.
    const onVolume = (e: Event) => {
      const v = e.target;
      if (!(v instanceof HTMLVideoElement) || !getSettings()['video.rememberVolume']) return;
      if (performance.now() - (playedAt.get(v) ?? -Infinity) < ENFORCE_MS) applyVolume(v);
    };
    document.addEventListener('volumechange', onVolume, true);
    document.querySelectorAll('video').forEach(applyDefaults);

    let video: HTMLVideoElement | null = null;
    let seeking = false;

    const playBtn = h('button', { class: 'ige-btn ige-btn--sm', type: 'button', title: 'Play / pause' });
    const time = h('span', { class: 'ige-vbar__time' }, '0:00 / 0:00');
    const seek = h('input', { class: 'ige-range ige-vbar__seek', type: 'range', min: '0', max: '1000', value: '0', step: '1', 'aria-label': 'Seek' });
    // A native <select> opens an OS-styled list that ignores the theme, so the speeds open in a glass menu.
    const speed = h('button', { class: 'ige-vbar__speed', type: 'button', title: 'Playback speed', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, '1×');
    // Beside the bar, not in it: the bar's backdrop blur would keep a nested menu from blurring the page.
    const speedMenu = h('div', { class: 'ige-dlmenu ige-speedmenu', role: 'menu', 'aria-label': 'Playback speed' });
    const muteBtn = h('button', { class: 'ige-btn ige-btn--sm', type: 'button', title: 'Mute / unmute' });
    const vol = h('input', { class: 'ige-range ige-vbar__vol', type: 'range', min: '0', max: '1', step: '0.05', value: '1', 'aria-label': 'Volume' });
    // The slider pops up over the volume button on hover, beside the bar for the same blur reason as the speed menu.
    const volPop = h('div', { class: 'ige-volpop' }, vol);
    const loopBtn = h('button', { class: 'ige-btn ige-btn--sm ige-vbar__loop', type: 'button', title: 'Loop', html: icon(ICONS.loop, 16) });

    // Firefox has no picture-in-picture API (it puts its own PiP button on videos), so no button there.
    const pipSupported = 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled;
    const pipBtn = h('button', { class: 'ige-btn ige-btn--sm ige-vbar__pip', type: 'button', title: 'Picture in picture', html: icon(ICONS.pip, 16) });
    const fsBtn = h('button', { class: 'ige-btn ige-btn--sm', type: 'button', title: 'Fullscreen', html: icon(ICONS.fullscreen, 16) });

    const bar = h('div', { class: 'ige-vbar' }, playBtn, time, seek, speed, muteBtn, loopBtn, ...(pipSupported ? [pipBtn] : []), fsBtn);
    uiLayer().append(bar, speedMenu, volPop);

    const render = () => {
      if (!video) return;
      playBtn.innerHTML = icon(video.paused ? ICONS.play : ICONS.pause, 16);
      muteBtn.innerHTML = icon(video.muted || video.volume === 0 ? ICONS.mute : ICONS.volume, 16);
      if (!seeking) seek.value = String(video.duration ? Math.round((video.currentTime / video.duration) * 1000) : 0);
      time.textContent = `${fmt(video.currentTime)} / ${fmt(video.duration)}`;
      vol.value = String(video.muted ? 0 : video.volume);
      // Instagram drops the rate to 0 while seeking/buffering; keep showing the real speed.
      if (video.playbackRate > 0) {
        speed.textContent = `${video.playbackRate}×`;
      }
      loopBtn.classList.toggle('is-active', video.loop);
      pipBtn.classList.toggle('is-active', !!pipSource && pipSource === video);
    };

    const events = ['timeupdate', 'play', 'pause', 'volumechange', 'ratechange', 'durationchange', 'loadedmetadata'];
    const bind = (v: HTMLVideoElement | null) => {
      if (v === video) return;
      events.forEach((ev) => video?.removeEventListener(ev, render));
      video = v;
      events.forEach((ev) => video?.addEventListener(ev, render));
      render();
    };

    const stop = (e: Event) => e.stopPropagation();
    bar.addEventListener('click', stop);
    bar.addEventListener('mousedown', stop);
    bar.addEventListener('keydown', stop);

    playBtn.addEventListener('click', () => {
      if (!video) return;
      if (video.paused) void playVideo(video);
      else pauseVideo(video);
    });
    seek.addEventListener('input', () => {
      seeking = true;
      if (video?.duration) video.currentTime = (Number(seek.value) / 1000) * video.duration;
    });
    seek.addEventListener('change', () => (seeking = false));
    const closeSpeed = () => {
      speed.setAttribute('aria-expanded', 'false');
      speedMenu.classList.remove('is-open');
    };
    const openSpeed = () => {
      if (!video) return;
      const current = String(video.playbackRate);
      speedMenu.replaceChildren(
        ...SPEEDS.map((v) =>
          h('button', {
            class: 'ige-menuitem',
            type: 'button',
            role: 'menuitemradio',
            'aria-checked': String(v === current),
            onClick: () => {
              closeSpeed();
              if (!video) return;
              manualSpeed.add(video);
              video.playbackRate = Number(v);
            },
          }, `${v}×`),
        ),
      );
      const r = speed.getBoundingClientRect();
      speedMenu.style.left = `${r.left + r.width / 2}px`;
      speedMenu.style.bottom = `${innerHeight - r.top + 8}px`;
      speed.setAttribute('aria-expanded', 'true');
      speedMenu.classList.add('is-open');
      (speedMenu.querySelector<HTMLElement>('[aria-checked="true"]') ?? (speedMenu.firstElementChild as HTMLElement | null))?.focus({ preventScroll: true });
    };
    speed.addEventListener('click', () => (speedMenu.classList.contains('is-open') ? closeSpeed() : openSpeed()));
    // Clicks inside our shadow root reach the document retargeted to its host; keep them from Instagram.
    speedMenu.addEventListener('click', stop);
    speedMenu.addEventListener('mousedown', stop);
    speedMenu.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        closeSpeed();
        speed.focus({ preventScroll: true });
      }
    });
    const onSpeedDocClick = () => closeSpeed();

    let volTimer: number | undefined;
    const closeVol = () => {
      clearTimeout(volTimer);
      volPop.classList.remove('is-open');
    };
    const openVol = () => {
      clearTimeout(volTimer);
      const r = muteBtn.getBoundingClientRect();
      volPop.style.left = `${r.left + r.width / 2}px`;
      volPop.style.bottom = `${innerHeight - r.top + 8}px`;
      volPop.classList.add('is-open');
    };
    const closeVolSoon = () => {
      clearTimeout(volTimer);
      // Still dragging the slider with the pointer outside: wait for the drag to end.
      volTimer = window.setTimeout(() => (vol.matches(':active') ? closeVolSoon() : closeVol()), 300);
    };
    for (const el of [muteBtn, volPop]) {
      el.addEventListener('pointerenter', openVol);
      el.addEventListener('pointerleave', closeVolSoon);
      el.addEventListener('focusin', openVol);
      el.addEventListener('focusout', closeVolSoon);
    }
    volPop.addEventListener('click', stop);
    volPop.addEventListener('mousedown', stop);
    volPop.addEventListener('keydown', stop);
    document.addEventListener('click', onSpeedDocClick);
    const saveVolume = (muted: boolean, level?: number) => {
      savedMuted = muted;
      if (level !== undefined) savedVolume = level;
      if (!getSettings()['video.rememberVolume']) return;
      const items: Record<string, unknown> = { [MUTED_KEY]: muted };
      if (level !== undefined) items[VOLUME_KEY] = level;
      chrome.storage.local.set(items);
    };
    muteBtn.addEventListener('click', () => {
      if (!video) return;
      video.muted = !video.muted;
      if (!video.muted && video.volume === 0) video.volume = savedVolume || 0.5;
      saveVolume(video.muted);
      // Like loop: show the new state now, not when the volumechange event comes back.
      render();
    });
    vol.addEventListener('input', () => {
      if (!video) return;
      video.volume = Number(vol.value);
      video.muted = video.volume === 0;
      // 0 is remembered as "muted"; the level stays at the last audible one so unmuting restores it.
      saveVolume(video.muted, video.muted ? undefined : video.volume);
    });
    loopBtn.addEventListener('click', () => {
      if (!video) return;
      video.loop = !video.loop;
      manualLoop.set(video, video.loop);
      render();
    });
    // The bar lives in the overlay layer, which a fullscreen video hides, so show native controls there instead.
    // Instagram also crops some videos with `object-fit: cover`, which zooms them in fullscreen; letterbox instead.
    let fsVideo: HTMLVideoElement | null = null;
    let fsHadControls = false;
    let fsFit = { value: '', priority: '' };
    const restoreFullscreen = () => {
      if (!fsVideo) return;
      fsVideo.controls = fsHadControls;
      fsVideo.style.setProperty('object-fit', fsFit.value, fsFit.priority);
      fsVideo = null;
    };
    fsBtn.addEventListener('click', () => {
      const v = video;
      if (!v) return;
      fsVideo = v;
      fsHadControls = v.controls;
      fsFit = { value: v.style.getPropertyValue('object-fit'), priority: v.style.getPropertyPriority('object-fit') };
      v.controls = true;
      v.style.setProperty('object-fit', 'contain', 'important');
      v.requestFullscreen().catch(restoreFullscreen);
    });
    // Picture in picture plays Glassgram's own copy of the video (the post's MP4, as downloads get it)
    // in a hidden element of ours. Instagram pauses its videos when they scroll away or the tab is
    // hidden, and keeps pausing them; it can't reach ours. Its own video is paused meanwhile, and
    // picks up where the copy left off when PiP closes.
    /** Instagram's video in PiP (or our copy's source), and our copy. */
    let pipSource: HTMLVideoElement | null = null;
    let pipCopy: HTMLVideoElement | null = null;
    const session = 'mediaSession' in navigator ? navigator.mediaSession : undefined;
    /** The PiP window's play/pause go to the media session, where Instagram may have its own handlers. */
    const setSessionHandlers = (target: HTMLVideoElement | null) => {
      try {
        session?.setActionHandler('play', target ? () => void target.play().catch(() => {}) : null);
        session?.setActionHandler('pause', target ? () => target.pause() : null);
      } catch {
        /* action not supported */
      }
    };
    const onLeavePip = () => {
      const copy = pipCopy;
      const source = pipSource;
      pipCopy = null;
      pipSource = null;
      setSessionHandlers(null);
      if (copy) {
        const wasPlaying = !copy.paused && !copy.ended;
        if (source?.isConnected && Number.isFinite(copy.currentTime)) {
          source.currentTime = copy.currentTime;
          if (wasPlaying) void playVideo(source);
        }
        copy.pause();
        copy.removeAttribute('src');
        copy.load();
        copy.remove();
      }
      render();
    };
    /** Our copy of `v`, loaded and at the same spot, or null when its file can't be found or played. */
    const makeCopy = async (v: HTMLVideoElement): Promise<HTMLVideoElement | null> => {
      const ctx = contextFor(v);
      if (!ctx || ctx.kind === 'avatar') return null;
      const t = await resolveTarget(ctx).catch(() => null);
      const item = t && t.index >= 0 ? t.post.items[t.index] : undefined;
      if (item?.type !== 'video' || !item.url) return null;
      const copy = h('video', { class: 'ige-pip-copy', playsinline: '', preload: 'auto' });
      copy.src = item.url;
      copy.muted = v.muted;
      copy.volume = v.volume;
      copy.loop = wantsLoop(v);
      uiLayer().append(copy);
      const ready = await new Promise<boolean>((resolve) => {
        const done = (ok: boolean) => {
          clearTimeout(timer);
          copy.removeEventListener('loadedmetadata', onMeta);
          copy.removeEventListener('error', onErr);
          resolve(ok);
        };
        const onMeta = () => done(true);
        const onErr = () => done(false);
        const timer = setTimeout(() => done(false), 4000);
        copy.addEventListener('loadedmetadata', onMeta);
        copy.addEventListener('error', onErr);
      });
      if (!ready) {
        copy.remove();
        return null;
      }
      copy.currentTime = v.currentTime;
      copy.playbackRate = v.playbackRate > 0 ? v.playbackRate : 1;
      return copy;
    };
    pipBtn.addEventListener('click', async () => {
      const v = video;
      if (!v) return;
      if (document.pictureInPictureElement && (pipSource === v || document.pictureInPictureElement === v)) {
        await document.exitPictureInPicture().catch(() => {});
        return;
      }
      if (pipCopy || pipSource) {
        await document.exitPictureInPicture().catch(() => {});
        onLeavePip();
      }
      pipBtn.disabled = true;
      try {
        const copy = await makeCopy(v);
        if (copy) {
          await copy.requestPictureInPicture();
          pipCopy = copy;
          pipSource = v;
          copy.addEventListener('leavepictureinpicture', onLeavePip, { once: true });
          setSessionHandlers(copy);
          await copy.play().catch(() => {});
          pauseVideo(v);
        } else {
          // No file of our own: Instagram's video itself, which it pauses once it's out of view.
          v.disablePictureInPicture = false;
          await v.requestPictureInPicture();
          pipSource = v;
          v.addEventListener('leavepictureinpicture', onLeavePip, { once: true });
        }
      } catch (e) {
        pipCopy?.remove();
        console.debug('[IGE] picture in picture failed', e);
        toast("Couldn't open picture in picture. Try again.", 'error');
      } finally {
        pipBtn.disabled = false;
        render();
      }
    });

    // The picture-in-picture shortcut lives here: only this bar knows the video under the mouse.
    const onPipKey = (e: KeyboardEvent) => {
      const s = getSettings();
      if (e.repeat || !s['shortcuts.enabled'] || !s['shortcuts.pip'] || comboFromEvent(e) !== s['shortcuts.pip'].toLowerCase() || isTyping(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!pipSupported) toast("This browser doesn't support picture in picture.", 'error');
      else if (!video?.isConnected) toast('Hover a video first', 'error');
      else pipBtn.click();
    };
    document.addEventListener('keydown', onPipKey, true);

    const onFullscreen = () => {
      if (!document.fullscreenElement) restoreFullscreen();
    };
    document.addEventListener('fullscreenchange', onFullscreen);

    const off = onHover((hv) => {
      if (!hv || !(hv.el instanceof HTMLVideoElement)) {
        bar.classList.remove('is-visible');
        closeSpeed();
        closeVol();
        return;
      }
      if (hv.el !== video) {
        closeSpeed();
        closeVol();
      }
      bind(hv.el);
      const r = hv.rect;
      const bottom = Math.min(innerHeight, r.bottom);
      bar.style.left = `${Math.max(0, r.left) + 8}px`;
      bar.style.width = `${Math.min(r.right, innerWidth) - Math.max(0, r.left) - 16}px`;
      // On stories, sit under Instagram's reply box and buttons instead of covering them.
      // Kept on screen, so with no room below it overlaps the bottom of the story.
      bar.style.top = onStoryRoute() ? `${Math.min(innerHeight - 40, storyFooterBottom(hv.el, r) + 4)}px` : `${bottom - 44}px`;
      bar.classList.toggle('is-visible', bottom - Math.max(0, r.top) > 120);
    });

    return () => {
      off();
      if (pipSource && document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
      onLeavePip();
      bind(null);
      chrome.storage.onChanged.removeListener(onStorage);
      document.removeEventListener('play', onPlay, true);
      document.removeEventListener('volumechange', onVolume, true);
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('pointerdown', onInput, true);
      document.removeEventListener('keydown', onInput, true);
      document.removeEventListener('keydown', onPipKey, true);
      document.removeEventListener('ended', onEnded, true);
      document.removeEventListener('timeupdate', onTime, true);
      document.removeEventListener('click', onSpeedDocClick);
      bar.remove();
      speedMenu.remove();
      volPop.remove();
    };
  },
  onSettings() {
    document.querySelectorAll('video').forEach(applyDefaults);
  },
};

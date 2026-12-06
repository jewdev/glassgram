import { renderFilename } from '../content/core/filename';
import { parseMuteList } from '../content/core/mute';
import { controlFor, switchControl } from '../shared/controls';
import { sectionIcon } from '../shared/icons';
import type { Message } from '../shared/messages';
import { downloadRelease, renderReleaseNotes } from '../shared/release-notes';
import { followGlass } from '../shared/lens';
import { GLASS_LABEL, GLASS_ORDER, initTheme, setGlass, setTheme, THEME_LABEL, THEME_ORDER, themeIcon, type GlassChoice, type ThemeChoice } from '../shared/theme';
import { loadSettings, onSettingsChanged, resetSettings, sanitizeSettings, saveSettings } from '../shared/settings';
import { SECTIONS, type Section, type SectionIcon, type SettingDef, type SettingKey, type Settings } from '../shared/settings-schema';
import { SIGNING_KEY } from '../shared/signing-key';
import { availableUpdate, between, loadUpdateState, newerThan, onUpdateStateChanged, patchUpdateState, RELEASES_URL, type Release, type UpdateState } from '../shared/updates';
import { groupFromHash, panelShown } from './groups';
import { wireHealth } from './health';
import { canSelfUpdate, forgetFolder, isBrave, savedFolder, selfUpdate, showInstallFolder, UpdateError, type Step } from './self-update';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const BADGE_TEXT = { experimental: 'Experimental', untested: 'Not tested yet', risky: 'Rate-limit risk', account: 'Account risk' } as const;
/** The risk a power group's card names: its features' badge. */
const RISK_TEXT = { experimental: 'experimental', untested: 'not tested yet', risky: 'rate-limit risk', account: 'account risk' } as const;

let settings: Settings;

$('version').textContent = `v${chrome.runtime.getManifest().version}`;

// ---------------- saving ----------------
let pending: Partial<Settings> = {};
let saveTimer: number | undefined;
let savedTimer: number | undefined;

// The header pill scrolls away on a long page; the floating toast stands in for it meanwhile.
let pillInView = true;
new IntersectionObserver(([e]) => (pillInView = e.isIntersecting)).observe($('saved'));

function showStatus(text: string, error: boolean) {
  const pill = $('saved');
  const toast = $('save-toast');
  for (const el of [pill, toast]) {
    el.querySelector('span')!.textContent = text;
    el.classList.toggle('is-error', error);
  }
  pill.classList.add('is-on');
  toast.classList.toggle('is-on', !pillInView);
  clearTimeout(savedTimer);
  savedTimer = window.setTimeout(
    () => {
      pill.classList.remove('is-on', 'is-error');
      pill.querySelector('span')!.textContent = 'Saved';
      toast.classList.remove('is-on');
    },
    error ? 3000 : 1600,
  );
}

const flashSaved = () => showStatus('Saved', false);
const showNotice = (text: string) => showStatus(text, true);

// ---------------- mute list status ----------------
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What the mute list hides, in words: "Muting 2 accounts and 1 word." */
function muteSummary(text: string): string {
  const { accounts, words } = parseMuteList(text);
  const parts = [accounts.size && plural(accounts.size, 'account'), words.length && plural(words.length, 'word')].filter(Boolean);
  return parts.length ? `Muting ${parts.join(' and ')}.` : 'Nothing muted.';
}

/** The line under the mute field: saving, saved (with what's muted), or a failed save. */
function setMuteStatus(state: 'idle' | 'saving' | 'saved' | 'error') {
  const line = document.getElementById('mute-status');
  if (!line) return;
  const summary = muteSummary(settings['declutter.muteWords']);
  line.dataset.state = state;
  line.textContent =
    state === 'saving' ? 'Saving…' : state === 'saved' ? `Saved. ${summary}` : state === 'error' ? "Couldn't save. Try again." : summary;
}

/** Debounced save: text inputs fire on every keystroke and storage.sync has write quotas. */
function change(key: SettingKey, value: Settings[SettingKey]) {
  (settings as Record<SettingKey, unknown>)[key] = value;
  (pending as Record<SettingKey, unknown>)[key] = value;
  refreshState();
  if (key === 'download.filename') renderPreview();
  if (key === 'declutter.muteWords') setMuteStatus('saving');
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    const patch = pending;
    pending = {};
    const mute = 'declutter.muteWords' in patch;
    try {
      await saveSettings(patch);
      flashSaved();
      if (mute) setMuteStatus('saved');
    } catch {
      showNotice("Couldn't save. Try again.");
      if (mute) setMuteStatus('error');
    }
  }, 250);
}

// ---------------- rendering ----------------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const icon = (name: SectionIcon) => sectionIcon(name);

function previewText(): string {
  return renderFilename(
    settings['download.filename'],
    { user: 'natgeo', shortcode: 'C9xYz12AbcD', index: 1, id: '3412345678901234567', takenAt: Date.now() / 1000, type: 'image' },
    'jpg',
  );
}

function renderPreview() {
  const p = document.getElementById('filename-preview');
  if (p) p.textContent = `Downloads/${previewText()}`;
}

function searchText(def: SettingDef): string {
  return `${def.label} ${def.desc ?? ''} ${def.type === 'text' ? def.help ?? '' : ''}`.toLowerCase();
}

/** One setting: label, description, badge, control. Text fields stack their input below. */
function settingRow(def: SettingDef, sub: boolean): HTMLElement {
  const row = el('div', `row row--${def.type}${sub ? ' row--sub' : ''}`);
  row.dataset.key = def.key;
  row.dataset.search = searchText(def);

  const text = el('div', 'row__text');
  const label = el('label', 'row__label', def.label);
  label.htmlFor = `set-${def.key}`;
  const title = el('div', 'row__title');
  title.append(label);
  if (def.badge) {
    const b = el('span', `badge badge--${def.badge}`, BADGE_TEXT[def.badge]);
    if (def.badgeHint) {
      // Focusable, so keyboard and touch users can open the hint too.
      const hint = el('span', 'badge__hint', def.badgeHint);
      hint.id = `hint-${def.key}`;
      hint.setAttribute('role', 'tooltip');
      b.tabIndex = 0;
      b.classList.add('badge--hint');
      b.setAttribute('aria-describedby', hint.id);
      b.append(hint);
    }
    title.append(b);
  }
  text.append(title);
  if (def.desc) text.append(el('p', 'row__desc', def.desc));

  const control = controlFor(def, settings, change);
  control.classList.add('row__control');
  row.append(text, control);

  if (def.type === 'text') {
    if (def.help) row.append(el('p', 'row__help', def.help));
    if (def.key === 'download.filename') {
      const prev = el('code', 'preview');
      prev.id = 'filename-preview';
      row.append(prev);
    }
    if (def.key === 'declutter.muteWords') {
      const status = el('p', 'row__status');
      status.id = 'mute-status';
      status.setAttribute('role', 'status');
      status.dataset.state = 'idle';
      status.textContent = muteSummary(settings['declutter.muteWords']);
      row.append(status);
    }
  }
  return row;
}

const CALLOUT_ICON = {
  warning: '<path d="M12 4 2.8 19.5h18.4Z"/><path d="M12 10v4M12 17h.01"/>',
  note: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
};

/** A red warning or a neutral note under a feature. */
function callout(kind: keyof typeof CALLOUT_ICON, text: string): HTMLElement {
  const p = el('p', `feature__callout feature__${kind}`);
  p.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CALLOUT_ICON[kind]}</svg>`;
  p.append(el('span', '', text));
  return p;
}

/** A feature: its main row, plus a warning or note and sub-options that open while it's on. */
function featureBlock(def: SettingDef, children: SettingDef[]): HTMLElement {
  const block = el('div', 'feature');
  block.dataset.key = def.key;
  block.append(settingRow(def, false));

  const warning = def.type === 'toggle' ? def.warning : undefined;
  const note = def.type === 'toggle' ? def.note : undefined;
  if (children.length || warning || note) {
    block.classList.add('feature--expandable');
    const drawer = el('div', 'feature__drawer');
    const inner = el('div', 'feature__inner');
    if (warning) inner.append(callout('warning', warning));
    if (note) inner.append(callout('note', note));
    for (const c of children) inner.append(settingRow(c, true));
    drawer.append(inner);
    block.append(drawer);
  }
  return block;
}

/** Top-level toggles in a section, used for the "3 of 7 on" count. */
function mainToggles(sec: Section): SettingDef[] {
  return sec.items.filter((d) => d.type === 'toggle' && !d.dependsOn);
}

function sectionPanel(sec: Section): HTMLElement {
  const panel = el('section', `panel glass${sec.half === 'power' ? ' panel--power' : ''}`);
  panel.id = sec.id;
  panel.setAttribute('aria-labelledby', `${sec.id}-title`);

  const head = el('header', 'panel__head');
  const ic = el('span', 'panel__icon');
  ic.innerHTML = icon(sec.icon);
  const h2 = el('h2', '', sec.title);
  h2.id = `${sec.id}-title`;
  const count = el('span', 'count');
  count.dataset.count = sec.id;
  head.append(ic, h2, count);
  panel.append(head);
  if (sec.intro) panel.append(el('p', 'panel__intro', sec.intro));

  const list = el('div', 'panel__list');
  for (const def of sec.items) {
    if (def.dependsOn && sec.items.some((p) => p.key === def.dependsOn)) continue; // rendered inside its parent
    const children = sec.items.filter((c) => c.dependsOn === def.key);
    list.append(featureBlock(def, children));
  }
  panel.append(list);
  return panel;
}

/** A group's card in the overview: icon, name, a few words and its on-count. Opens the group. */
function groupCard(sec: Section): HTMLElement {
  const a = el('a', `group-card glass${sec.half === 'power' ? ' group-card--power' : ''}`);
  a.href = `#${sec.id}`;
  a.dataset.target = sec.id;
  const ic = el('span', 'group-card__icon');
  ic.innerHTML = icon(sec.icon);
  const c = el('span', 'group-card__count');
  c.dataset.count = sec.id;
  a.append(ic, el('span', 'group-card__title', sec.title), el('span', 'group-card__summary', sec.summary), c);
  return a;
}

const sectionIds = SECTIONS.map((s) => s.id);
/** The group shown while nothing is searched; follows the address (#feed). */
let openGroup = groupFromHash(location.hash, sectionIds, sectionIds[0]);

function render() {
  const nav = $('nav');
  const main = $('sections');
  const scrollY = window.scrollY;
  nav.replaceChildren(...SECTIONS.map(groupCard));
  main.replaceChildren(...SECTIONS.map(sectionPanel));

  const total = SECTIONS.reduce((n, s) => n + s.items.length, 0);
  $<HTMLInputElement>('search').placeholder = `Search ${total} settings`;
  renderPreview();
  renderAutoCheck();
  renderMotionToggle();
  refreshState();
  applySearch($<HTMLInputElement>('search').value);
  window.scrollTo(0, scrollY);
}

/** Sync open/closed drawers, disabled sub-options and on-counts with current settings. */
function refreshState() {
  document.querySelectorAll<HTMLElement>('.feature').forEach((f) => {
    const on = settings[f.dataset.key as SettingKey] === true;
    f.classList.toggle('is-on', on);
    f.querySelectorAll<HTMLElement>('.row--sub').forEach((r) => {
      r.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button').forEach((c) => (c.disabled = !on));
    });
    const drawer = f.querySelector('.feature__drawer');
    if (drawer) drawer.toggleAttribute('inert', !on && !f.classList.contains('is-match'));
  });
  for (const sec of SECTIONS) {
    const toggles = mainToggles(sec);
    const n = toggles.filter((d) => settings[d.key] === true).length;
    document.querySelectorAll<HTMLElement>(`[data-count="${sec.id}"]`).forEach((c) => {
      let text = `${n} of ${toggles.length} on`;
      if (c.classList.contains('group-card__count')) {
        const badge = sec.items.find((d) => d.badge)?.badge;
        if (sec.half === 'power' && badge) text += ` · ${RISK_TEXT[badge]}`;
      }
      c.textContent = text;
    });
  }
}

// ---------------- search and the open group ----------------
function applySearch(q: string) {
  const query = q.trim().toLowerCase();
  let any = false;
  document.querySelectorAll<HTMLElement>('.panel').forEach((panel) => {
    let panelHit = false;
    panel.querySelectorAll<HTMLElement>('.feature').forEach((f) => {
      const main = f.querySelector<HTMLElement>(':scope > .row')!;
      const subs = [...f.querySelectorAll<HTMLElement>('.row--sub')];
      const mainHit = !query || main.dataset.search!.includes(query);
      const subHit = !!query && subs.some((s) => s.dataset.search!.includes(query));
      const hit = mainHit || subHit;
      f.hidden = !hit;
      f.classList.toggle('is-match', subHit); // open the drawer to show the matching sub-option
      panelHit ||= hit;
    });
    panel.hidden = !panelShown(panel.id, openGroup, query, panelHit);
    any ||= panelHit;
  });
  // Searching: the cards of groups without a match fade, and none is marked open.
  document.querySelectorAll<HTMLElement>('.group-card').forEach((a) => {
    const id = a.dataset.target!;
    a.classList.toggle('is-dim', !!query && !!document.getElementById(id)?.hidden);
    if (!query && id === openGroup) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  });
  $('empty').hidden = any;
  refreshState();
}

/** Opens the group the address names (a card link, back and forward, or a link from the popup). */
function followHash() {
  const id = groupFromHash(location.hash, sectionIds, '');
  if (!id) return;
  openGroup = id;
  const search = $<HTMLInputElement>('search');
  search.value = '';
  applySearch('');
  // Keep the cards in view and bring the group's panel up under them.
  document.getElementById(id)?.scrollIntoView({ block: 'nearest' });
}

// ---------------- footer actions ----------------
function wireActions() {
  $('export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'glassgram-settings.json' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  const file = $<HTMLInputElement>('import-file');
  $('import').addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    try {
      const raw = JSON.parse(await f.text()) as unknown;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an object');
      settings = await saveSettings(sanitizeSettings(raw as Record<string, unknown>));
      render();
      flashSaved();
    } catch {
      showNotice("That file isn't a valid settings export.");
    }
  });

  const dialog = $<HTMLDialogElement>('confirm');
  $('reset').addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('close', async () => {
    if (dialog.returnValue !== 'reset') return;
    settings = await resetSettings();
    render();
    flashSaved();
  });
}

// ---------------- appearance ----------------
/** A radio group of icon chips (Appearance, Glass): picking one calls `pick` and redraws. */
function renderSegmented<T extends string>(id: string, order: T[], labels: Record<T, string>, current: T, pick: (choice: T) => Promise<unknown>) {
  const group = $(id);
  group.replaceChildren(
    ...order.map((choice) => {
      const b = el('button', 'segmented__opt');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(choice === current));
      b.tabIndex = choice === current ? 0 : -1;
      b.title = labels[choice];
      b.innerHTML = themeIcon(choice as ThemeChoice | GlassChoice);
      b.append(el('span', 'segmented__label', labels[choice]));
      b.addEventListener('click', async () => {
        renderSegmented(id, order, labels, choice, pick);
        await pick(choice);
        flashSaved();
      });
      return b;
    }),
  );
  // Arrow keys move between options, as in a native radio group.
  group.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const i = order.indexOf(current) + (e.key === 'ArrowRight' ? 1 : -1);
    const next = order[(i + order.length) % order.length];
    (group.children[order.indexOf(next)] as HTMLButtonElement).click();
    requestAnimationFrame(() => (group.children[order.indexOf(next)] as HTMLButtonElement).focus());
  };
}

function renderThemeControl(current: ThemeChoice) {
  renderSegmented('theme', THEME_ORDER, THEME_LABEL, current, (choice) => ((settings['ui.theme'] = choice), setTheme(choice)));
}

function renderGlassControl(current: GlassChoice) {
  renderSegmented('glass', GLASS_ORDER, GLASS_LABEL, current, (choice) => ((settings['ui.glass'] = choice), setGlass(choice)));
}

// ---------------- updates ----------------
const CURRENT_VERSION = chrome.runtime.getManifest().version;
/** Firefox installs Mozilla-signed updates itself: no folder or ZIP steps there. */
const FIREFOX = location.protocol === 'moz-extension:';
let checking = false;
let installing = false;
let folderAsked = false;
const KEEP_OPEN = 'Keep this page open. Glassgram reloads when it is done.';
let downloadId: number | undefined;
const STEP_LABEL: Record<Step, string> = { folder: 'Waiting for folder…', download: 'Downloading…', install: 'Installing…' };

function ago(ts: number): string {
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

function renderAutoCheck() {
  const sw = switchControl('set-updates.check', settings['updates.check'], 'Check for updates automatically', (v) => change('updates.check', v));
  sw.classList.add('switch--sm');
  $('update-auto').replaceChildren(sw);
}

function renderMotionToggle() {
  const sw = switchControl('set-ui.animations', settings['ui.animations'], 'Animations', (v) => change('ui.animations', v));
  sw.classList.add('switch--sm');
  $('motion-toggle').replaceChildren(sw);
}

function renderUpdates(state: UpdateState) {
  const pending = newerThan(state.releases, CURRENT_VERSION);
  const update = availableUpdate(state, CURRENT_VERSION);

  // Sidebar status line.
  const status = $('update-status');
  status.classList.toggle('is-new', !checking && !!pending.length);
  status.classList.toggle('is-error', !checking && !pending.length && !!state.error);
  if (checking) status.textContent = 'Checking…';
  else if (pending.length) {
    const link = el('a', '', `Version ${pending[0].version} is available`);
    link.href = '#update';
    // A skipped version stays reachable from here.
    link.addEventListener('click', () => state.skipped && patchUpdateState({ skipped: undefined }));
    status.replaceChildren(link);
  } else if (state.error) status.textContent = state.error;
  else status.textContent = state.checkedAt ? `Up to date · checked ${ago(state.checkedAt)}` : 'Not checked yet';

  // "Update available" card, with the notes of every version since the installed one.
  $('update').hidden = !update;
  if (update) {
    $('update-card-title').textContent = `Glassgram ${update.version} is available`;
    $('update-card-sub').textContent = `You have ${CURRENT_VERSION}.${pending.length > 1 ? ` Changes from ${pending.length} new versions below.` : ' Here is what changed.'}`;
    $('update-card-notes').replaceChildren(renderReleaseNotes(pending));
    const dl = $<HTMLButtonElement>('update-download');
    dl.onclick = async () => {
      dl.disabled = true;
      dl.textContent = 'Downloading…';
      try {
        downloadId = await downloadRelease(update);
      } catch {
        dl.disabled = false;
        dl.textContent = 'Download ZIP';
        showNotice("Couldn't start the download.");
      }
    };
    $('update-skip').onclick = () => patchUpdateState({ skipped: update.version });
    $('update-firefox').hidden = !FIREFOX;
    $('update-oneclick').hidden = $('update-manual').hidden = FIREFOX;
    // Opening the signed .xpi makes Firefox offer to install it; the release page if it has none.
    if (FIREFOX) $('update-xpi').onclick = () => chrome.tabs.create({ url: update.xpiUrl ?? update.url });
    else renderOneClick(update, state);
  }

  // "What's new" card after an update was installed.
  const from = state.updatedFrom;
  $('whats-new').hidden = !from;
  if (from) {
    $('whats-new-title').textContent = `Updated to ${CURRENT_VERSION}`;
    $('whats-new-sub').textContent = `You were on ${from}. Here is what changed.`;
    const changed = between(state.releases, from, CURRENT_VERSION);
    const notes = $('whats-new-notes');
    if (changed.length) notes.replaceChildren(renderReleaseNotes(changed));
    else {
      const p = el('p', 'update-card__sub', state.error ? "Release notes couldn't load. " : 'Loading release notes…');
      if (state.error) {
        const a = el('a', '', 'See them on GitHub');
        a.href = RELEASES_URL;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        p.append(a);
      }
      notes.replaceChildren(p);
    }
  }
}

/** "Update now" when the browser can write to the extension folder; otherwise the manual steps, open. */
async function renderOneClick(update: Release, state: UpdateState) {
  const btn = $<HTMLButtonElement>('update-install');
  const pick = $<HTMLButtonElement>('update-pick');
  const note = $('update-install-note');
  const forget = $('update-forget');
  const panel = $('update-folder');
  const supported = canSelfUpdate() && !!update.zipUrl && !!update.zipSha256 && !!update.zipSigUrl && !!SIGNING_KEY;
  $<HTMLDetailsElement>('update-manual').open ||= !supported;
  $('update-download').classList.toggle('pill-btn--accent', !supported);

  if (!supported) {
    btn.hidden = forget.hidden = panel.hidden = true;
    note.hidden = false;
    note.classList.remove('is-error');
    note.textContent = !canSelfUpdate()
      ? isBrave()
        ? 'One-click updates are off in Brave. Turn on brave://flags/#file-system-access-api and restart Brave to get an Update now button here.'
        : "This browser can't update Glassgram in one click. Follow the steps below."
      : "This release can't be installed in one click. Follow the steps below.";
    return;
  }

  // No folder yet: "Update now" first explains which folder to pick, then "Choose folder" opens the picker.
  const folder = await savedFolder();
  const asking = !folder && folderAsked;
  btn.hidden = asking;
  panel.hidden = !asking;
  forget.hidden = !folder || installing;
  note.classList.toggle('is-error', !!state.installError);
  note.hidden = asking && !state.installError && !installing;
  if (state.installError) note.textContent = state.installError;
  else if (installing) note.textContent = KEEP_OPEN;
  else note.textContent = folder
    ? `Downloads ${update.version}, checks Glassgram's signature on it, installs it into your Glassgram folder and reloads.`
    : 'The first time, you show Glassgram which folder it runs from.';
  btn.disabled = pick.disabled = installing;

  const run = async (b: HTMLButtonElement) => {
    const label = b.textContent;
    installing = true;
    btn.disabled = pick.disabled = true;
    forget.hidden = true;
    note.hidden = false;
    note.classList.remove('is-error');
    note.textContent = KEEP_OPEN;
    try {
      await selfUpdate(update, (s) => (b.textContent = STEP_LABEL[s]));
    } catch (e) {
      installing = false;
      b.textContent = label;
      // Rendered here too: storage doesn't fire a change when the same error repeats.
      renderUpdates(await patchUpdateState({ installError: e instanceof UpdateError ? e.message : `The update failed (${(e as Error).message}). Your current version was kept.` }));
    }
  };
  btn.onclick = async () => {
    if (folder) return run(btn);
    folderAsked = true;
    await renderOneClick(update, state);
    pick.focus();
  };
  pick.onclick = () => run(pick);
  $('update-where').onclick = () => showInstallFolder();
  forget.onclick = async () => {
    await forgetFolder().catch(() => {});
    folderAsked = true;
    renderUpdates(await patchUpdateState({ installError: undefined }));
  };
}

async function checkNow() {
  const btn = $<HTMLButtonElement>('update-check');
  checking = true;
  btn.disabled = true;
  renderUpdates(await loadUpdateState());
  try {
    await chrome.runtime.sendMessage({ type: 'checkUpdates' } satisfies Message);
  } finally {
    checking = false;
    btn.disabled = false;
    renderUpdates(await loadUpdateState());
  }
}

function wireUpdates() {
  $('update-check').addEventListener('click', checkNow);
  $('update-reload').addEventListener('click', () => chrome.runtime.reload());
  $('update-show').addEventListener('click', () => downloadId !== undefined && chrome.downloads.show(downloadId));
  $('whats-new-close').addEventListener('click', () => patchUpdateState({ updatedFrom: undefined }));
  chrome.downloads.onChanged.addListener((d) => {
    if (d.id !== downloadId || !d.state) return;
    const dl = $<HTMLButtonElement>('update-download');
    const done = d.state.current === 'complete';
    dl.textContent = done ? 'Downloaded' : d.state.current === 'interrupted' ? 'Download ZIP' : dl.textContent;
    dl.disabled = d.state.current !== 'interrupted';
    $('update-show').hidden = !done;
  });
  onUpdateStateChanged((s) => !checking && renderUpdates(s));
}

// ---------------- init ----------------
initTheme((choice) => renderThemeControl(choice));
followGlass((choice) => renderGlassControl(choice));

async function init() {
  settings = await loadSettings();
  renderThemeControl(settings['ui.theme']);
  renderGlassControl(settings['ui.glass']);
  render();
  wireActions();
  wireUpdates();
  wireHealth();
  renderUpdates(await loadUpdateState());
  if (location.hash === '#update') $('update').scrollIntoView();

  const search = $<HTMLInputElement>('search');
  search.addEventListener('input', () => applySearch(search.value));
  window.addEventListener('hashchange', followHash);
  // Clicking the open group's card while searching changes no hash: clear the search here.
  $('nav').addEventListener('click', (e) => {
    const card = (e.target as Element).closest<HTMLAnchorElement>('.group-card');
    if (card && location.hash === `#${card.dataset.target}`) followHash();
  });
  // The popup's search box opens this page with ?q=…
  const q = new URLSearchParams(location.search).get('q');
  if (q) {
    search.value = q;
    applySearch(q);
    search.focus();
  }
  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !t.closest('.kbd-btn')) {
      e.preventDefault();
      search.focus();
    } else if (e.key === 'Escape' && t === search && search.value) {
      search.value = '';
      applySearch('');
    }
  });

  // Keep in sync with changes made from the popup.
  onSettingsChanged((s) => {
    const changedElsewhere = (Object.keys(s) as SettingKey[]).some((k) => s[k] !== settings[k] && !(k in pending));
    if (!changedElsewhere) return;
    settings = s;
    render();
  });
}

init();

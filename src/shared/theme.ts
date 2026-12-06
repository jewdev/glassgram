import { loadSettings, onSettingsChanged, saveSettings } from './settings';
import type { Settings } from './settings-schema';

export type ThemeChoice = Settings['ui.theme'];
export type GlassChoice = Settings['ui.glass'];

// localStorage mirrors the synced setting so a page can apply it before storage answers (no flash).
const CACHE_KEY = 'ige-theme';
const GLASS_KEY = 'ige-glass';

export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement;
  if (choice === 'light' || choice === 'dark') root.dataset.theme = choice;
  else delete root.dataset.theme;
  try {
    localStorage.setItem(CACHE_KEY, choice);
  } catch {
    /* storage unavailable: the synced setting still applies after load */
  }
}

/** The glass material: data-glass on <html> (see glass.css); frosted, the default, has none. */
export function applyGlass(choice: GlassChoice) {
  const root = document.documentElement;
  if (choice === 'liquid' || choice === 'clear') root.dataset.glass = choice;
  else delete root.dataset.glass;
  onGlass?.(choice);
  try {
    localStorage.setItem(GLASS_KEY, choice);
  } catch {
    /* storage unavailable: the synced setting still applies after load */
  }
}

let onGlass: ((choice: GlassChoice) => void) | undefined;
/** Called whenever the glass changes, e.g. to start or stop the liquid lenses. */
export function watchGlass(fn: (choice: GlassChoice) => void) {
  onGlass = fn;
  fn((document.documentElement.dataset.glass as GlassChoice | undefined) ?? 'frosted');
}

/** Turns the page's animations and transitions off when the user disabled them (see glass.css). */
export function applyMotion(on: boolean) {
  const root = document.documentElement;
  if (on) delete root.dataset.motion;
  else root.dataset.motion = 'off';
}

/** Apply the cached theme now, then the synced setting, and follow later changes. Animations follow too. */
export function initTheme(onChange?: (choice: ThemeChoice) => void) {
  try {
    const cached = localStorage.getItem(CACHE_KEY) as ThemeChoice | null;
    if (cached) applyTheme(cached);
    const glass = localStorage.getItem(GLASS_KEY) as GlassChoice | null;
    if (glass) applyGlass(glass);
  } catch {
    /* ignore */
  }
  loadSettings().then((s) => {
    applyTheme(s['ui.theme']);
    applyGlass(s['ui.glass']);
    applyMotion(s['ui.animations']);
    onChange?.(s['ui.theme']);
  });
  onSettingsChanged((s) => {
    applyTheme(s['ui.theme']);
    applyGlass(s['ui.glass']);
    applyMotion(s['ui.animations']);
    onChange?.(s['ui.theme']);
  });
}

export function setTheme(choice: ThemeChoice) {
  applyTheme(choice);
  return saveSettings({ 'ui.theme': choice });
}

export function setGlass(choice: GlassChoice) {
  applyGlass(choice);
  return saveSettings({ 'ui.glass': choice });
}

export const GLASS_ORDER: GlassChoice[] = ['frosted', 'liquid', 'clear'];

export const GLASS_LABEL: Record<GlassChoice, string> = { frosted: 'Frosted', liquid: 'Liquid', clear: 'Clear' };

export const GLASS_ICON: Record<GlassChoice, string> = {
  frosted: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M8 9.5h.01M12 8h.01M16 9.5h.01M9.5 13h.01M14.5 13h.01M12 16.5h.01"/>',
  liquid: '<path d="M12 3.5c3.2 3.9 5.5 7.2 5.5 10a5.5 5.5 0 0 1-11 0c0-2.8 2.3-6.1 5.5-10Z"/><path d="M9.4 14.2a2.7 2.7 0 0 0 2.2 2.6"/>',
  clear: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M8.5 15.5 15.5 8.5"/>',
};

export const THEME_ORDER: ThemeChoice[] = ['system', 'light', 'dark'];

export const THEME_LABEL: Record<ThemeChoice, string> = { system: 'System', light: 'Light', dark: 'Dark' };

export const THEME_ICON: Record<ThemeChoice, string> = {
  system: '<rect x="3" y="4.5" width="18" height="12" rx="2.5"/><path d="M9 20h6M12 16.5V20"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
  dark: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
};

export function themeIcon(choice: ThemeChoice | GlassChoice, size = 16): string {
  const path = choice in THEME_ICON ? THEME_ICON[choice as ThemeChoice] : GLASS_ICON[choice as GlassChoice];
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

import { useSyncExternalStore } from 'react';

/**
 * Light / dark / follow-the-device theme. The choice is a per-device preference kept in this
 * browser; it is applied by putting a `dark` class on <html> (the colours themselves live in
 * index.css and tailwind.config.js). index.html applies it once more before the first paint so a
 * dark-mode user never sees a white flash.
 */
export type ThemePref = 'light' | 'dark' | 'system';
export const THEME_KEY = 'assetflow:theme';
const ORDER: ThemePref[] = ['light', 'dark', 'system'];

export const parseThemePref = (raw: string | null | undefined): ThemePref => (raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system');
export const resolveTheme = (pref: ThemePref, systemPrefersDark: boolean): 'light' | 'dark' => (pref === 'system' ? (systemPrefersDark ? 'dark' : 'light') : pref);
export const nextThemePref = (pref: ThemePref): ThemePref => ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length];
export const THEME_LABELS: Record<ThemePref, string> = { light: 'Light', dark: 'Dark', system: 'Match device' };

const systemDark = (): boolean => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

let pref: ThemePref = 'system';
let initialised = false;
const listeners = new Set<() => void>();

const apply = () => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', resolveTheme(pref, systemDark()) === 'dark');
};

const init = () => {
    if (initialised) return;
    initialised = true;
    try { pref = parseThemePref(window.localStorage.getItem(THEME_KEY)); } catch { pref = 'system'; }
    apply();
    try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (pref === 'system') { apply(); listeners.forEach(l => l()); } });
    } catch { /* old browsers: the toggle still works, only live device-follow is lost */ }
};

export const getThemePref = (): ThemePref => { init(); return pref; };
export const setThemePref = (next: ThemePref): void => {
    init();
    pref = next;
    try { window.localStorage.setItem(THEME_KEY, next); } catch { /* storage blocked: applies for this visit only */ }
    apply();
    listeners.forEach(l => l());
};
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** [current preference, set it, cycle to the next one] */
export const useTheme = (): [ThemePref, (p: ThemePref) => void, () => void] => {
    const current = useSyncExternalStore(subscribe, getThemePref, () => 'system' as ThemePref);
    return [current, setThemePref, () => setThemePref(nextThemePref(getThemePref()))];
};
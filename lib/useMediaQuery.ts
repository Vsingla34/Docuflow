import { useEffect, useState } from 'react';

/** Tracks a CSS media query (e.g. '(max-width: 639px)'). False during SSR/tests where matchMedia is missing. */
export function useMediaQuery(query: string): boolean {
    const get = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false);
    const [matches, setMatches] = useState(get);
    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia(query);
        const onChange = () => setMatches(mq.matches);
        onChange();
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    }, [query]);
    return matches;
}

/** Phones and narrow windows: below Tailwind's `sm` breakpoint. */
export const useIsPhone = () => useMediaQuery('(max-width: 639px)');

/** Shortens a chart label so it fits a narrow axis. */
export function shortLabel(s: string, max: number): string {
    return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
}
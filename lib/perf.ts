// Phase 4.1: tiny performance-measurement helper. Marks show up in the browser's Performance
// tab and are also kept in memory (window.__afPerf) so a staging run can be copy-pasted.

const store: Record<string, number> = {};

export const perfStart = (name: string): void => {
    if (typeof performance === 'undefined') return;
    performance.mark(`af:${name}:start`);
};

/** Ends a measurement, returns the duration in ms (or undefined when not started). */
export const perfEnd = (name: string): number | undefined => {
    if (typeof performance === 'undefined') return undefined;
    try {
        const m = performance.measure(`af:${name}`, `af:${name}:start`);
        store[name] = Math.round(m.duration);
        if (typeof window !== 'undefined') (window as any).__afPerf = { ...store };
        return store[name];
    } catch {
        return undefined;
    }
};
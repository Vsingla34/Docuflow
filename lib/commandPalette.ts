// Command palette (Ctrl/Cmd+K): jump to any page or record from the keyboard.
// Pure helpers (no React) so ranking and permission filtering are unit-tested.

export interface PaletteItem {
    id: string;
    group: 'Pages' | 'Records';
    label: string;
    hint?: string;
    /** Extra words that should match but are not shown (e.g. "grn" for Goods Receipt). */
    keywords?: string;
    /** Where choosing it goes. */
    path: string;
}

/**
 * Subsequence match score: null = no match. Higher is better.
 * Rewards a prefix, word starts and consecutive letters, and prefers shorter text.
 */
export const fuzzyScore = (query: string, text: string): number | null => {
    const q = query.trim().toLowerCase();
    if (!q) return 0;
    const t = text.toLowerCase();
    const exact = t.indexOf(q);
    if (exact === 0) return 1000 - t.length;                       // starts with the query
    if (exact > 0) return (t[exact - 1] === ' ' ? 800 : 600) - exact - t.length / 10;  // contains it
    let ti = 0; let score = 0; let streak = 0;
    for (const ch of q) {
        const found = t.indexOf(ch, ti);
        if (found === -1) return null;
        streak = found === ti ? streak + 1 : 0;
        score += 10 + streak * 5 + (found === 0 || t[found - 1] === ' ' ? 8 : 0);
        ti = found + 1;
    }
    return score - t.length / 10;
};

const scoreItem = (query: string, item: PaletteItem): number | null => {
    const a = fuzzyScore(query, item.label);
    const b = item.keywords ? fuzzyScore(query, item.keywords) : null;
    if (a === null && b === null) return null;
    return Math.max(a ?? -Infinity, b !== null ? b - 50 : -Infinity); // a keyword hit ranks just below a label hit
};

/** Ranks items for a query. An empty query returns the first `limit` items in their given order. */
export const searchPalette = (items: PaletteItem[], query: string, limit = 12): PaletteItem[] => {
    if (!query.trim()) return items.slice(0, limit);
    return items
        .map(item => ({ item, score: scoreItem(query, item) }))
        .filter((x): x is { item: PaletteItem; score: number } => x.score !== null)
        .sort((x, y) => y.score - x.score)
        .slice(0, limit)
        .map(x => x.item);
};

/** Words people actually type for a page, beyond its menu label. */
export const PAGE_KEYWORDS: Record<string, string> = {
    myApprovals: 'approve pending inbox sign off delegate awaiting',
    insuranceGap: 'analytics insurance gap uninsured policy expired expiry cover lapse',
    capexForecast: 'analytics capex forecast budget plan replacement useful life spend',
    repairAdvisor: 'analytics repair replace advisor beyond economic repair breakdown cost',
    reportedProblems: 'public qr scan reported problem fault complaint inbox report',
    assetCatalog: 'request new asset laptop catalog order buy requisition variant shop',
    custodyAcks: 'acknowledge sign signature custody handover received asset declaration',
    grns: 'grn goods receipt receive',
    purchaseOrders: 'po purchase order',
    requisitions: 'pr purchase requisition request',
    inventory: 'stock store unassigned',
    assets: 'register fixed asset far',
    projects: 'cwip capital work in progress',
    disposals: 'sell scrap write off',
    doa: 'approval authority delegation',
    audits: 'verification physical scan',
    lookup: 'qr tag scan',
    activity: 'log audit trail history',
    budgets: 'capex',
    reports: 'depreciation schedule export',
};
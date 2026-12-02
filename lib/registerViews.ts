/**
 * Asset Register: column choice and saved views.
 *
 * A saved view remembers the filters AND the columns, so "Leased laptops in Pune with the
 * warranty column" is one click instead of five. Views are a per-person convenience, kept in the
 * browser (per company and user) -- they are not shared and not part of the company's data.
 */

export interface RegisterColumn {
    key: string;
    label: string;
    /** Always shown; cannot be switched off (without these a row is unidentifiable). */
    required?: boolean;
    defaultVisible: boolean;
}

export const REGISTER_COLUMNS: RegisterColumn[] = [
    { key: 'tag', label: 'Tag', required: true, defaultVisible: true },
    { key: 'asset', label: 'Asset', required: true, defaultVisible: true },
    { key: 'category', label: 'Category', defaultVisible: true },
    { key: 'custodian', label: 'Custodian', defaultVisible: true },
    { key: 'department', label: 'Department', defaultVisible: false },
    { key: 'location', label: 'Location', defaultVisible: true },
    { key: 'status', label: 'Status', defaultVisible: true },
    { key: 'condition', label: 'Condition', defaultVisible: true },
    { key: 'criticality', label: 'Criticality', defaultVisible: false },
    { key: 'purchaseDate', label: 'Purchase Date', defaultVisible: false },
    { key: 'purchaseCost', label: 'Purchase Cost', defaultVisible: false },
    { key: 'bookValue', label: 'Book Value', defaultVisible: true },
    { key: 'vendor', label: 'Vendor', defaultVisible: false },
    { key: 'warrantyExpiry', label: 'Warranty Expiry', defaultVisible: false },
    { key: 'lastVerified', label: 'Last Verified', defaultVisible: false },
];

export const DEFAULT_COLUMNS: string[] = REGISTER_COLUMNS.filter(c => c.defaultVisible).map(c => c.key);

/** Clean up a stored/chosen column list: unknown keys dropped, required ones forced on, registry order kept. */
export const normaliseColumns = (keys: unknown): string[] => {
    if (!Array.isArray(keys)) return [...DEFAULT_COLUMNS];
    const wanted = new Set(keys.filter((k): k is string => typeof k === 'string'));
    return REGISTER_COLUMNS.filter(c => c.required || wanted.has(c.key)).map(c => c.key);
};

export interface RegisterFilters {
    search: string;
    status: string;
    category: string;
    location: string;
    ownership: string;
    showArchived: boolean;
}

export const DEFAULT_FILTERS: RegisterFilters = { search: '', status: 'all', category: 'all', location: 'all', ownership: 'all', showArchived: false };

export interface SavedView {
    id: string;
    name: string;
    filters: RegisterFilters;
    columns: string[];
}

const MAX_VIEWS = 25;
const MAX_NAME = 40;

const cleanFilters = (raw: any): RegisterFilters => ({
    search: typeof raw?.search === 'string' ? raw.search : '',
    status: typeof raw?.status === 'string' ? raw.status : 'all',
    category: typeof raw?.category === 'string' ? raw.category : 'all',
    location: typeof raw?.location === 'string' ? raw.location : 'all',
    ownership: typeof raw?.ownership === 'string' ? raw.ownership : 'all',
    showArchived: raw?.showArchived === true,
});

/** Reads whatever is in storage defensively -- anything malformed is dropped rather than crashing the page. */
export const parseViews = (raw: string | null | undefined): SavedView[] => {
    if (!raw) return [];
    try {
        const data = JSON.parse(raw);
        if (!Array.isArray(data)) return [];
        return data
            .filter(v => v && typeof v.id === 'string' && typeof v.name === 'string' && v.name.trim())
            .slice(0, MAX_VIEWS)
            .map(v => ({ id: v.id, name: v.name.trim().slice(0, MAX_NAME), filters: cleanFilters(v.filters), columns: normaliseColumns(v.columns) }));
    } catch {
        return [];
    }
};

export type ViewsResult = { ok: true; views: SavedView[] } | { ok: false; error: string };

/** Saves the current filters+columns under a name. Saving under an existing name replaces that view. */
export const saveView = (views: SavedView[], name: string, filters: RegisterFilters, columns: string[], id: string): ViewsResult => {
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: 'Give the view a name.' };
    if (trimmed.length > MAX_NAME) return { ok: false, error: `Keep the name under ${MAX_NAME} characters.` };
    const existing = views.find(v => v.name.toLowerCase() === trimmed.toLowerCase());
    const view: SavedView = { id: existing?.id ?? id, name: trimmed, filters: cleanFilters(filters), columns: normaliseColumns(columns) };
    if (existing) return { ok: true, views: views.map(v => (v.id === existing.id ? view : v)) };
    if (views.length >= MAX_VIEWS) return { ok: false, error: `You can keep up to ${MAX_VIEWS} saved views. Delete one first.` };
    return { ok: true, views: [...views, view] };
};

export const deleteView = (views: SavedView[], id: string): SavedView[] => views.filter(v => v.id !== id);

/** Drops filter values that point at something that no longer exists (a deleted location, say), so an old view never shows an empty register for no visible reason. */
export const sanitiseFilters = (
    filters: RegisterFilters,
    valid: { categories: string[]; locations: string[]; statuses: string[] },
): RegisterFilters => ({
    ...filters,
    status: filters.status === 'all' || valid.statuses.includes(filters.status) ? filters.status : 'all',
    category: filters.category === 'all' || valid.categories.includes(filters.category) ? filters.category : 'all',
    location: filters.location === 'all' || valid.locations.includes(filters.location) ? filters.location : 'all',
});

export const viewsKey = (companyId: string | undefined, userId: string | undefined) => `assetflow:register-views:${companyId || 'none'}:${userId || 'anon'}`;
export const columnsKey = (companyId: string | undefined, userId: string | undefined) => `assetflow:register-columns:${companyId || 'none'}:${userId || 'anon'}`;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
/** Browser storage can be missing, full or blocked -- every access is wrapped. */
export const readStored = (storage: StorageLike | undefined, key: string): string | null => {
    try { return storage?.getItem(key) ?? null; } catch { return null; }
};
export const writeStored = (storage: StorageLike | undefined, key: string, value: string): boolean => {
    try { storage?.setItem(key, value); return !!storage; } catch { return false; }
};
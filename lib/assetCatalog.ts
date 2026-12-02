/**
 * Asset request catalog: lets any employee browse the company's active asset variants and raise a
 * purchase requisition from a shopping-cart style selection. Nothing here bypasses governance --
 * the cart is turned into an ordinary Requisition draft and goes through the same DOA approval
 * chain and advisory budget check as one typed into the Requisitions page.
 */
import type { AssetCategory, AssetVariant, RequisitionLine } from '../types';

export const MAX_QTY_PER_LINE = 100;

export interface CatalogEntry {
    variant: AssetVariant;
    category: AssetCategory;
}

export interface CartLine {
    variantId: string;
    quantity: number;
}

export interface CatalogFilter {
    query?: string;
    categoryId?: string;
}

/** Variants that are active AND belong to an active category, in category then name order. */
export function catalogEntries(categories: AssetCategory[], variants: AssetVariant[]): CatalogEntry[] {
    const byId = new Map(categories.filter(c => c.active).map(c => [c.id, c] as const));
    const out: CatalogEntry[] = [];
    for (const v of variants) {
        if (!v.active) continue;
        const category = byId.get(v.categoryId);
        if (category) out.push({ variant: v, category });
    }
    return out.sort((a, b) => a.category.name.localeCompare(b.category.name) || a.variant.name.localeCompare(b.variant.name));
}

function haystack(e: CatalogEntry): string {
    const { variant: v, category: c } = e;
    return [v.name, v.code, v.manufacturer, v.modelNumber, c.name, ...v.specifications.map(s => `${s.label} ${s.value}`)]
        .join(' ').toLowerCase();
}

/** Every whitespace-separated word of the query must appear somewhere in the entry. */
export function filterCatalog(entries: CatalogEntry[], f: CatalogFilter): CatalogEntry[] {
    const words = (f.query || '').toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter(e => {
        if (f.categoryId && e.category.id !== f.categoryId) return false;
        if (!words.length) return true;
        const h = haystack(e);
        return words.every(w => h.includes(w));
    });
}

/** Categories that actually have something orderable, for the filter dropdown. */
export function catalogCategories(entries: CatalogEntry[]): AssetCategory[] {
    const seen = new Map<string, AssetCategory>();
    for (const e of entries) seen.set(e.category.id, e.category);
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function clampQty(n: number): number {
    if (!Number.isFinite(n)) return 1;
    return Math.min(MAX_QTY_PER_LINE, Math.max(1, Math.floor(n)));
}

/** Adds a variant (or bumps its quantity). Returns a new cart. */
export function addToCart(cart: CartLine[], variantId: string, qty = 1): CartLine[] {
    const existing = cart.find(l => l.variantId === variantId);
    if (!existing) return [...cart, { variantId, quantity: clampQty(qty) }];
    return cart.map(l => (l.variantId === variantId ? { ...l, quantity: clampQty(l.quantity + qty) } : l));
}

/** Sets a quantity; a quantity below 1 removes the line. */
export function setCartQty(cart: CartLine[], variantId: string, qty: number): CartLine[] {
    if (!Number.isFinite(qty) || qty < 1) return removeFromCart(cart, variantId);
    return cart.map(l => (l.variantId === variantId ? { ...l, quantity: clampQty(qty) } : l));
}

export function removeFromCart(cart: CartLine[], variantId: string): CartLine[] {
    return cart.filter(l => l.variantId !== variantId);
}

export function cartCount(cart: CartLine[]): number {
    return cart.reduce((n, l) => n + l.quantity, 0);
}

/** Drops lines whose variant is no longer orderable (deactivated while the cart was open). */
export function pruneCart(cart: CartLine[], entries: CatalogEntry[]): CartLine[] {
    const ok = new Set(entries.map(e => e.variant.id));
    return cart.filter(l => ok.has(l.variantId));
}

export function cartTotal(cart: CartLine[], entries: CatalogEntry[]): number {
    const cost = new Map(entries.map(e => [e.variant.id, e.variant.standardCost] as const));
    return cart.reduce((sum, l) => sum + (cost.get(l.variantId) || 0) * l.quantity, 0);
}

export interface RequestForm {
    departmentId: string;
    locationId: string;
    requiredBy: string;
    justification: string;
}

/** Returns a user-facing problem, or null when the request can be submitted. */
export function validateRequest(cart: CartLine[], entries: CatalogEntry[], form: RequestForm, todayIso: string): string | null {
    if (!cart.length) return 'Add at least one item to your request.';
    if (pruneCart(cart, entries).length !== cart.length) return 'An item in your cart is no longer available. Remove it and try again.';
    if (!form.departmentId) return 'Choose your department.';
    if (!form.locationId) return 'Choose where the items are needed.';
    if (!form.requiredBy) return 'Enter the date you need the items by.';
    if (form.requiredBy < todayIso) return 'The required-by date cannot be in the past.';
    if (form.justification.trim().length < 10) return 'Explain why you need this (at least 10 characters) so approvers can decide.';
    return null;
}

/**
 * Builds the requisition draft for submitRequisition. Each cart line becomes one requisition line
 * priced at the variant's standard cost and tagged `forEmployeeId` so procurement knows who the
 * item is for. `newId` is injected so tests stay deterministic.
 */
export function buildRequisitionDraft(
    cart: CartLine[], entries: CatalogEntry[], form: RequestForm, requesterId: string, requestedById: string, newId: () => string,
) {
    const byId = new Map(entries.map(e => [e.variant.id, e] as const));
    const lines: RequisitionLine[] = [];
    for (const l of cart) {
        const e = byId.get(l.variantId);
        if (!e) continue;
        lines.push({
            id: newId(),
            categoryId: e.category.id,
            variantId: e.variant.id,
            description: [e.variant.name, e.variant.manufacturer, e.variant.modelNumber].filter(Boolean).join(' - '),
            quantity: l.quantity,
            estimatedUnitCost: e.variant.standardCost,
            forEmployeeId: requesterId,
        });
    }
    return {
        requestedById,
        departmentId: form.departmentId,
        locationId: form.locationId,
        requiredBy: form.requiredBy,
        justification: form.justification.trim(),
        lines,
        estimatedValue: lines.reduce((s, l) => s + l.quantity * l.estimatedUnitCost, 0),
    };
}
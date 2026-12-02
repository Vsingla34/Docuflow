/**
 * Capex forecast from useful life. Every in-service depreciable asset is due for replacement when
 * its useful life ends (capitalised date + useful life). The forecast prices each replacement at
 * the variant's current standard cost (or the original cost when no variant), optionally inflated,
 * and buckets the spend by fiscal year. Assets already past their life are "overdue": they are
 * either all pencilled into the current year or spread over the first few years so the plan isn't
 * one lump. It is a planning aid built only from register data, not a commitment.
 */
import { Asset, AssetStatus, AssetVariant, DepreciationMethod } from '../types';
import { addMonths } from './format';

export type OverdueMode = 'now' | 'spread';

export interface CapexOptions {
    asOf: string;
    startMonth: number;      // fiscal year start month, 1-12 (4 for India)
    years: number;           // horizon in fiscal years, counting the current one
    inflationPct: number;    // yearly price inflation applied to replacement cost
    overdueMode: OverdueMode;
    spreadYears?: number;    // for 'spread' (default 3)
    variants?: AssetVariant[];
}

export interface CapexItem {
    assetId: string;
    categoryId: string;
    dueDate: string;
    overdue: boolean;
    yearIndex: number;       // 0 = current fiscal year
    fy: string;
    baseCost: number;
    cost: number;            // after inflation
}

export interface CapexYear {
    fy: string;
    yearIndex: number;
    total: number;
    count: number;
    byCategory: Record<string, { amount: number; count: number }>;
}

export interface CapexForecast {
    years: CapexYear[];
    items: CapexItem[];
    overdueCount: number;
    overdueAmount: number;
    beyondHorizonCount: number;
    beyondHorizonAmount: number;
    total: number;
}

const EXCLUDED: AssetStatus[] = [
    AssetStatus.Sold, AssetStatus.Scrapped, AssetStatus.WrittenOff, AssetStatus.Lost, AssetStatus.Retired, AssetStatus.AwaitingDisposal,
];

/** Calendar year in which the fiscal year containing `date` starts. */
export function fyStartYear(date: string, startMonth: number): number {
    const d = new Date(date);
    const sm = startMonth >= 1 && startMonth <= 12 ? startMonth : 4;
    return d.getMonth() + 1 >= sm ? d.getFullYear() : d.getFullYear() - 1;
}

export function fyLabel(startYear: number): string {
    return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function dueDateOf(asset: Pick<Asset, 'capitalizedOn' | 'usefulLifeYears'>): string | null {
    if (!asset.capitalizedOn || !(asset.usefulLifeYears > 0)) return null;
    return addMonths(asset.capitalizedOn, Math.round(asset.usefulLifeYears * 12));
}

export function replacementCostOf(asset: Asset, variants?: AssetVariant[]): number {
    const v = asset.variantId ? variants?.find(x => x.id === asset.variantId) : undefined;
    return v && v.standardCost > 0 ? v.standardCost : asset.purchaseCost || 0;
}

export function buildCapexForecast(assets: Asset[], o: CapexOptions): CapexForecast {
    const years = Math.max(1, Math.min(15, Math.floor(o.years) || 1));
    const infl = Number.isFinite(o.inflationPct) ? Math.max(0, o.inflationPct) / 100 : 0;
    const spreadN = Math.max(1, Math.min(years, o.spreadYears ?? 3));
    const base = fyStartYear(o.asOf, o.startMonth);

    type Pre = { asset: Asset; due: string; overdue: boolean; baseCost: number };
    const pre: Pre[] = [];
    for (const a of assets) {
        if (a.archivedOn || EXCLUDED.includes(a.status) || a.depreciationMethod === DepreciationMethod.None) continue;
        const due = dueDateOf(a);
        if (!due) continue;
        const baseCost = replacementCostOf(a, o.variants);
        if (baseCost <= 0) continue;
        pre.push({ asset: a, due, overdue: due < o.asOf, baseCost });
    }
    pre.sort((x, y) => x.due.localeCompare(y.due) || x.asset.id.localeCompare(y.asset.id));

    const items: CapexItem[] = [];
    let overdueCount = 0, overdueAmount = 0, beyondCount = 0, beyondAmount = 0, overdueSeq = 0;
    const yearsOut = (date: string) => Math.max(0, (new Date(date).getTime() - new Date(o.asOf).getTime()) / (365.25 * 86400000));

    for (const p of pre) {
        let yearIndex: number;
        let priceDate = p.due;
        if (p.overdue) {
            overdueCount++;
            yearIndex = o.overdueMode === 'spread' ? overdueSeq++ % spreadN : 0;
            priceDate = o.asOf;
        } else {
            yearIndex = fyStartYear(p.due, o.startMonth) - base;
        }
        // Inflate from today to the year the money is actually spent (mid-year for spread overdue items).
        const spendDate = p.overdue ? `${base + yearIndex}-${String(o.startMonth).padStart(2, '0')}-01` : priceDate;
        const cost = Math.round(p.baseCost * Math.pow(1 + infl, p.overdue ? Math.max(0, yearIndex) : yearsOut(spendDate)));
        if (p.overdue) overdueAmount += cost;
        if (yearIndex >= years) { beyondCount++; beyondAmount += cost; continue; }
        items.push({
            assetId: p.asset.id, categoryId: p.asset.categoryId, dueDate: p.due, overdue: p.overdue,
            yearIndex, fy: fyLabel(base + yearIndex), baseCost: p.baseCost, cost,
        });
    }

    const out: CapexYear[] = Array.from({ length: years }, (_, i) => ({ fy: fyLabel(base + i), yearIndex: i, total: 0, count: 0, byCategory: {} }));
    for (const it of items) {
        const y = out[it.yearIndex];
        y.total += it.cost; y.count++;
        const c = (y.byCategory[it.categoryId] ||= { amount: 0, count: 0 });
        c.amount += it.cost; c.count++;
    }
    return {
        years: out, items, overdueCount, overdueAmount,
        beyondHorizonCount: beyondCount, beyondHorizonAmount: beyondAmount,
        total: out.reduce((s, y) => s + y.total, 0),
    };
}

/** Sum of all budget lines for a fiscal-year label, for a rough forecast-vs-budget view. */
export function budgetedFor(budgets: { fiscalYear: string; amount: number }[], fy: string): number {
    return budgets.filter(b => b.fiscalYear === fy).reduce((s, b) => s + b.amount, 0);
}
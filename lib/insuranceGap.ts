/**
 * Insurance gap report. Compares each in-service asset's recorded policy number and expiry date
 * with today and sorts the gaps by how much value is exposed. It only knows what the register
 * holds (a policy number and an expiry date), so it can find missing, lapsed, expiring and
 * half-filled cover, but NOT whether the sum insured is adequate.
 */
import { Asset, AssetStatus, AssetVariant, DocStatus, InsuranceClaim } from '../types';
import { daysBetween } from './format';
import { replacementCostOf } from './capexForecast';
import { computeDepreciation } from './depreciation';

export type CoverStatus = 'Uninsured' | 'Expired' | 'Expiring soon' | 'Incomplete' | 'Covered';

export interface GapRow {
    assetId: string;
    categoryId: string;
    status: CoverStatus;
    policyNo: string;
    expiry: string;
    daysToExpiry: number | null;   // negative = days since lapse
    exposure: number;              // replacement cost: what it would take to put the asset back
    netBookValue: number;
    openClaims: number;
    note: string;
}

export interface GapOptions {
    asOf: string;
    soonDays?: number;     // default 60
    minValue?: number;     // ignore assets whose exposure is below this
    variants?: AssetVariant[];
    claims?: InsuranceClaim[];
}

const NOT_INSURABLE: AssetStatus[] = [
    AssetStatus.Sold, AssetStatus.Scrapped, AssetStatus.WrittenOff, AssetStatus.Lost, AssetStatus.Retired, AssetStatus.AwaitingDisposal,
];
const OPEN_CLAIM: DocStatus[] = [DocStatus.Filed, DocStatus.UnderReview];

export const SEVERITY: Record<CoverStatus, number> = { Expired: 0, Uninsured: 1, Incomplete: 2, 'Expiring soon': 3, Covered: 4 };

export function classifyCover(a: Pick<Asset, 'insurancePolicyNo' | 'insuranceExpiry'>, asOf: string, soonDays = 60): { status: CoverStatus; days: number | null; note: string } {
    const policy = (a.insurancePolicyNo || '').trim();
    const expiry = (a.insuranceExpiry || '').trim();
    if (!policy && !expiry) return { status: 'Uninsured', days: null, note: 'No policy recorded.' };
    if (!policy) return { status: 'Incomplete', days: daysBetween(asOf, expiry), note: 'Expiry date recorded but no policy number.' };
    if (!expiry) return { status: 'Incomplete', days: null, note: 'Policy number recorded but no expiry date, so a lapse would go unnoticed.' };
    const days = daysBetween(asOf, expiry);
    if (days < 0) return { status: 'Expired', days, note: `Lapsed ${-days} day${-days === 1 ? '' : 's'} ago.` };
    if (days <= soonDays) return { status: 'Expiring soon', days, note: `Expires in ${days} day${days === 1 ? '' : 's'}.` };
    return { status: 'Covered', days, note: '' };
}

export function buildGapRows(assets: Asset[], o: GapOptions): GapRow[] {
    const rows: GapRow[] = [];
    for (const a of assets) {
        if (a.archivedOn || NOT_INSURABLE.includes(a.status)) continue;
        const exposure = replacementCostOf(a, o.variants);
        if (exposure < (o.minValue || 0)) continue;
        const c = classifyCover(a, o.asOf, o.soonDays ?? 60);
        rows.push({
            assetId: a.id, categoryId: a.categoryId, status: c.status,
            policyNo: (a.insurancePolicyNo || '').trim(), expiry: (a.insuranceExpiry || '').trim(), daysToExpiry: c.days,
            exposure, netBookValue: computeDepreciation(a, o.asOf).netBookValue,
            openClaims: (o.claims || []).filter(x => x.assetId === a.id && OPEN_CLAIM.includes(x.status)).length,
            note: c.note,
        });
    }
    return rows;
}

export function gapsOnly(rows: GapRow[]): GapRow[] {
    return rows.filter(r => r.status !== 'Covered').sort((x, y) => SEVERITY[x.status] - SEVERITY[y.status] || y.exposure - x.exposure);
}

export interface GapSummary {
    counts: Record<CoverStatus, number>;
    exposure: Record<CoverStatus, number>;
    coveredPct: number;           // share of exposure with current cover (Covered + Expiring soon)
    openClaimsOnLapsed: number;
}

export function summariseGaps(rows: GapRow[]): GapSummary {
    const zero = (): Record<CoverStatus, number> => ({ Uninsured: 0, Expired: 0, 'Expiring soon': 0, Incomplete: 0, Covered: 0 });
    const counts = zero(), exposure = zero();
    for (const r of rows) { counts[r.status]++; exposure[r.status] += r.exposure; }
    const total = rows.reduce((s, r) => s + r.exposure, 0);
    const current = exposure.Covered + exposure['Expiring soon'];
    return {
        counts, exposure,
        coveredPct: total > 0 ? Math.round((current / total) * 100) : 100,
        openClaimsOnLapsed: rows.filter(r => (r.status === 'Expired' || r.status === 'Uninsured') && r.openClaims > 0).length,
    };
}

export interface PolicyGroup { policyNo: string; assets: number; exposure: number; earliestExpiry: string; latestExpiry: string }

/** One line per policy number: how many assets and how much value hang on it, and when it ends. */
export function groupByPolicy(rows: GapRow[]): PolicyGroup[] {
    const m = new Map<string, PolicyGroup>();
    for (const r of rows) {
        if (!r.policyNo) continue;
        const g = m.get(r.policyNo) || { policyNo: r.policyNo, assets: 0, exposure: 0, earliestExpiry: r.expiry, latestExpiry: r.expiry };
        g.assets++; g.exposure += r.exposure;
        if (r.expiry && (!g.earliestExpiry || r.expiry < g.earliestExpiry)) g.earliestExpiry = r.expiry;
        if (r.expiry && r.expiry > g.latestExpiry) g.latestExpiry = r.expiry;
        m.set(r.policyNo, g);
    }
    return [...m.values()].sort((a, b) => b.exposure - a.exposure);
}
/**
 * Repair-or-replace advisor. For each active asset it weighs what has been spent keeping it
 * running against what a replacement would cost, how far through its life it is, how often it
 * fails and what shape it is in, and produces a 0-100 "replace score" with the reasons spelled
 * out. It is decision SUPPORT: a rule-based score a human can read and argue with, never an
 * automatic action. Net book value is shown but deliberately not a driver -- what was paid in
 * the past is sunk; the cash decision is repair cost vs replacement cost.
 */
import { Asset, AssetCondition, AssetStatus, AssetVariant, Criticality, DepreciationRateRule, DocStatus, ServiceTicket, TicketType } from '../types';
import { computeDepreciation } from './depreciation';
import { daysBetween } from './format';

export type Verdict = 'Replace' | 'Review' | 'Repair';

export interface AdvisorReason { text: string; points: number }

export interface AdvisorResult {
    assetId: string;
    score: number;
    verdict: Verdict;
    reasons: AdvisorReason[];
    replacementCost: number;
    replacementCostSource: 'Variant standard cost' | 'Original purchase cost';
    lifetimeRepairSpend: number;
    recentRepairSpend: number;
    recentFailures: number;
    lifetimeRatio: number;   // lifetime repair spend / replacement cost
    recentRatio: number;     // last 12 months spend / replacement cost
    ageYears: number;
    remainingLifeYears: number;
    netBookValue: number;
    /** What would be written off if the asset were replaced today (its NBV). */
    lossOnEarlyReplacement: number;
    recommendation: string;
}

export interface AdvisorOptions {
    asOf: string;
    variants?: AssetVariant[];
    overrides?: DepreciationRateRule[];
    /** Extra spend being considered right now (e.g. the estimate on an open ticket). */
    proposedRepairCost?: number;
}

const ACTIVE: AssetStatus[] = [AssetStatus.InUse, AssetStatus.UnderRepair];
const DONE: DocStatus[] = [DocStatus.Closed, DocStatus.Completed];
const DEAD: DocStatus[] = [DocStatus.Cancelled, DocStatus.Rejected];

export const round1 = (n: number) => Math.round(n * 10) / 10;

/** Failures are Breakdown tickets that weren't rejected/cancelled; capital upgrades are not failures. */
function failureTickets(assetId: string, tickets: ServiceTicket[]): ServiceTicket[] {
    return tickets.filter(t => t.assetId === assetId && t.type === TicketType.Breakdown && !DEAD.includes(t.status) && t.costClassification !== 'Capital');
}

function spendOf(t: ServiceTicket): number {
    // Money actually spent. An open ticket has not spent its estimate yet, so it counts as zero here.
    return DONE.includes(t.status) || t.actualCost != null ? (t.actualCost ?? 0) : 0;
}

function whenOf(t: ServiceTicket): string {
    return t.closedOn || t.reportedOn;
}

export function advise(asset: Asset, tickets: ServiceTicket[], opts: AdvisorOptions): AdvisorResult {
    const { asOf } = opts;
    const variant = asset.variantId ? opts.variants?.find(v => v.id === asset.variantId) : undefined;
    const useVariant = !!variant && variant.standardCost > 0;
    const replacementCost = useVariant ? variant!.standardCost : asset.purchaseCost || 0;

    const fails = failureTickets(asset.id, tickets);
    const lifetimeRepairSpend = fails.reduce((s, t) => s + spendOf(t), 0) + (opts.proposedRepairCost || 0);
    const yearAgo = new Date(new Date(asOf).getTime() - 365 * 86400000).toISOString().split('T')[0];
    const recent = fails.filter(t => whenOf(t) >= yearAgo);
    const recentRepairSpend = recent.reduce((s, t) => s + spendOf(t), 0) + (opts.proposedRepairCost || 0);
    const recentFailures = recent.length + (opts.proposedRepairCost ? 1 : 0);

    const dep = computeDepreciation(asset, asOf, opts.overrides);
    const life = asset.usefulLifeYears || 0;
    const ageYears = asset.capitalizedOn ? Math.max(0, daysBetween(asset.capitalizedOn, asOf) / 365.25) : 0;
    const remainingLifeYears = Math.max(0, life - ageYears);

    const lifetimeRatio = replacementCost > 0 ? lifetimeRepairSpend / replacementCost : 0;
    const recentRatio = replacementCost > 0 ? recentRepairSpend / replacementCost : 0;

    const reasons: AdvisorReason[] = [];
    const add = (points: number, text: string) => reasons.push({ points, text });
    const pct = (r: number) => `${Math.round(r * 100)}%`;

    if (lifetimeRatio >= 0.5) add(35, `Total repair spend is ${pct(lifetimeRatio)} of the replacement cost (the usual 50% rule is crossed).`);
    else if (lifetimeRatio >= 0.3) add(15, `Total repair spend is ${pct(lifetimeRatio)} of the replacement cost.`);

    if (recentRatio >= 0.3) add(20, `The last 12 months of repairs cost ${pct(recentRatio)} of a replacement.`);
    else if (recentRatio >= 0.15) add(8, `The last 12 months of repairs cost ${pct(recentRatio)} of a replacement.`);

    if (recentFailures >= 3) add(15, `${recentFailures} breakdowns in the last 12 months.`);
    else if (recentFailures === 2) add(6, '2 breakdowns in the last 12 months.');

    if (life > 0 && ageYears >= life) add(20, `Past its useful life (${round1(ageYears)} of ${life} years).`);
    else if (life > 0 && remainingLifeYears <= 1) add(8, `Less than a year of useful life left (${round1(remainingLifeYears)} years).`);
    else if (life > 0 && ageYears < life * 0.5 && lifetimeRatio < 0.3) add(-10, `Still young (${round1(ageYears)} of ${life} years) with modest repair history.`);

    if (asset.condition === AssetCondition.Unserviceable) add(25, 'Recorded condition is Unserviceable.');
    else if (asset.condition === AssetCondition.Poor) add(10, 'Recorded condition is Poor.');

    if (asset.criticality === Criticality.High && recentFailures >= 2) add(10, 'Business-critical asset failing repeatedly.');

    if (asset.warrantyExpiry && asset.warrantyExpiry >= asOf) add(-25, `Still under warranty until ${asset.warrantyExpiry}; repairs should cost nothing.`);

    const score = Math.max(0, Math.min(100, reasons.reduce((s, r) => s + r.points, 0)));
    const verdict: Verdict = score >= 60 ? 'Replace' : score >= 35 ? 'Review' : 'Repair';
    const loss = Math.max(0, dep.netBookValue);

    let recommendation: string;
    if (verdict === 'Replace') {
        recommendation = loss > 0
            ? `Plan a replacement. Replacing now writes off about ${Math.round(loss).toLocaleString('en-IN')} of book value, but further repairs are unlikely to pay back.`
            : 'Plan a replacement. The asset is fully depreciated, so there is no book loss.';
    } else if (verdict === 'Review') {
        recommendation = 'Borderline. Get a repair quote and compare it with the replacement cost before approving more spend.';
    } else {
        recommendation = reasons.some(x => x.points > 0) ? 'Keep repairing; nothing yet argues for replacement.' : 'No repair history or risk signals. Keep it in service.';
    }

    return {
        assetId: asset.id, score, verdict, reasons, replacementCost,
        replacementCostSource: useVariant ? 'Variant standard cost' : 'Original purchase cost',
        lifetimeRepairSpend, recentRepairSpend, recentFailures, lifetimeRatio, recentRatio,
        ageYears, remainingLifeYears, netBookValue: dep.netBookValue, lossOnEarlyReplacement: loss, recommendation,
    };
}

/** Advises every in-service asset; sorted worst-first. Assets with no signal at all are omitted unless asked for. */
export function adviseAll(assets: Asset[], tickets: ServiceTicket[], opts: AdvisorOptions, includeQuiet = false): AdvisorResult[] {
    const out: AdvisorResult[] = [];
    for (const a of assets) {
        if (!ACTIVE.includes(a.status) || a.archivedOn) continue;
        const r = advise(a, tickets, opts);
        if (includeQuiet || r.reasons.some(x => x.points > 0)) out.push(r);
    }
    return out.sort((x, y) => y.score - x.score || y.lifetimeRepairSpend - x.lifetimeRepairSpend);
}

export function summariseAdvice(rs: AdvisorResult[]) {
    return {
        replace: rs.filter(r => r.verdict === 'Replace').length,
        review: rs.filter(r => r.verdict === 'Review').length,
        replaceCost: rs.filter(r => r.verdict === 'Replace').reduce((s, r) => s + r.replacementCost, 0),
        repairSpend12m: rs.reduce((s, r) => s + r.recentRepairSpend, 0),
    };
}
import { Asset, CostEvent, DepreciationMethod, DepreciationRateRule, DepreciationRateType } from '../types';
import { findDepreciationOverride, computeDepreciation } from './depreciation';
import { today } from './format';

/**
 * Phase 3.3: depreciation that ROLLS FORWARD through an asset's dated cost events instead of
 * recomputing everything from the capitalisation date using today's purchaseCost.
 *
 * Why: lib/depreciation.ts's computeDepreciation() takes the asset's CURRENT purchaseCost and
 * depreciates it from day one. When a capital upgrade is added later (purchaseCost goes up), every
 * past year is silently re-stated as if the upgrade had always been there, so periods already
 * locked and posted no longer agree with a fresh calculation. Here each event only affects the
 * time after it, so history never moves.
 *
 * Method (matches the golden case in tests/depreciationRollForward.test.ts):
 *   - Walk from the capitalisation date to the end date, split at every event date.
 *   - SLM: charge for a stretch = (carrying - salvage) / remaining months of the ORIGINAL life
 *     x months in the stretch. An upgrade or impairment is therefore spread over the remaining
 *     life (Schedule II / Ind AS 16 treatment), not restarted.
 *   - WDV: carrying x (1 - (1 - annual rate)^(months/12)), never below salvage.
 *   - Salvage = salvage % x gross cost (capitalisation + upgrades). Impairments and revaluations
 *     change the carrying amount only.
 *   - Dates are read by parts (year, month, day); nothing here goes through `new Date(string)`
 *     in local time, so results do not shift with the viewer's time zone.
 *
 * Nothing in the app calls this yet: switching callers over changes real figures and needs the
 * restated-assets review in the guide (step 3.3). Use diffEngines() for that review.
 */

// ---------------------------------------------------------------------------------------------
// Date helpers (UTC arithmetic on ISO yyyy-mm-dd strings)
// ---------------------------------------------------------------------------------------------
const parts = (iso: string): [number, number, number] => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return [y, m, d];
};
const utc = (iso: string): number => { const [y, m, d] = parts(iso); return Date.UTC(y, m - 1, d); };
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const addDaysUtc = (value: string, days: number): string => iso(utc(value) + days * 86_400_000);
const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** value + n whole months, clamping the day to the target month's length. */
const addMonths = (value: string, n: number): string => {
    const [y, m, d] = parts(value);
    const idx = y * 12 + (m - 1) + n;
    const ny = Math.floor(idx / 12);
    const nm = (idx % 12) + 1;
    return iso(Date.UTC(ny, nm - 1, Math.min(d, daysInMonth(ny, nm))));
};

/** Months from `from` (inclusive) to `to` (EXCLUSIVE), counting a part month by its day share.
 *  1 Apr -> 1 Oct is exactly 6; 1 Apr -> 16 Apr is 15/30. */
export const monthsBetween = (from: string, to: string): number => {
    if (to <= from) return 0;
    const [fy, fm] = parts(from);
    const [ty, tm] = parts(to);
    let whole = (ty - fy) * 12 + (tm - fm);
    if (addMonths(from, whole) > to) whole -= 1;
    const anchor = addMonths(from, whole);
    const [ay, am] = parts(anchor);
    const rest = (utc(to) - utc(anchor)) / 86_400_000;
    return whole + rest / daysInMonth(ay, am);
};

// ---------------------------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------------------------
export interface RollForwardParams {
    capitalisedOn: string;
    method: DepreciationMethod;
    usefulLifeYears: number;
    salvageValuePct: number;
    /** Annual WDV rate in percent. Omitted -> derived from life and salvage on the opening cost. */
    wdvRatePercent?: number;
    events: CostEvent[];
}

export interface Segment {
    /** First day of the stretch. */
    start: string;
    /** First day AFTER the stretch (exclusive end). */
    endExclusive: string;
    opening: number;
    charge: number;
    closing: number;
    /** Events applied at `start`, before this stretch's charge. */
    applied: CostEvent[];
}

const KIND_ORDER: Record<string, number> = { Capitalisation: 0, CapitalUpgrade: 1, PriorPeriodAdj: 2, Revaluation: 3, Impairment: 4 };

const sortedEvents = (events: CostEvent[], capitalisedOn: string): CostEvent[] =>
    events
        .map(e => ({ ...e, eventDate: e.eventDate < capitalisedOn ? capitalisedOn : e.eventDate }))
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate) || (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9));

/**
 * Runs the roll-forward from capitalisation through `throughInclusive`.
 * `extraBreaks` splits stretches at additional dates (e.g. financial-year starts) so callers can
 * read exact per-period figures.
 */
export const rollForward = (params: RollForwardParams, throughInclusive: string, extraBreaks: string[] = []): Segment[] => {
    const { capitalisedOn, method } = params;
    const endExclusive = addDaysUtc(throughInclusive, 1);
    if (endExclusive <= capitalisedOn) return [];

    const events = sortedEvents(params.events, capitalisedOn);
    const lifeMonths = Math.max(1, params.usefulLifeYears || 1) * 12;
    const breaks = Array.from(new Set([
        capitalisedOn,
        ...events.map(e => e.eventDate),
        ...extraBreaks,
    ])).filter(d => d >= capitalisedOn && d < endExclusive).sort();

    let carrying = 0;
    let gross = 0;
    let rate: number | undefined = params.wdvRatePercent != null ? params.wdvRatePercent / 100 : undefined;
    const segments: Segment[] = [];

    for (let i = 0; i < breaks.length; i += 1) {
        const start = breaks[i];
        const end = i + 1 < breaks.length ? breaks[i + 1] : endExclusive;
        const applied = events.filter(e => e.eventDate === start);
        for (const e of applied) {
            carrying += e.amount;
            if (e.kind === 'Capitalisation' || e.kind === 'CapitalUpgrade') gross += e.amount;
        }
        if (rate === undefined && method === DepreciationMethod.WDV && gross > 0) {
            const salvage0 = (gross * (params.salvageValuePct || 0)) / 100;
            rate = salvage0 > 0 ? 1 - Math.pow(salvage0 / gross, 1 / (lifeMonths / 12)) : 1 - Math.pow(0.05, 1 / (lifeMonths / 12));
        }
        const salvage = (gross * (params.salvageValuePct || 0)) / 100;
        const depreciable = Math.max(0, carrying - salvage);
        const months = monthsBetween(start, end);
        const monthsLeft = Math.max(0, lifeMonths - monthsBetween(capitalisedOn, start));

        let charge = 0;
        if (method !== DepreciationMethod.None && depreciable > 0 && monthsLeft > 0) {
            if (method === DepreciationMethod.WDV) {
                charge = carrying * (1 - Math.pow(1 - (rate ?? 0), months / 12));
            } else {
                charge = (depreciable / monthsLeft) * Math.min(months, monthsLeft);
            }
            charge = Math.min(charge, depreciable);
        }
        const opening = carrying;
        carrying -= charge;
        segments.push({ start, endExclusive: end, opening, charge, closing: carrying, applied });
    }
    return segments;
};

/** Net book value at the end of `asOf` (inclusive). */
export const nbvOn = (params: RollForwardParams, asOf: string): number => {
    const segs = rollForward(params, asOf);
    return segs.length ? segs[segs.length - 1].closing : 0;
};

/** Depreciation charged from `fromInclusive` to `toInclusive`. Impairments are NOT depreciation. */
export const chargeBetween = (params: RollForwardParams, fromInclusive: string, toInclusive: string): number =>
    rollForward(params, toInclusive, [fromInclusive, addDaysUtc(toInclusive, 1)])
        .filter(s => s.start >= fromInclusive && s.endExclusive <= addDaysUtc(toInclusive, 1))
        .reduce((total, s) => total + s.charge, 0);

/** Sum of events of the given kinds dated inside the range (e.g. impairment for the year). */
export const eventsTotalBetween = (events: CostEvent[], kinds: CostEvent['kind'][], fromInclusive: string, toInclusive: string): number =>
    events.filter(e => kinds.includes(e.kind) && e.eventDate >= fromInclusive && e.eventDate <= toInclusive)
        .reduce((total, e) => total + e.amount, 0);

/** Profit (+) or loss (-) on disposal: proceeds minus NBV on the disposal date. */
export const disposalGainLoss = (params: RollForwardParams, disposalDate: string, proceeds: number): number =>
    proceeds - nbvOn(params, disposalDate);

// ---------------------------------------------------------------------------------------------
// Asset adapters
// ---------------------------------------------------------------------------------------------
/** The events for an asset: its recorded cost events, or a single Capitalisation of purchaseCost
 *  when none have been recorded yet (assets from before supabase/46_asset_cost_events.sql). */
export const eventsForAsset = (asset: Asset): CostEvent[] => {
    if (asset.costEvents && asset.costEvents.length > 0) return asset.costEvents;
    return [{ kind: 'Capitalisation', eventDate: asset.capitalizedOn || asset.purchaseDate, amount: asset.purchaseCost || 0 }];
};

export const paramsForAsset = (
    asset: Asset,
    overrides?: DepreciationRateRule[],
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
    asOf: string = today(),
): RollForwardParams => {
    const override = findDepreciationOverride(asset.categoryId, overrides, rateType, asOf);
    return {
        capitalisedOn: asset.capitalizedOn || asset.purchaseDate,
        method: override?.method ?? asset.depreciationMethod,
        usefulLifeYears: override?.usefulLifeYears ?? asset.usefulLifeYears,
        salvageValuePct: override?.salvageValuePct ?? asset.salvageValuePct,
        wdvRatePercent: override?.wdvRatePercent ?? undefined,
        events: eventsForAsset(asset),
    };
};

/** Net book value of an asset on `asOf`, stopping at its disposal date. */
export const assetNbv = (
    asset: Asset,
    asOf: string = today(),
    overrides?: DepreciationRateRule[],
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
): number => {
    const through = asset.disposal?.date && asset.disposal.date < asOf ? asset.disposal.date : asOf;
    return nbvOn(paramsForAsset(asset, overrides, rateType, asOf), through);
};

export interface EngineDifference {
    assetId: string;
    assetTag: string;
    asOf: string;
    legacy: number;
    rollForward: number;
    difference: number;
}

/**
 * Step 3.3 review tool: runs the old and the new calculation for every asset on each date and
 * lists those that disagree by more than `tolerance` rupees. For assets with no cost events this
 * is mostly whole-month versus exact-day rounding; for assets with capital upgrades it shows the
 * restatement. Hand the list to your CA before switching callers over.
 */
export const diffEngines = (
    assets: Asset[],
    asOfDates: string[],
    overrides?: DepreciationRateRule[],
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
    tolerance = 1,
): EngineDifference[] => {
    const rows: EngineDifference[] = [];
    for (const asset of assets) {
        for (const asOf of asOfDates) {
            if ((asset.capitalizedOn || asset.purchaseDate) > asOf) continue;
            // The old engine counts completed months up to (not including) the date it is given;
            // this engine's asOf is end-of-day. Ask the old one for the next day so both describe
            // the same moment.
            const legacy = computeDepreciation(asset, addDaysUtc(asOf, 1), overrides, rateType).netBookValue;
            const next = assetNbv(asset, asOf, overrides, rateType);
            if (Math.abs(legacy - next) > tolerance) {
                rows.push({ assetId: asset.id, assetTag: asset.assetTag, asOf, legacy, rollForward: next, difference: next - legacy });
            }
        }
    }
    return rows;
};
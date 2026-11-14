import { Asset, DepreciationLedgerEntry, DepreciationPeriod, DepreciationPeriodType, DepreciationRateRule, DepreciationRateType } from '../types';
import { addDays, DEFAULT_FISCAL_YEAR_START_MONTH, isValidMonth } from './format';
import { computeDepreciation } from './depreciation';

/**
 * AUDIT fix B5 (Code Review and Change Report, Phase 1): "Depreciation is computed live, never
 * posted ... There is no period run, no period lock." This module is the pure math behind
 * actually POSTING a period: given a period's start/end and the asset list, it computes each
 * asset's opening value, charge and closing value for exactly that period (not since
 * capitalisation) and hands back the rows store/AssetStore.tsx's runDepreciationPeriod sends to
 * the run_depreciation_period RPC (see supabase/23_depreciation_run.sql), which inserts them and
 * locks the period atomically, in one step neither this module nor the client can undo.
 *
 * Nothing here writes anything -- it only computes. The write/lock step lives in AssetStore.tsx
 * precisely so this stays a plain, easily-tested function.
 */

export interface PeriodRange {
    periodType: DepreciationPeriodType;
    periodKey: string;
    periodStart: string;
    periodEnd: string;
}

// AUDIT fix D8 (Code Review and Change Report, Phase 3): "fiscalYear assumes an April start.
// Fix: company-level fiscal calendar setting." This function hardcoded the Apr-Mar boundary a
// SECOND time, independently of lib/format.ts's fiscalYear() -- fixing only that one would have
// left every POSTED (locked, irreversible per the module header above) depreciation period still
// silently assuming April no matter what a company configured. `fiscalYearStartMonth` (1-12)
// now drives both ends of the range; omitting it keeps the exact Apr 1 - Mar 31 range this
// function has always produced, so every period already posted under the old hardcoded version
// is still described identically by this same fy label.
/** Builds a Yearly period range for the financial year labelled `fy` (e.g. "2025-26"), starting
 *  on `fiscalYearStartMonth` (1-12, defaults to April) of the label's first calendar year and
 *  ending the day before that same month one year later -- e.g. with the default, "2025-26" ->
 *  2025-04-01..2026-03-31; with fiscalYearStartMonth=1 (a plain calendar year), "2025-26" ->
 *  2025-01-01..2025-12-31. */
export const yearlyPeriod = (fy: string, fiscalYearStartMonth: number = DEFAULT_FISCAL_YEAR_START_MONTH): PeriodRange => {
    const startYear = parseInt(fy.slice(0, 4), 10);
    // Falls back to the default rather than clamping to the nearest in-range month -- see
    // lib/format.ts's isValidMonth comment for why.
    const startMonth = isValidMonth(fiscalYearStartMonth) ? fiscalYearStartMonth : DEFAULT_FISCAL_YEAR_START_MONTH;
    const mm = String(startMonth).padStart(2, '0');
    const periodStart = `${startYear}-${mm}-01`;
    // The day before `startMonth` of the NEXT calendar year -- e.g. startMonth=4 -> the day before
    // (startYear+1)-04-01, i.e. (startYear+1)-03-31; startMonth=1 -> the day before
    // (startYear+1)-01-01, i.e. startYear-12-31 (a plain calendar year).
    const periodEnd = addDays(`${startYear + 1}-${mm}-01`, -1);
    return {
        periodType: 'Yearly',
        periodKey: fy,
        periodStart,
        periodEnd,
    };
};

/** Builds a Monthly period range for calendar month `month` (1-12) of `year`, labelled
 *  "YYYY-MM" (e.g. "2025-04"). */
export const monthlyPeriod = (year: number, month: number): PeriodRange => {
    const mm = String(month).padStart(2, '0');
    const start = `${year}-${mm}-01`;
    // Last day of the month: the day before the 1st of the next month.
    const nextMonth = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    return {
        periodType: 'Monthly',
        periodKey: `${year}-${mm}`,
        periodStart: start,
        periodEnd: addDays(nextMonth, -1),
    };
};

export interface DepreciationRunRow {
    assetId: string;
    method: string;
    openingValue: number;
    charge: number;
    closingValue: number;
}

/**
 * Computes one ledger row per asset actually charged within `period` -- an asset not yet
 * capitalised by the period's end, or already fully depreciated before the period even started
 * (nothing left to charge), is left out entirely rather than posted as a zero row. Opening is the
 * asset's NBV the instant before the period starts (or its full cost, if it was capitalised
 * inside this very period); closing is its NBV at the period's end (automatically clamped at
 * disposal by computeDepreciation's own B5 fix, so a mid-period disposal posts only its partial
 * charge up to the disposal date, never beyond it).
 */
/** Already-locked periods and their ledger rows, so a new run can start from what was actually
 *  posted instead of recomputing the past. */
export interface LedgerAnchor {
    periods: Pick<DepreciationPeriod, 'id' | 'rateType' | 'periodEnd'>[];
    ledger: Pick<DepreciationLedgerEntry, 'periodId' | 'assetId' | 'closingValue'>[];
}

/** The closing value this asset was last posted at, in a locked period ending on or before
 *  `onOrBefore`, or undefined if it has never been posted. */
export const lastPostedClosing = (
    anchor: LedgerAnchor,
    assetId: string,
    onOrBefore: string,
    rateType: DepreciationRateType,
): number | undefined => {
    const periodEnd = new Map(
        anchor.periods
            .filter(p => (p.rateType || DepreciationRateType.CompaniesAct) === rateType && p.periodEnd <= onOrBefore)
            .map(p => [p.id, p.periodEnd] as const),
    );
    let best: { end: string; value: number } | undefined;
    for (const row of anchor.ledger) {
        if (row.assetId !== assetId) continue;
        const end = periodEnd.get(row.periodId);
        if (end && (!best || end > best.end)) best = { end, value: row.closingValue };
    }
    return best?.value;
};

/**
 * Phase 3.4: when `anchor` is supplied, an asset that was already posted in an earlier locked
 * period OPENS at the value it was last posted at, and is charged only for THIS period (the
 * growth in accumulated depreciation between the day before the period and its end). So the
 * ledger is continuous (this opening = last closing, to the rupee) and a later change to an
 * asset's cost can no longer reach back and alter what a new period starts from. Without
 * `anchor` the behaviour is exactly what it always was. Archived assets and assets disposed
 * before the period started are left out.
 */
export const buildDepreciationRun = (
    assets: Asset[],
    period: PeriodRange,
    overrides: DepreciationRateRule[],
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
    anchor?: LedgerAnchor,
): DepreciationRunRow[] => {
    const dayBeforeStart = addDays(period.periodStart, -1);
    return assets
        .filter(a => (a.capitalizedOn || a.purchaseDate) <= period.periodEnd)
        // Bug fix: archived (soft-deleted) assets must not keep accruing depreciation.
        .filter(a => !a.archivedOn)
        // Disposed before this period began: nothing left to charge.
        .filter(a => !(a.disposal?.date && a.disposal.date < period.periodStart))
        .map(a => {
            const capitalisedBeforePeriod = (a.capitalizedOn || a.purchaseDate) <= dayBeforeStart;
            const closing = computeDepreciation(a, period.periodEnd, overrides, rateType);
            const posted = anchor ? lastPostedClosing(anchor, a.id, dayBeforeStart, rateType) : undefined;
            if (posted !== undefined) {
                const before = computeDepreciation(a, dayBeforeStart, overrides, rateType);
                const periodCharge = Math.max(0, closing.accumulated - before.accumulated);
                const charge = Math.min(periodCharge, Math.max(0, posted - closing.salvageValue));
                return { assetId: a.id, method: closing.method, openingValue: posted, charge, closingValue: posted - charge };
            }
            const opening = capitalisedBeforePeriod
                ? computeDepreciation(a, dayBeforeStart, overrides, rateType)
                : null;
            const openingValue = opening ? opening.netBookValue : closing.cost;
            const charge = Math.max(0, openingValue - closing.netBookValue);
            return {
                assetId: a.id,
                method: closing.method,
                openingValue,
                charge,
                closingValue: closing.netBookValue,
            };
        })
        // An asset with nothing charged this period (fully depreciated before it started, or a
        // Not-Depreciated category) doesn't need a ledger row -- posting one would just be noise, and
        // it still correctly carries no row forward for future periods to build on incorrectly.
        .filter(row => row.charge > 0);
};

// ---------------------------------------------------------------------------
// Bug-fix additions (audit report findings #5/#7 -- period integrity)
// ---------------------------------------------------------------------------

/** The end date of the latest LOCKED period for this rate type, or undefined if none is locked.
 *  Anything dated on or before this is already posted and must not be changed retroactively. */
export const latestLockedPeriodEnd = (
    periods: Pick<DepreciationPeriod, 'rateType' | 'periodEnd'>[],
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
): string | undefined => {
    const ends = periods.filter(p => (p.rateType || DepreciationRateType.CompaniesAct) === rateType).map(p => p.periodEnd);
    return ends.length ? ends.reduce((a, b) => (a > b ? a : b)) : undefined;
};

/**
 * Periods must be posted in order with no gap and no overlap. Returns an error message when the
 * requested range is not exactly the day after the last locked period (the first ever run for a
 * rate type is allowed to start anywhere), otherwise null.
 */
export const validatePeriodContiguity = (
    periods: Pick<DepreciationPeriod, 'rateType' | 'periodEnd'>[],
    range: Pick<PeriodRange, 'periodStart' | 'periodKey'>,
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
): string | null => {
    const lastEnd = latestLockedPeriodEnd(periods, rateType);
    if (!lastEnd) return null;
    const expectedStart = addDays(lastEnd, 1);
    if (range.periodStart === expectedStart) return null;
    if (range.periodStart <= lastEnd) {
        return `Period ${range.periodKey} overlaps an already locked period (locked through ${lastEnd}).`;
    }
    return `Period ${range.periodKey} would leave a gap: the next period to post must start on ${expectedStart}.`;
};
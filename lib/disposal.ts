import { Asset, AssetStatus, DepreciationRateRule, DepreciationRateType, DisposalLine, DisposalMode, Replacement, TaxCode, UserRole, LIVE_ASSET_STATUSES } from '../types';
import { computeDepreciation } from './depreciation';

/**
 * AUDIT fix B6 (Code Review and Change Report, Phase 1): "Disposal book value is a snapshot at
 * request time ... Completion with a later disposal date does not recompute book value or gain
 * or loss ... There is no GST on sale." Pulled out of store/AssetStore.tsx (same reasoning as
 * B3/D3's lib/capitalization.ts) so the derecognition math and the sale-tax math are unit
 * testable without importing the whole store module.
 */

export interface DerecognitionResult {
    lines: DisposalLine[];
    totalGrossCost: number;
    totalAccumulatedDepreciation: number;
    totalBookValue: number;
}

/**
 * Recomputes every disposal line's gross cost, accumulated depreciation and net book value AS
 * OF `disposalDate` -- the date the asset actually left the register, not whatever date the
 * disposal request happened to be raised on. A line whose asset no longer exists is passed
 * through unchanged rather than dropped, so a completion never silently loses a line.
 */
export const recomputeDerecognition = (
    lines: DisposalLine[],
    assets: Asset[],
    disposalDate: string,
    overrides?: DepreciationRateRule[],
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
): DerecognitionResult => {
    const recomputedLines = lines.map(line => {
        const asset = assets.find(a => a.id === line.assetId);
        if (!asset) return line;
        const summary = computeDepreciation(asset, disposalDate, overrides, rateType);
        return { ...line, grossCost: summary.cost, accumulatedDepreciation: summary.accumulated, bookValue: summary.netBookValue };
    });
    return {
        lines: recomputedLines,
        totalGrossCost: recomputedLines.reduce((t, l) => t + (l.grossCost ?? 0), 0),
        totalAccumulatedDepreciation: recomputedLines.reduce((t, l) => t + (l.accumulatedDepreciation ?? 0), 0),
        totalBookValue: recomputedLines.reduce((t, l) => t + l.bookValue, 0),
    };
};

/**
 * GST on a single disposal line's sale consideration. realisedValue stays the pre-tax amount
 * gainLoss is measured against; this is the separate liability owed to the tax authority on top
 * of it. No tax code selected (scrap/donation/write-off/loss, or a Sale with no GST applicable)
 * -> 0, not a guessed rate.
 */
export const saleTaxAmount = (realisedValue: number, taxCode?: TaxCode): number =>
    taxCode ? (realisedValue * taxCode.ratePercent) / 100 : 0;

// ---------------------------------------------------------------------------
// AUDIT fix C4 (Code Review and Change Report, Phase 2): "Replacement does not derecognise the
// old asset." Completing a replacement used to just flip the old asset's AssetStatus -- no link
// to a disposal, no gain/loss, no vendor credit, and "Return to Vendor" simply became Retired
// with no derecognition at all. Fix: completing a replacement now auto-creates a linked,
// already-Completed Disposal (see store/AssetStore.tsx's completeReplacement) for every
// disposition that actually takes the asset off the register -- everything except "Return to
// Store", which keeps it on the register (so there's nothing to derecognise).
// ---------------------------------------------------------------------------

/** Maps a Replacement's disposition to the DisposalMode its auto-created linked disposal should
 *  use, or null for "Return to Store" (no derecognition -- the asset stays on the register).
 *  "Return to Vendor" maps to Buyback: a vendor replacing a faulty unit and taking the old one
 *  back is the same shape as a vendor buyback (vendor credit in place of a cash sale price). */
export const replacementDispositionToDisposalMode = (
    disposition: Replacement['oldAssetDisposition'],
): DisposalMode | null => {
    switch (disposition) {
        case 'Return to Store': return null;
        case 'Scrap': return DisposalMode.Scrap;
        case 'Sell': return DisposalMode.Sale;
        case 'Return to Vendor': return DisposalMode.Buyback;
        case 'Write-Off (Lost/Stolen)': return DisposalMode.Lost;
        default: return null;
    }
};

/** Builds the auto-created linked disposal's reason text and realised-value defaulting in one
 *  place, so store/AssetStore.tsx's completeReplacement and its tests agree on the wording. A
 *  disposition with no consideration (Scrap, Write-Off) always derecognises at 0, regardless of
 *  what the caller passes in -- there is no vendor credit or sale price to capture there. */
export const linkedDisposalRealisedValue = (
    disposition: Replacement['oldAssetDisposition'],
    enteredValue: number,
): number => (disposition === 'Scrap' || disposition === 'Write-Off (Lost/Stolen)' ? 0 : enteredValue);

// ---------------------------------------------------------------------------
// Bug-fix additions (audit report findings #2, #7, #10)
// ---------------------------------------------------------------------------

/** Finding #7: completing a disposal derecognises assets, so it needs the same OPS-role gate as
 *  every other value-moving document (previously completeDisposal had no role check at all). */
export const canCompleteDisposal = (role: UserRole): boolean =>
    [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(role);

/** Finding #7: an asset that has already left the register cannot be disposed of again. */
export const isDisposableStatus = (status: AssetStatus): boolean =>
    LIVE_ASSET_STATUSES.includes(status) || status === AssetStatus.AwaitingDisposal;

/**
 * Finding #2: the amount a disposal's DOA approval chain should be routed on. It used to be the
 * sale proceeds alone, so scrapping or writing off a high-value asset at Rs 0 landed in the lowest
 * approval band (or auto-approved when no band covered 0). Authority must follow the larger of
 * what is received and what is being taken off the books.
 */
export const disposalApprovalBasis = (
    realisedValue: number,
    lines: DisposalLine[],
    assets: Asset[],
    asOf: string,
    overrides?: DepreciationRateRule[],
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
): number => {
    const { totalBookValue } = recomputeDerecognition(lines, assets, asOf, overrides, rateType);
    return Math.max(realisedValue || 0, totalBookValue || 0);
};

const parts = (d: string): [number, number, number] => {
    const [y, m, day] = d.split('-').map(Number);
    return [y, m, day];
};

/** Whole months from `from` to `to` (day-of-month aware, never negative). Parses the date parts
 *  directly instead of `new Date(string)` so there is no timezone drift. */
export const wholeMonthsBetween = (from: string, to: string): number => {
    const [fy, fm, fd] = parts(from);
    const [ty, tm, td] = parts(to);
    const months = (ty - fy) * 12 + (tm - fm) + (td >= fd ? 0 : -1);
    return Math.max(0, months);
};

export interface ItcReversal {
    /** Quarters elapsed since capitalisation, counting a part-quarter as a full one (Rule 44(6)). */
    quartersUsed: number;
    /** ITC x remaining quarters / 20 -- the proportionate amount. */
    proportionate: number;
    /** What must actually be paid: for a sale the higher of `proportionate` and the output tax on
     *  the sale value (s.18(6) proviso); for scrap / loss / write-off (no consideration) just
     *  `proportionate` (Rule 44(1)). */
    payable: number;
}

/**
 * Finding #10: reversal of Input Tax Credit on capital goods disposed of before the end of their
 * 5-year (20-quarter) block. Needs the ITC originally availed on the asset, which the app must
 * now store at GRN time (see the audit report) -- until then a caller has no figure to pass.
 */
export const itcReversalOnDisposal = (
    itcAvailed: number,
    capitalisedOn: string,
    disposalDate: string,
    mode: DisposalMode,
    outputTaxOnSale = 0,
): ItcReversal => {
    const quartersUsed = Math.ceil(wholeMonthsBetween(capitalisedOn, disposalDate) / 3);
    const remaining = Math.max(0, 20 - quartersUsed);
    const proportionate = Math.round(((itcAvailed || 0) * remaining / 20) * 100) / 100;
    const payable = mode === DisposalMode.Sale ? Math.max(proportionate, outputTaxOnSale || 0) : proportionate;
    return { quartersUsed, proportionate, payable };
};
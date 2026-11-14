import { Asset, AssetCategory, DepreciationRateRule, DepreciationRateType } from '../types';
import { addDays } from './format';
import { computeDepreciation } from './depreciation';

/**
 * AUDIT fix B7 (Code Review and Change Report, Phase 1): "No Fixed Asset Register roll-forward
 * ... Reports show NBV and FY depreciation but not opening gross block, additions, deletions,
 * transfers and closing, nor the matching accumulated-depreciation roll." This module is the
 * pure roll-forward math behind the new "Fixed Asset Register" report in pages/Reports.tsx:
 * for a given period and category, it walks every asset once and buckets its cost and
 * depreciation into opening / additions / deletions / closing for both legs (gross block and
 * accumulated depreciation), the way a Schedule II or tax-audit FAR is laid out.
 *
 * Scope note (also called out where the report is rendered): this gives Income Tax figures on
 * the SAME SLM/WDV engine as the Companies Act column, just over the Income Tax rate-master
 * basis (DepreciationRateType.IncomeTax) -- it is NOT a block-of-assets module (grouping assets
 * into statutory blocks, block-level WDV, the 180-day rule, block additions/deletions). The
 * report itself flags that as "if needed" and types.ts already documents it as a known
 * simplification; building a real block-of-assets engine is a separate, much larger piece of
 * work than the roll-forward report this fix actually asks for.
 *
 * Nothing here writes anything -- it only computes, from whatever's already in state (assets +
 * the Depreciation Rate Master, B5), so a figure derived here always agrees with what the rest
 * of the app (Asset Register, the Depreciation Report, Disposals' B6 derecognition) would show
 * for the same asset on the same date.
 */

export interface FarRow {
    categoryId: string;
    categoryName: string;
    assetCount: number;
    openingGrossBlock: number;
    additions: number;
    deletions: number;
    closingGrossBlock: number;
    openingAccumulatedDepreciation: number;
    depreciationForYear: number;
    accumulatedDepreciationOnDeletions: number;
    closingAccumulatedDepreciation: number;
    openingNetBookValue: number;
    closingNetBookValue: number;
}

const capDateOf = (asset: Asset): string => asset.capitalizedOn || asset.purchaseDate;

/**
 * Whether `asset` belongs in this period's roll at all -- capitalised by the period's end, and
 * not already disposed of before the period started (an asset gone before the period began
 * never touches any of this period's opening/addition/deletion figures).
 */
const inPeriod = (asset: Asset, start: string, end: string): boolean => {
    const cap = capDateOf(asset);
    if (cap > end) return false;
    const disposalDate = asset.disposal?.date;
    if (disposalDate && disposalDate < start) return false;
    return true;
};

/**
 * Builds one FarRow per category (only categories with at least one in-period asset are
 * returned) for the period [start, end], on the given depreciation basis. `dayBeforeStart`
 * should be `start` minus one day -- the instant the period's opening balance is measured as of.
 */
export const buildFarRollForward = (
    assets: Asset[],
    categories: AssetCategory[],
    start: string,
    end: string,
    overrides: DepreciationRateRule[],
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
): FarRow[] => {
    const dayBeforeStart = addDays(start, -1);
    const rows: FarRow[] = [];

    for (const category of categories) {
        const inScope = assets.filter(a => a.categoryId === category.id && inPeriod(a, start, end));
        if (inScope.length === 0) continue;

        let openingGrossBlock = 0;
        let additions = 0;
        let deletions = 0;
        let openingAccumulatedDepreciation = 0;
        let closingAccumulatedDepreciation = 0;
        let accumulatedDepreciationOnDeletions = 0;
        let openingNetBookValue = 0;
        let closingNetBookValue = 0;

        for (const asset of inScope) {
            const cap = capDateOf(asset);
            const disposalDate = asset.disposal?.date;
            const disposedThisPeriod = !!disposalDate && disposalDate >= start && disposalDate <= end;
            const openedBeforePeriod = cap < start;

            // computeDepreciation (AUDIT fix B5) already clamps its own asOf to the asset's disposal
            // date when that's earlier, so calling it with `end` self-selects "as of disposal" for an
            // asset that left mid-period and "as of end" for one still on the register -- exactly the
            // two different things "closing" needs to mean for each case.
            const closing = computeDepreciation(asset, end, overrides, rateType);

            if (openedBeforePeriod) {
                const opening = computeDepreciation(asset, dayBeforeStart, overrides, rateType);
                openingGrossBlock += opening.cost;
                openingAccumulatedDepreciation += opening.accumulated;
                openingNetBookValue += opening.netBookValue;
            } else {
                additions += closing.cost;
            }

            if (disposedThisPeriod) {
                deletions += closing.cost;
                accumulatedDepreciationOnDeletions += closing.accumulated;
                // Derecognised -- contributes nothing to this category's closing balances.
            } else {
                closingAccumulatedDepreciation += closing.accumulated;
                closingNetBookValue += closing.netBookValue;
            }
        }

        rows.push({
            categoryId: category.id,
            categoryName: category.name,
            assetCount: inScope.length,
            openingGrossBlock,
            additions,
            deletions,
            closingGrossBlock: openingGrossBlock + additions - deletions,
            openingAccumulatedDepreciation,
            depreciationForYear: (closingAccumulatedDepreciation + accumulatedDepreciationOnDeletions) - openingAccumulatedDepreciation,
            accumulatedDepreciationOnDeletions,
            closingAccumulatedDepreciation,
            openingNetBookValue,
            closingNetBookValue,
        });
    }

    return rows;
};

export const sumFarRows = (rows: FarRow[]): Omit<FarRow, 'categoryId' | 'categoryName' | 'assetCount'> & { assetCount: number } => rows.reduce(
    (t, r) => ({
        assetCount: t.assetCount + r.assetCount,
        openingGrossBlock: t.openingGrossBlock + r.openingGrossBlock,
        additions: t.additions + r.additions,
        deletions: t.deletions + r.deletions,
        closingGrossBlock: t.closingGrossBlock + r.closingGrossBlock,
        openingAccumulatedDepreciation: t.openingAccumulatedDepreciation + r.openingAccumulatedDepreciation,
        depreciationForYear: t.depreciationForYear + r.depreciationForYear,
        accumulatedDepreciationOnDeletions: t.accumulatedDepreciationOnDeletions + r.accumulatedDepreciationOnDeletions,
        closingAccumulatedDepreciation: t.closingAccumulatedDepreciation + r.closingAccumulatedDepreciation,
        openingNetBookValue: t.openingNetBookValue + r.openingNetBookValue,
        closingNetBookValue: t.closingNetBookValue + r.closingNetBookValue,
    }),
    {
        assetCount: 0, openingGrossBlock: 0, additions: 0, deletions: 0, closingGrossBlock: 0,
        openingAccumulatedDepreciation: 0, depreciationForYear: 0, accumulatedDepreciationOnDeletions: 0,
        closingAccumulatedDepreciation: 0, openingNetBookValue: 0, closingNetBookValue: 0,
    },
);
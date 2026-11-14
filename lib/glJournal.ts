// AUDIT fix B11 (Code Review and Change Report, Phase 3): "No accounting integration ... No GL
// account mapping per category and no journal or voucher export (Tally, Zoho, SAP). Fix: GL
// mapping on category, journal export per period."
//
// GL mapping is the three optional glAssetAccount/glDepreciationExpenseAccount/
// glAccumulatedDepreciationAccount fields added to AssetCategory in types.ts, edited from
// Categories.tsx. This file is the other half: turning a locked depreciation period (AUDIT fix
// B5 -- see lib/depreciationRun.ts and the DepreciationPeriod/DepreciationLedgerEntry rows it
// produces) into a plain double-entry journal, one Dr/Cr pair per category that actually had a
// charge in that period, which Reports.tsx exports as a CSV generic enough for Tally, Zoho or SAP
// to import as a journal voucher (exact column mapping varies by product and is the user's own
// side of the integration -- this app has no accounting-package-specific export format).
//
// Scope cut (disclosed): this covers only the DEPRECIATION journal for a locked period, which is
// what "journal export per period" most naturally names (depreciation is the one thing in this
// app that already has a period concept to export "per"). Capitalisation entries (Dr Asset / Cr
// CWIP or Accounts Payable) and disposal/derecognition entries (Dr Accumulated Depreciation, Dr/
// Cr Gain or Loss, Cr Asset) are NOT included -- each is a one-off entry tied to an individual
// GRN/Project-completion or Disposal transaction rather than a period total, and would need its
// own export triggered from those pages, not this one. The glAssetAccount mapping is captured now
// (so a future capitalisation/disposal export has somewhere to read it from) but nothing in this
// engagement's scope writes to it yet.

import { Asset, AssetCategory, DepreciationLedgerEntry, DepreciationPeriod } from '../types';

export interface JournalLine {
    date: string;
    accountCode: string;
    accountName: string;
    debit: number;
    credit: number;
    narration: string;
}

export interface DepreciationJournalResult {
    lines: JournalLine[];
    /** Categories that had a depreciation charge in this period but no (or only a partial) GL
     *  mapping -- they're left out of `lines` entirely rather than posted with a blank account
     *  code. Surfaced so the caller can warn before export, not silently produce an incomplete
     *  journal. */
    unmappedCategories: string[];
}

// Depreciation charges are stored to the rupee throughout this app (see
// DepreciationLedgerEntry.charge) -- this only absorbs floating-point summation noise.
const ROUNDING = 0.005;

/** Builds the Dr Depreciation Expense / Cr Accumulated Depreciation journal for one locked
 *  period, one pair of lines per category that had a non-zero charge. Every asset's charge in
 *  `ledgerEntries` is matched to its category via `assets`; an asset no longer present in
 *  `assets` (should not happen -- assets aren't hard-deleted once they have ledger history, see
 *  lib/assetArchive.ts) is skipped rather than thrown on, since this is a reporting export, not a
 *  write path. */
export const buildDepreciationJournal = (
    period: Pick<DepreciationPeriod, 'periodKey' | 'periodEnd' | 'rateType'>,
    ledgerEntries: DepreciationLedgerEntry[],
    assets: Pick<Asset, 'id' | 'categoryId'>[],
    categories: AssetCategory[],
): DepreciationJournalResult => {
    const categoryById = new Map(categories.map(c => [c.id, c]));
    const assetCategoryId = new Map(assets.map(a => [a.id, a.categoryId]));

    const chargeByCategory = new Map<string, number>();
    for (const entry of ledgerEntries) {
        const categoryId = assetCategoryId.get(entry.assetId);
        if (!categoryId) continue;
        if (Math.abs(entry.charge) < ROUNDING) continue;
        chargeByCategory.set(categoryId, (chargeByCategory.get(categoryId) || 0) + entry.charge);
    }

    const lines: JournalLine[] = [];
    const unmappedCategories: string[] = [];

    // Sorted by category name so the export is stable/diffable run to run, not dependent on Map
    // insertion order (which itself depends on ledgerEntries' own order).
    const categoryIds = [...chargeByCategory.keys()].sort((a, b) => {
        const nameA = categoryById.get(a)?.name || a;
        const nameB = categoryById.get(b)?.name || b;
        return nameA.localeCompare(nameB);
    });

    for (const categoryId of categoryIds) {
        const amount = Math.round(chargeByCategory.get(categoryId)! * 100) / 100;
        const category = categoryById.get(categoryId);
        if (!category || !category.glDepreciationExpenseAccount || !category.glAccumulatedDepreciationAccount) {
            unmappedCategories.push(category?.name || categoryId);
            continue;
        }
        const narration = `Depreciation for ${period.periodKey} (${period.rateType}) -- ${category.name}`;
        lines.push({
            date: period.periodEnd, accountCode: category.glDepreciationExpenseAccount,
            accountName: `Depreciation Expense -- ${category.name}`, debit: amount, credit: 0, narration,
        });
        lines.push({
            date: period.periodEnd, accountCode: category.glAccumulatedDepreciationAccount,
            accountName: `Accumulated Depreciation -- ${category.name}`, debit: 0, credit: amount, narration,
        });
    }

    return { lines, unmappedCategories };
};
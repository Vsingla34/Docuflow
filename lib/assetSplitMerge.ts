// AUDIT fix C9 ("asset split or merge", the tenth and final capability on the report's own C9
// list).
//
// Context: there was no way to divide one Asset record into several, or combine several Asset
// records into one, at all -- a line item received or entered as a single asset (e.g. "10
// office chairs" bought and capitalised as one register row) had no path to become ten separate,
// individually trackable assets, and two records that turned out to be the same physical item (or
// that should simply be tracked together going forward) had no path to become one. This file is
// the pure logic behind both flows; store/AssetStore.tsx's splitAsset/mergeAssets are the actions
// that apply it.
//
// Split: one existing asset (the "parent") becomes N >= 2 brand new child assets. Each child gets
// its own assetTag/name and an even share of the parent's purchaseCost (allocateSplitCost below
// -- the last child absorbs whatever an even division can't split exactly, so the parts always
// sum back to the original cost). Every other field (category, variant, department, location,
// custodian, condition, criticality, dates, useful life, etc.) is copied from the parent as a
// starting point; the user edits a child afterwards (via the ordinary Edit Asset form) if any of
// them should actually differ per unit -- this fix is about being able to split the record at
// all, not a line-by-line redistribution wizard. The parent itself moves to AssetStatus.Split and
// records the new children on Asset.splitIntoAssetIds; each child's Asset.parentAssetId points
// back to it.
//
// Merge: N >= 2 existing assets (the "sources") become one brand new asset. purchaseCost is
// summed (mergedCost below); every other field is taken from the FIRST selected source as a
// template, with the new asset's own tag/name supplied by the user -- there's no attempt to
// reconcile sources from different categories or with different useful lives into one rule,
// since the person merging them is best placed to pick compatible assets and fix up anything
// that doesn't carry over cleanly afterwards via Edit Asset. Each source moves to
// AssetStatus.Merged and records the new asset on Asset.mergedIntoAssetId; the new asset records
// every source on Asset.mergedFromAssetIds.
//
// Disclosed scope cuts: no DOA approval chain for either flow (unlike Replacement/Disposal) --
// like Consumables/Meter Readings/Preventive Maintenance/Vendor Quotations before it, this is
// gated purely by role (canSplitOrMergeAssets below) and the calling page's own canEdit, not a
// value-based sign-off workflow the audit finding didn't ask for. No automatic depreciation
// catch-up/reallocation between parent and children or sources and result -- each new row starts
// depreciating from its own capitalizedOn exactly like any other asset; getting the opening
// position exactly right for a mid-life split/merge is a finance judgement call this fix doesn't
// attempt to automate. Split/merged-away assets are excluded from LIVE_ASSET_STATUSES (same as
// Retired), so they drop out of audits and reports the same way a retired asset already does.

import { Asset, AssetStatus, UserRole } from '../types';

/** Same OPS-role reasoning as canManageBudgets/canRecordVendorQuotations -- splitting or merging
 *  asset records is a records-management decision, not something every Employee role should
 *  reach. */
export const canSplitOrMergeAssets = (role: UserRole): boolean =>
    [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(role);

/** Only a "live" asset makes sense to split or merge -- one already Retired/Sold/Scrapped/
 *  Written Off/Lost, or already Split/Merged away, has nothing left to divide or combine. */
export const isSplittableOrMergeable = (asset: Pick<Asset, 'status'>): boolean =>
    ![AssetStatus.Split, AssetStatus.Merged, AssetStatus.Sold, AssetStatus.Scrapped, AssetStatus.WrittenOff, AssetStatus.Lost, AssetStatus.Retired].includes(asset.status);

export interface SplitPartDraft {
    assetTag: string;
    name?: string;
}

/** `existingTags` should already be lower-cased (the caller normalises once rather than this
 *  running toLowerCase() on every comparison). */
export const validateSplitDraft = (
    parts: SplitPartDraft[],
    existingTags: Set<string>,
): { ok: true } | { ok: false; error: string } => {
    if (parts.length < 2) return { ok: false, error: 'Split into at least two assets.' };
    const seen = new Set<string>();
    for (const part of parts) {
        const tag = part.assetTag.trim();
        if (!tag) return { ok: false, error: 'Every new asset needs a tag.' };
        const key = tag.toLowerCase();
        if (seen.has(key)) return { ok: false, error: `Asset tag "${tag}" is used more than once.` };
        if (existingTags.has(key)) return { ok: false, error: `Asset tag "${tag}" is already in use.` };
        seen.add(key);
    }
    return { ok: true };
};

/** Even split of a total cost across `count` parts, pre-tax, rounded to paise -- the last part
 *  absorbs whatever an even division can't divide exactly, so the parts always sum back to
 *  exactly the original total (no rounding drift lost or gained across the split). */
export const allocateSplitCost = (totalCost: number, count: number): number[] => {
    if (count <= 0) return [];
    const each = Math.floor((totalCost / count) * 100) / 100;
    const allocations = Array(count).fill(each);
    const allocatedSoFar = each * (count - 1);
    allocations[count - 1] = Math.round((totalCost - allocatedSoFar) * 100) / 100;
    return allocations;
};

export interface MergeSourceDraft {
    id: string;
    purchaseCost: number;
}

/** `existingTags` should already be lower-cased, same convention as validateSplitDraft. */
export const validateMergeDraft = (
    sourceIds: string[],
    newTag: string,
    existingTags: Set<string>,
): { ok: true } | { ok: false; error: string } => {
    if (sourceIds.length < 2) return { ok: false, error: 'Select at least two assets to merge.' };
    if (new Set(sourceIds).size !== sourceIds.length) return { ok: false, error: 'The same asset was selected twice.' };
    const tag = newTag.trim();
    if (!tag) return { ok: false, error: 'The merged asset needs a tag.' };
    if (existingTags.has(tag.toLowerCase())) return { ok: false, error: `Asset tag "${tag}" is already in use.` };
    return { ok: true };
};

export const mergedCost = (sources: MergeSourceDraft[]): number => sources.reduce((total, s) => total + s.purchaseCost, 0);

export const describeSplit = (parentTag: string, childTags: string[]): string =>
    `Split into ${childTags.length} assets (${childTags.join(', ')}) from ${parentTag}.`;

export const describeChildCreated = (parentTag: string): string =>
    `Created by splitting ${parentTag}.`;

export const describeMerge = (sourceTags: string[], resultTag: string): string =>
    `Merged ${sourceTags.join(', ')} into ${resultTag}.`;

export const describeMergeResultCreated = (sourceTags: string[]): string =>
    `Created by merging ${sourceTags.join(', ')}.`;
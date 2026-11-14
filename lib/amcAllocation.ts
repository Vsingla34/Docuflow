// AUDIT fix B12 (Code Review and Change Report, Phase 3): "AMC cost is not allocated to the
// assets or cost centres it covers." Fix: "allocate AMC cost."
//
// Scope: an AMC contract (AmcContract.contractValue) names no per-asset breakdown anywhere in
// this app -- vendors quote one lump sum for the whole covered list, not a priced schedule.
// This splits that lump sum evenly across the contract's covered assets, which is a disclosed
// simplification, not a true activity-based allocation (a high-value server and a low-value
// printer on the same contract get the same per-asset share). A priced-per-asset schedule would
// need the contract draft form to collect it, which is a separate, larger form-design change the
// fix text doesn't ask for; this delivers the per-asset and per-cost-centre numbers the fix text
// actually names, from the one number the app already has.

import { AmcContract } from '../types';

export interface AmcAssetAllocation {
    assetId: string;
    share: number;
}

/** Splits `contract.contractValue` evenly across its covered assets. Returns [] for a contract
 *  that covers no assets (nothing to divide by, and nothing to show). */
export function allocateAmcCostPerAsset(contract: Pick<AmcContract, 'assetIds' | 'contractValue'>): AmcAssetAllocation[] {
    const n = contract.assetIds.length;
    if (n === 0) return [];
    const share = contract.contractValue / n;
    return contract.assetIds.map(assetId => ({ assetId, share }));
}

export interface AmcCostCentreAllocation {
    departmentId: string;
    totalShare: number;
    assetCount: number;
}

/** Rolls the per-asset split up to each covered asset's department (the app's stand-in for a
 *  cost centre -- see Department.costCenter). An asset not found in `assets` (e.g. since
 *  disposed and dropped from the register) or with no departmentId is excluded from the
 *  roll-up, not silently folded into an "unknown" bucket, so the totals shown only ever cover
 *  assets the caller can actually identify. Sorted by totalShare descending so the biggest cost
 *  centre impact shows first. */
export function allocateAmcCostPerCostCentre(
    contract: Pick<AmcContract, 'assetIds' | 'contractValue'>,
    assets: { id: string; departmentId?: string }[],
): AmcCostCentreAllocation[] {
    const perAsset = allocateAmcCostPerAsset(contract);
    const byDept = new Map<string, AmcCostCentreAllocation>();
    for (const { assetId, share } of perAsset) {
        const asset = assets.find(a => a.id === assetId);
        if (!asset?.departmentId) continue;
        const existing = byDept.get(asset.departmentId);
        if (existing) {
            existing.totalShare += share;
            existing.assetCount += 1;
        } else {
            byDept.set(asset.departmentId, { departmentId: asset.departmentId, totalShare: share, assetCount: 1 });
        }
    }
    return [...byDept.values()].sort((a, b) => b.totalShare - a.totalShare);
}
// AUDIT fix B12 (Code Review and Change Report, Phase 3): "Repairs and AMC cost treatment are
// simplistic. closeServiceTicket records only the resolution text, not the cost, on the asset
// timeline. No capital improvement versus revenue expense classification -- a repair that should
// be added to the asset's cost (e.g. a major overhaul) is never distinguished from a routine
// repair expense. AMC cost is not allocated to the assets or cost centres it covers."
// Fix: "classify at ticket close, add capital upgrades to cost with approval, show cost on the
// asset timeline, allocate AMC cost."
//
// This file covers the first three pieces -- classification at close, the approval gate that
// decides whether a 'Capital' classification actually capitalises anything, and the asset-
// timeline wording for both the close event and the later approval decision. AMC cost allocation
// is a separate, unrelated calculation and lives in lib/amcAllocation.ts instead.
//
// The approval gate mirrors AUDIT fix C5's decideAuditCorrection pattern exactly (see
// lib/audit.ts's canDecideAuditCorrection/CORRECTION_RESULTS): a ticket closed with
// costClassification 'Capital' does NOT touch the asset's purchaseCost by itself -- it only
// queues ServiceTicket.capitalizationStatus = 'Pending'. The cost basis changes only once a
// Superadmin/Admin/Management user explicitly approves it via decideCapitalUpgrade in
// store/AssetStore.tsx, with a reason on record either way.

import { UserRole } from '../types';

export type RepairCostClassification = 'Revenue' | 'Capital';

// Same three roles AUDIT fix C5 trusts with an unreviewed register/cost change (see
// lib/audit.ts's AUDIT_CORRECTION_APPROVER_ROLES). Kept as its own list, not imported from
// there, so the two gates stay free to diverge if the roles that should decide repairs-vs-
// capex ever differ from the roles that decide audit corrections.
const CAPITAL_UPGRADE_APPROVER_ROLES: UserRole[] = [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT];

export const canDecideCapitalUpgrade = (role: UserRole): boolean => CAPITAL_UPGRADE_APPROVER_ROLES.includes(role);

/** The asset-timeline detail text for the RepairCompleted event raised when a ticket closes.
 *  Always names the actual cost (closeServiceTicket used to drop it entirely -- the core bug
 *  this fix addresses), plus a short note on how that cost is being treated. */
export const describeRepairCompletion = (resolution: string, actualCost: number, classification: RepairCostClassification): string => {
    const costNote = classification === 'Capital'
        ? `capital upgrade of ₹${actualCost.toLocaleString('en-IN')} -- pending approval to add to asset cost`
        : `revenue expense of ₹${actualCost.toLocaleString('en-IN')}`;
    return `${resolution} (${costNote})`;
};

/** The asset-timeline detail text for the later CapitalUpgradeApplied/Updated event once an
 *  Admin/Management/Superadmin user decides the queued capitalisation. Mirrors
 *  lib/audit.ts's describeCorrection -- same shape, different subject. */
export const describeCapitalDecision = (decision: 'Approved' | 'Rejected', actualCost: number, newPurchaseCost: number, reason: string, ticketNo: string): string => {
    if (decision === 'Approved') {
        return `Capital upgrade of ₹${actualCost.toLocaleString('en-IN')} from ${ticketNo} approved and added to asset cost (new cost ₹${newPurchaseCost.toLocaleString('en-IN')}): ${reason}`;
    }
    return `Capital upgrade of ₹${actualCost.toLocaleString('en-IN')} from ${ticketNo} rejected -- stays a revenue expense, asset cost unchanged: ${reason}`;
};
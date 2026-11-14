// AUDIT fix B8 (Code Review and Change Report, Phase 3): "CWIP is thin."
//
// Finding: "Entries are manual only (no link to PO, GRN or invoices). addProjectEntry has no
// budget overspend check. Capitalisation date is forced to today. One project becomes exactly
// one asset with a placeholder serial PRJ-.... Fix: link entries to documents, budget alerts or
// stop, capitalisation date input, split into multiple assets or components, CWIP ageing
// report."
//
// The PO-linking slice above shipped out of sequence, early, at the user's direct request ("add
// the PO in the CWIP Projects page ... for all the records"), with the rest of B8's fix text
// explicitly disclaimed at the time. This file now also covers the remaining four pieces of that
// fix text, completing B8 in its normal place in the engagement's own Phase 3 rollout order:
//   - Budget overspend check (wouldExceedBudget): addProjectEntry now refuses an entry that would
//     push totalSpent past the project's own `budget` field, unless the caller explicitly
//     confirms it should proceed anyway (a hard stop with an override, not a silent alert -- the
//     fix text's "alerts or stop" either way needed *some* check where there was none at all).
//   - Capitalisation date input (validateCapitalizationDate): Complete & Capitalise now takes a
//     user-entered date instead of forcing `today()`, validated to fall within the project's own
//     life (on/after its start date, not in the future -- an asset can't be capitalised before
//     the project that produced it began, or before it exists).
//   - Split into multiple assets (validateAssetAllocations): completeProject now takes a list of
//     one-or-more asset allocations (category/variant/location/department + a cost share) that
//     must add up to the project's totalSpent, instead of always producing exactly one asset with
//     the whole amount. "...or components" (the fix text's other half of this clause) is NOT
//     implemented -- splitting into existing AssetComponent rows on one asset, rather than into
//     several top-level assets, is a materially different data model (components belong to an
//     asset that already exists) and is left as a disclosed scope cut.
//   - CWIP ageing report (projectAgeDays/projectAgeingBucket): Projects.tsx now shows an Age
//     column and a bucketed summary (0-30 / 31-60 / 61-90 / 90+ days since startDate) for every
//     project still open (Draft/In Progress) -- a report in the sense the rest of this app uses
//     that word (a read-only, computed view), not a new exportable document.
//   GRN and invoice linking (the other named sub-item of "link entries to documents") remains
//   NOT implemented, for the same reason recorded when the PO-linking slice shipped: a GRN/
//   invoice is the actual receipt, which can differ from the PO value, and many GRNs split
//   across lines/categories with no existing concept of "this GRN belongs to this project" --
//   still a separate, larger piece of work.

import { DepreciationInput, Project, PurchaseOrder } from '../types';
import { validateDepreciationInput } from './depreciationInput';
import { today } from './format';

/** True when `poId` is already linked to an expenditure entry on this project -- prevents the
 *  same Purchase Order's value being counted into a project's totalSpent twice over. */
export const isPoAlreadyLinked = (project: Project, poId: string): boolean =>
    project.entries.some(e => e.poId === poId);

/** A Purchase Order is only sensible to draw a CWIP entry from once it actually represents a
 *  real commitment or spend -- a Draft or still-Pending-Approval PO could still be edited or
 *  rejected outright, and a Rejected/Cancelled one never happened. */
const LINKABLE_PO_STATUSES = ['Approved', 'Partially Received', 'Received', 'Completed', 'Closed'];
export const isPoLinkable = (po: PurchaseOrder): boolean => LINKABLE_PO_STATUSES.includes(po.status);

/** Builds the auto-filled entry fields for a Purchase-Order-sourced expenditure entry. The
 *  description and amount are returned as sensible defaults for the form to show, editable
 *  before the user actually saves the entry -- this function doesn't decide what gets saved. */
export const buildEntryFromPo = (
    po: PurchaseOrder,
    vendorName?: string,
): { description: string; amount: number; date: string; source: 'PurchaseOrder'; poId: string; poNo: string } => ({
    description: `Purchase Order ${po.poNo}${vendorName ? ` — ${vendorName}` : ''}`,
    amount: po.grandTotal,
    date: po.orderDate,
    source: 'PurchaseOrder',
    poId: po.id,
    poNo: po.poNo,
});

/** True when recording a new expenditure entry of `entryAmount` would take the project's spend
 *  past its own `budget` field. A project with no budget set (0) has nothing to exceed. */
export const wouldExceedBudget = (project: Project, entryAmount: number): boolean =>
    project.budget > 0 && project.totalSpent + entryAmount > project.budget;

/** Complete & Capitalise now takes a user-entered date instead of forcing `today()` -- this is
 *  what keeps that input honest: on/after the project's own start date (nothing can be
 *  capitalised before the project that produced it began), and not in the future (the asset
 *  doesn't exist yet to be capitalised on a date that hasn't happened). */
export const validateCapitalizationDate = (date: string, project: Project): string | null => {
    if (!date) return 'Capitalisation date is required.';
    if (date < project.startDate) return `Capitalisation date cannot be before the project's start date (${project.startDate}).`;
    if (date > today()) return 'Capitalisation date cannot be in the future.';
    return null;
};

/** One of the (possibly several) assets a CWIP project capitalises into -- see the file header's
 *  "split into multiple assets" note. `amount` is this asset's share of the project's totalSpent. */
export interface AssetAllocation {
    categoryId: string;
    variantId?: string;
    locationId: string;
    departmentId: string;
    amount: number;
    /** Depreciation chosen on the capitalise form; omitted = the category's default. */
    depreciation?: DepreciationInput;
}

// Projects' totals are whole-rupee figures throughout this app (no paise anywhere in a
// ProjectEntry) -- this only absorbs ordinary floating-point summation noise, not a real
// rounding difference the user should be asked to account for.
const ALLOCATION_ROUNDING_TOLERANCE = 0.01;

/** completeProject's own guard: every allocation needs a positive amount, and -- since there's
 *  no third place for the difference to go -- the allocations must add up to exactly the
 *  project's total spend, not merely less than or equal to it. */
export const validateAssetAllocations = (allocations: AssetAllocation[], totalSpent: number): string | null => {
    if (allocations.length === 0) return 'Add at least one asset to capitalise this project into.';
    if (allocations.some(a => !a.categoryId || !a.locationId || !a.departmentId)) {
        return 'Every asset needs a category, location and department.';
    }
    if (allocations.some(a => a.amount <= 0)) return 'Each asset must be allocated a positive amount.';
    for (let i = 0; i < allocations.length; i++) {
        const depErr = allocations[i].depreciation && validateDepreciationInput(allocations[i].depreciation!);
        if (depErr) return allocations.length > 1 ? `Asset ${i + 1}: ${depErr}` : depErr;
    }
    const sum = allocations.reduce((s, a) => s + a.amount, 0);
    if (Math.abs(sum - totalSpent) > ALLOCATION_ROUNDING_TOLERANCE) {
        return `The allocated amounts (${sum}) must add up to exactly the project's total capitalised value (${totalSpent}).`;
    }
    return null;
};

export type ProjectAgeingBucket = '0-30' | '31-60' | '61-90' | '90+';

/** Whole days between a project's startDate and `asOf` (defaults to today) -- the CWIP ageing
 *  report's underlying number. Never negative (a project started "in the future" by data error
 *  reads as brand new, not a negative age). */
export const projectAgeDays = (project: Project, asOf: string = today()): number => {
    const start = new Date(project.startDate).getTime();
    const end = new Date(asOf).getTime();
    return Math.max(0, Math.round((end - start) / (1000 * 60 * 60 * 24)));
};

export const projectAgeingBucket = (days: number): ProjectAgeingBucket => {
    if (days <= 30) return '0-30';
    if (days <= 60) return '31-60';
    if (days <= 90) return '61-90';
    return '90+';
};
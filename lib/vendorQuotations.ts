// AUDIT fix C9 ("vendor quotations", the ninth of C9's remaining capabilities).
//
// Context: converting an approved Requisition into a Purchase Order
// (store/AssetStore.tsx's convertRequisitionToPo) never required that any
// quotation be obtained or recorded at all -- a requester's chosen vendor and
// price went straight onto the PO with nothing on record to show competing
// prices were even considered, let alone that the cheapest one was picked (or
// why not). This file is the pure logic behind the fix: validating a
// quotation as it's recorded, finding the cheapest one on file for a
// requisition, and the gate convertRequisitionToPo itself runs before it will
// create a PO at all. See types.ts's VendorQuotation for the record shape and
// its own header for the full set of disclosed scope cuts (no RFQ portal, no
// minimum quote count beyond one, no attachment upload).
//
// Strictness, by design, differs from lib/budgets.ts's budget check: a budget
// breach is advisory (it never blocks submission) because the audit finding
// there was about visibility into spend against an allocation. Here the
// finding is specifically that quotes are never required or tied to the PO at
// all -- so the fix is a genuine hard gate: no quotation on file at all, or a
// quotation from someone other than the chosen vendor, refuses conversion
// outright (checkConversionVendor below), and choosing a vendor who wasn't
// the cheapest one quoted requires a typed justification rather than just a
// warning banner.

import { UserRole, VendorQuotation } from '../types';
import { formatCurrency } from './format';

/** Same OPS-role reasoning as canManageBudgets/canManageConsumables -- recording a quotation (and
 *  so, indirectly, gating a PO's creation on it) is a procurement decision, not something every
 *  Employee role should reach. Matches who can already act on a Requisition's approval chain and
 *  convert it (Management/Admin/Superadmin), so this doesn't introduce a narrower gate than the
 *  conversion step it feeds into. */
export const canRecordVendorQuotations = (role: UserRole): boolean =>
    [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(role);

export const validateQuotationDraft = (draft: {
    vendorId?: string;
    quotedAmount?: number;
    quotedOn?: string;
    validUntil?: string;
}): { ok: true } | { ok: false; error: string } => {
    if (!draft.vendorId) return { ok: false, error: 'Select a vendor.' };
    if (draft.quotedAmount == null || !(draft.quotedAmount > 0)) return { ok: false, error: 'Quoted amount must be a positive number.' };
    if (!draft.quotedOn) return { ok: false, error: 'Quoted date is required.' };
    if (draft.validUntil && draft.validUntil < draft.quotedOn) {
        return { ok: false, error: 'Valid-until date cannot be before the quoted date.' };
    }
    return { ok: true };
};

export const quotationsForRequisition = (requisitionId: string, quotations: VendorQuotation[]): VendorQuotation[] =>
    quotations.filter(q => q.requisitionId === requisitionId);

/** The lowest-amount quotation among the given set, or undefined if empty. Ties keep whichever
 *  was recorded first (stable Array.reduce order) -- there's no further tiebreaker to apply. */
export const cheapestQuotation = (quotations: VendorQuotation[]): VendorQuotation | undefined =>
    quotations.reduce<VendorQuotation | undefined>((lowest, q) => (!lowest || q.quotedAmount < lowest.quotedAmount ? q : lowest), undefined);

/** The lowest-amount quotation a specific vendor has put in for this requisition -- used to
 *  decide which VendorQuotation a PO's vendorQuotationId should point at when that vendor has
 *  quoted more than once (e.g. a revised price). */
export const cheapestQuotationFromVendor = (vendorId: string, quotations: VendorQuotation[]): VendorQuotation | undefined =>
    cheapestQuotation(quotations.filter(q => q.vendorId === vendorId));

export interface VendorSelectionCheck {
    ok: boolean;
    error?: string;
    /** True when a cheaper quotation exists from a different vendor than the one chosen -- the
     *  caller must then supply a non-empty justification for the gate to pass. */
    needsJustification: boolean;
    cheapest?: VendorQuotation;
}

/** The hard gate convertRequisitionToPo runs before it will create a PO from this requisition at
 *  all. Refuses when no quotation exists for the requisition yet, or when the chosen vendor is
 *  not among those who quoted; otherwise reports whether a justification is required because the
 *  chosen vendor isn't the cheapest one on file, and whether the caller-supplied justification
 *  (if any) satisfies that. */
export const checkConversionVendor = (
    requisitionId: string,
    vendorId: string,
    quotations: VendorQuotation[],
    justification?: string,
): VendorSelectionCheck => {
    const forThisRequisition = quotationsForRequisition(requisitionId, quotations);
    if (forThisRequisition.length === 0) {
        return { ok: false, error: 'At least one vendor quotation must be recorded for this requisition before it can be converted to a purchase order.', needsJustification: false };
    }
    const vendorQuoted = forThisRequisition.some(q => q.vendorId === vendorId);
    if (!vendorQuoted) {
        return { ok: false, error: 'The selected vendor has not submitted a quotation for this requisition. Choose a vendor who has quoted, or record their quotation first.', needsJustification: false };
    }
    const cheapest = cheapestQuotation(forThisRequisition);
    const needsJustification = !!cheapest && cheapest.vendorId !== vendorId;
    if (needsJustification && !justification?.trim()) {
        return { ok: false, error: 'This vendor is not the lowest quotation on file. Enter a justification for choosing them anyway.', needsJustification: true, cheapest };
    }
    return { ok: true, needsJustification, cheapest };
};

/** One plain-language line per quotation, for the requisition drawer's quotation list. */
export const describeQuotation = (quotation: VendorQuotation, vendors: { id: string; name: string }[]): string => {
    const vendorName = vendors.find(v => v.id === quotation.vendorId)?.name || 'Unknown vendor';
    return `${vendorName} quoted ${formatCurrency(quotation.quotedAmount)} on ${quotation.quotedOn}${quotation.validUntil ? ` (valid until ${quotation.validUntil})` : ''}.`;
};
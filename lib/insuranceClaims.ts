import { DocStatus, InsuranceClaim, UserRole } from '../types';
import { formatCurrency } from './format';

/**
 * AUDIT fix C9 (Code Review and Change Report, Phase 3): "Missing lifecycle capabilities
 * (Medium). ... insurance details and claims ... Fix: build in the priority order given in
 * section 5." This is the first of C9's ten remaining capabilities, in the report's own order
 * (Attachments & Photos, the one capability already shipped before this engagement reached this
 * window, came first).
 *
 * "Insurance details" (Asset.insurancePolicyNo/insuranceExpiry) and an expiry-alert digest for
 * them (AUDIT fix C8) already existed before this fix. What was missing, and what this module
 * is the business-logic half of, is "claims": recording an actual incident against an insured
 * asset and tracking it through to a settlement (or rejection/withdrawal).
 *
 * Scope note (disclosed, matching this engagement's convention for a fix narrower than its
 * broadest possible reading):
 *   - Filing and managing a claim is restricted to Admin/Management/Superadmin (not opened to
 *     every Employee), the same OPS-role gate every other document-creating workflow in this app
 *     uses (Disposals, Transfers, GRNs, ...) even though a frontline employee is often who
 *     actually discovers the damage/loss -- they'd report it (e.g. via a Service Ticket, or
 *     directly to their admin) and an Admin/Management/Superadmin files the formal claim, rather
 *     than this module adding a whole new "employee-initiated, admin-approved" flow on top.
 *   - Claims do NOT go through this app's DOA approval chain (lib/doa.ts/resolveApprovalChain),
 *     unlike Requisitions/POs/Disposals/etc. A claim's own "Approved" here means the INSURER
 *     approved the claim (an external fact this app is only recording, not deciding) -- there is
 *     no internal multi-step sign-off to model, so a claim's status is just set directly by
 *     whoever is managing it, validated only against CLAIM_STATUS_TRANSITIONS below.
 *   - No automatic link to a Disposal is created when an asset is written off as Lost/Stolen.
 *     An admin files the claim and separately raises the disposal (as they always could); wiring
 *     the two together (so a claim shows which disposal resulted, or vice versa) is a natural
 *     next increment but isn't required for "insurance details and claims" to exist as a
 *     capability, and risked scope-creeping this fix into C9's disposal-adjacent items.
 */

export const canManageInsuranceClaims = (role: UserRole): boolean =>
    [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(role);

/** A claim's own small status lifecycle -- see types.ts's InsuranceClaim.status comment for why
 *  this reuses the shared DocStatus enum instead of a claim-only one. Keys with no entry (or an
 *  empty array) are terminal: nothing can be filed FROM Approved/Rejected/Settled/Withdrawn via
 *  this map (Approved's only path onward, to Settled, is listed explicitly). */
export const CLAIM_STATUS_TRANSITIONS: Partial<Record<DocStatus, DocStatus[]>> = {
    [DocStatus.Filed]: [DocStatus.UnderReview, DocStatus.Withdrawn],
    [DocStatus.UnderReview]: [DocStatus.Approved, DocStatus.Rejected, DocStatus.Withdrawn],
    [DocStatus.Approved]: [DocStatus.Settled],
};

/** Every status a claim could still be moved into right now, or an empty array if it's at a
 *  terminal status (Rejected, Settled, Withdrawn). Powers the status dropdown in
 *  pages/InsuranceClaims.tsx so an admin is never offered a transition this module would refuse. */
export const availableClaimTransitions = (from: DocStatus): DocStatus[] => CLAIM_STATUS_TRANSITIONS[from] || [];

export const canTransitionClaimStatus = (from: DocStatus, to: DocStatus): boolean =>
    availableClaimTransitions(from).includes(to);

/** Settlement details (settledAmount/settledOn) are required exactly when moving a claim TO
 *  Settled, and meaningless for any other status -- this both enforces that a settlement amount
 *  is actually recorded, and stops stale settlement data from an earlier, different decision
 *  silently lingering on the record. Similarly, a rejection reason is required when rejecting. */
export const validateClaimStatusChange = (
    to: DocStatus,
    details: { settledAmount?: number; settledOn?: string; rejectionReason?: string },
): { ok: true } | { ok: false; error: string } => {
    if (to === DocStatus.Settled) {
        if (details.settledAmount === undefined || details.settledAmount === null || details.settledAmount <= 0) {
            return { ok: false, error: 'A settled amount greater than zero is required to mark a claim Settled.' };
        }
        if (!details.settledOn) return { ok: false, error: 'A settlement date is required to mark a claim Settled.' };
    }
    if (to === DocStatus.Rejected && !details.rejectionReason?.trim()) {
        return { ok: false, error: 'A reason is required to reject a claim.' };
    }
    return { ok: true };
};

export const describeClaimFiled = (claim: Pick<InsuranceClaim, 'incidentType' | 'claimedAmount' | 'assetId'>): string =>
    `${claim.incidentType} claim filed for ${formatCurrency(claim.claimedAmount)}.`;

export const describeClaimStatusChange = (
    to: DocStatus,
    details: { settledAmount?: number; rejectionReason?: string } = {},
): string => {
    if (to === DocStatus.Settled) return `Claim settled for ${formatCurrency(details.settledAmount || 0)}.`;
    if (to === DocStatus.Rejected) return `Claim rejected${details.rejectionReason ? `: ${details.rejectionReason}` : '.'}`;
    if (to === DocStatus.Withdrawn) return 'Claim withdrawn.';
    if (to === DocStatus.UnderReview) return 'Claim moved to Under Review.';
    if (to === DocStatus.Approved) return 'Claim approved by insurer.';
    return `Claim status changed to ${to}.`;
};
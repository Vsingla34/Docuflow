import { Asset } from '../types';

/**
 * AUDIT fix C9 (Code Review and Change Report, Phase 3): "Missing lifecycle capabilities ...
 * leased-in and loaned-out assets ... Fix: build in the priority order given in section 5."
 * Fourth of C9's remaining capabilities (after Attachments & Photos, insurance details and
 * claims, and impairment and revaluation).
 *
 * This is really two small, separate gaps, each of which turned out to already have most of its
 * machinery in this app:
 *
 *   - LEASED-IN assets: the Asset Register assumed every asset is company-owned and therefore
 *     depreciable. A leased-in asset (rented from a lessor, used here, never owned) still needs
 *     to live in the register for custody/location/physical-audit purposes, but has no
 *     "purchase cost" to depreciate in the accounting sense. Asset.ownershipType ('Owned' |
 *     'Leased', undefined/'Owned' on every pre-existing asset) plus lessorName/leaseStartDate/
 *     leaseEndDate/monthlyLeaseRent (types.ts) capture this. A Leased asset is created with
 *     DepreciationMethod.None (already a first-class, pre-existing option in this app's own
 *     depreciation engine -- see lib/depreciation.ts's computeDepreciation and the Financial
 *     Fields section every asset edit form already exposes) rather than teaching
 *     computeDepreciation a second code path.
 *
 *   - LOANED-OUT assets: Gate Passes already capture almost exactly this shape -- who it went to
 *     (issuedToType/Name/Contact), when it's expected back (expectedReturnDate), and an existing
 *     overdue-gate-pass notification digest (lib/notifications.ts, from AUDIT fix C8's era) that
 *     is already purpose-agnostic. The only real gap was visibility: a loan was indistinguishable
 *     from a repair/WFH/inter-branch gate pass once issued, since every non-repair/non-disposal
 *     purpose set the same generic AssetStatus.IssuedOut. A new GatePassPurpose.Loan now drives
 *     its own AssetStatus.OnLoan (store/AssetStore.tsx's issueGatePass), so a loaned asset shows
 *     up distinctly in the register, its filters, and physical audits.
 *
 * Scope note (disclosed, matching this engagement's convention for a fix narrower than its
 * broadest possible reading):
 *   - No lease accounting (Ind AS 116 right-of-use asset capitalisation, lease liability,
 *     interest/amortisation split) is attempted -- monthlyLeaseRent is captured for reference
 *     only, with no automatic rent-expense journal entry anywhere (consistent with AUDIT fix
 *     B11's own disclosed boundary, where even owned-asset disposal/capitalisation entries, not
 *     just leases, are left out of the GL journal export).
 *   - No separate "Asset Loan" document type was introduced for loaned-out assets -- doing so
 *     would duplicate fields Gate Pass already has, and would need its own DOA wiring from
 *     scratch for no real gain over reusing the existing, already-approved Gate Pass flow.
 *   - No lease-expiry alert digest (mirroring AUDIT fix C8's warranty/insurance/AMC alerts) is
 *     added here -- extending that digest to a fourth expiry type is a natural next increment,
 *     not required for the capability itself to exist.
 */

/** True for a leased-in asset; false (including for every pre-existing asset with no
 *  ownershipType set at all) for an owned one. */
export const isLeasedAsset = (asset: Pick<Asset, 'ownershipType'>): boolean => asset.ownershipType === 'Leased';

/** A lease end date before its own start date is always a data-entry mistake, not a real lease
 *  -- caught here rather than only visually in whichever order the two date fields render. */
export const validateLeaseDates = (
    leaseStartDate?: string,
    leaseEndDate?: string,
): { ok: true } | { ok: false; error: string } => {
    if (leaseStartDate && leaseEndDate && leaseEndDate < leaseStartDate) {
        return { ok: false, error: 'Lease end date cannot be before the lease start date.' };
    }
    return { ok: true };
};
// AUDIT fix C5 (Code Review and Change Report, Phase 2): "Audit does not act on findings."
//
// Finding: "Scope is a snapshot at creation, so assets added later are missed, and already
// sold or scrapped assets are included. Not Found and Condition Issue results do nothing at
// sign-off. Location and custodian mismatches overwrite the register without approval. No
// photo evidence, no recount or second verifier, no scan-driven flow." Fix: "exclude disposed
// assets, mark Not Found as Lost pending investigation with DOA-approved write-off, update
// condition, require approval for register corrections, add evidence and bulk scan."
//
// This is an Effort L finding, so -- consistent with every other large finding in this
// engagement -- the fix below covers the core bug (findings that silently did nothing, or
// silently changed the register with no sign-off) and explicitly disclaims the rest:
//   - Scope still freezes at creation; an asset added to its location/department/category
//     AFTER the audit plan is created is still missed. Dynamically growing an in-progress
//     audit's scope was not asked for in the report's own fix text (only "exclude disposed
//     assets" was), and is a separate, smaller follow-up if wanted.
//   - "Evidence" here means a required text note per non-Found finding (see
//     VerificationLine.evidenceNote in types.ts), not photo/image capture -- there is no file
//     upload or object storage anywhere else in this app to build on, and adding one is a
//     project of its own, not a corner of this fix.
//   - Recount / second verifier and a scan-driven (QR/barcode) flow are NOT implemented --
//     both are substantial standalone features, not bugs in how today's findings are acted on.

import { Asset, AssetStatus, LIVE_ASSET_STATUSES, UserRole, VerificationLine, VerificationResult } from '../types';

/** An asset already sold, scrapped, written off, lost or retired has nothing left to verify --
 *  excluding it from a NEW audit's scope is the "exclude disposed assets" half of the fix.
 *  Reuses the same LIVE_ASSET_STATUSES Dashboard.tsx already uses for "still on the register". */
export const isAuditableStatus = (status: AssetStatus): boolean => LIVE_ASSET_STATUSES.includes(status);

/** Results that correct the REGISTER (location, custodian, condition) rather than report the
 *  asset missing. These used to overwrite the register immediately at sign-off with no
 *  approval -- they now queue as VerificationLine.correctionStatus = 'Pending' instead, applied
 *  only through a separate, explicit decision (see decideAuditCorrection in
 *  store/AssetStore.tsx). */
export const CORRECTION_RESULTS: VerificationResult[] = [
    VerificationResult.LocationMismatch,
    VerificationResult.CustodianMismatch,
    VerificationResult.ConditionIssue,
];

export const resultNeedsCorrectionApproval = (result: VerificationResult): boolean =>
    CORRECTION_RESULTS.includes(result);

/** A Not Found result used to do nothing at sign-off. It now auto-raises a write-off Disposal
 *  (DisposalMode.Lost) that still has to clear the normal DOA chain before the asset is
 *  actually marked Lost -- see completeReplacement's analogous auto-created disposal from
 *  AUDIT fix C4, except THIS one is not pre-approved, since there's no earlier approval step
 *  (like a Replacement's own chain) that already covered the decision. */
export const resultNeedsWriteOff = (result: VerificationResult): boolean => result === VerificationResult.NotFound;

/** The register patch a correction applies once approved -- only the field(s) that result
 *  actually carries a value for, mirroring exactly what the old (unapproved) signOffAudit code
 *  used to apply immediately: a location only overwrites when actualLocationId was actually
 *  set, a custodian only overwrites when actualCustodianId was actually set (so clearing a
 *  custodian by picking "— None —" in the picker is, as before, a no-op -- not touched by this
 *  fix), and condition only overwrites when a new condition was actually recorded. */
export const buildCorrectionPatch = (line: VerificationLine): Partial<Pick<Asset, 'locationId' | 'custodianId' | 'condition'>> => {
    const patch: Partial<Pick<Asset, 'locationId' | 'custodianId' | 'condition'>> = {};
    if (line.result === VerificationResult.LocationMismatch && line.actualLocationId) patch.locationId = line.actualLocationId;
    if (line.result === VerificationResult.CustodianMismatch && line.actualCustodianId) patch.custodianId = line.actualCustodianId;
    if (line.result === VerificationResult.ConditionIssue && line.condition) patch.condition = line.condition;
    return patch;
};

/** One-line description of what a correction changes, for the history entry and the approval
 *  queue UI -- kept here so the wording is the same in both places. */
export const describeCorrection = (line: VerificationLine, locationName?: string, employeeName?: string): string => {
    switch (line.result) {
        case VerificationResult.LocationMismatch: return `Location corrected to ${locationName || line.actualLocationId || 'unknown'}`;
        case VerificationResult.CustodianMismatch: return `Custodian corrected to ${employeeName || line.actualCustodianId || 'unknown'}`;
        case VerificationResult.ConditionIssue: return `Condition corrected to ${line.condition || 'unknown'}`;
        default: return 'No register correction';
    }
};

// Reused for gating decideAuditCorrection -- the same three roles B10's financial-field lock
// (lib/assetFieldLock.ts) trusts with an unreviewed register change, kept as its own list here
// (rather than imported from there) since the two checks are about different fields and should
// stay free to diverge.
const AUDIT_CORRECTION_APPROVER_ROLES: UserRole[] = [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT];

export const canDecideAuditCorrection = (role: UserRole): boolean => AUDIT_CORRECTION_APPROVER_ROLES.includes(role);
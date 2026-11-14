import { DocStatus, UserRole } from '../types';
import { formatCurrency } from './format';

/**
 * AUDIT fix C9 (Code Review and Change Report, Phase 3): "Missing lifecycle capabilities ...
 * impairment and revaluation ... Fix: build in the priority order given in section 5." Third of
 * C9's remaining capabilities (after Attachments & Photos and insurance details and claims).
 *
 * "Impairment" and "revaluation" are the two directions of the same underlying action -- an
 * asset's carrying amount is formally reassessed to a value other than what straight-line/WDV
 * depreciation alone would produce -- so both are modelled as one AssetRevaluation record with a
 * `type` flag rather than two separate document types.
 *
 * Scope note (disclosed, matching this engagement's convention for a fix narrower than its
 * broadest possible reading -- full reasoning in store/AssetStore.tsx's createAssetRevaluation/
 * applyAssetRevaluation):
 *   - This is treated as a value-changing financial transaction, like Disposal, so it DOES go
 *     through this app's normal DOA approval chain (lib/doa.ts/resolveApprovalChain) against a
 *     new ApprovalDocType.AssetRevaluation -- unlike Insurance Claims, whose "Approved" records
 *     an external insurer decision rather than an internal sign-off. Needs
 *     supabase/35_asset_revaluation_doctype.sql (adds this doc type to act_on_document()).
 *   - Applying the adjustment does NOT re-derive the ongoing depreciation schedule: it adds a
 *     cumulative `Asset.carryingValueAdjustment` on top of whatever lib/depreciation.ts's
 *     computeDepreciation() would otherwise compute, displayed as a separate "Adjusted Book
 *     Value" figure. Disposal's gain/loss, the GL journal export (AUDIT fix B11) and every
 *     Reports figure keep reading computeDepreciation()'s own result, unadjusted -- reworking
 *     every existing NBV consumer to read the adjusted figure instead is a materially larger,
 *     higher-risk change than this single finding calls for, and isn't attempted here.
 *   - No GL entry (Dr Impairment Loss / Cr Asset, or Dr Asset / Cr Revaluation Reserve) is
 *     posted anywhere -- consistent with B11's own disclosed boundary, where only the
 *     depreciation journal is exported and disposal/capitalisation entries are not either.
 */

export type RevaluationType = 'Impairment' | 'Revaluation';

/** Same OPS-role gate every other value-moving document in this app uses (Disposal, Transfer,
 *  GRN, ...) -- used for both filing a new revaluation/impairment and applying an approved one. */
export const canManageAssetRevaluation = (role: UserRole): boolean =>
    [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(role);

/**
 * An impairment is always a write-down (the whole point of the classification); a revaluation
 * may move the carrying amount in either direction, but moving it to exactly the same figure is
 * a no-op that shouldn't be filed at all.
 */
export const validateRevaluationDraft = (
    type: RevaluationType,
    bookValueBefore: number,
    revisedValue: number,
): { ok: true } | { ok: false; error: string } => {
    if (revisedValue < 0) return { ok: false, error: 'Revised value cannot be negative.' };
    if (type === 'Impairment' && revisedValue >= bookValueBefore) {
        return { ok: false, error: 'An impairment must reduce the carrying value below its current book value -- file this as a Revaluation instead if the value is going up.' };
    }
    if (revisedValue === bookValueBefore) {
        return { ok: false, error: 'Revised value is the same as the current book value -- there is nothing to record.' };
    }
    return { ok: true };
};

export const describeRevaluationRequested = (draft: { type: RevaluationType; bookValueBefore: number; revisedValue: number }): string =>
    `${draft.type} filed: book value ${formatCurrency(draft.bookValueBefore)} -> ${formatCurrency(draft.revisedValue)}.`;

export const describeRevaluationApplied = (revaluation: { type: RevaluationType; adjustmentAmount: number; revisedValue: number }): string =>
    `${revaluation.type} applied: carrying value adjusted by ${formatCurrency(revaluation.adjustmentAmount)} to ${formatCurrency(revaluation.revisedValue)}.`;

/** Net book value as this app's depreciation engine computes it, plus every completed
 *  impairment/revaluation adjustment on top -- see this file's own header for what that figure
 *  deliberately does and doesn't feed into. */
export const adjustedBookValue = (computedNetBookValue: number, carryingValueAdjustment: number | undefined): number =>
    Math.max(0, computedNetBookValue + (carryingValueAdjustment || 0));

export const REVALUATION_STATUS_READY_TO_APPLY = DocStatus.Approved;
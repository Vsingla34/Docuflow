import { Asset, UserRole } from '../types';

/**
 * AUDIT fix B10 (Code Review and Change Report, Phase 1): "Financial fields are freely editable
 * after capitalisation ... updateAssetFields accepts any patch (cost, capitalisation date,
 * method, life) with no approval and the history entry says only that the asset was updated.
 * Fix: lock financial fields once capitalised, require a reason and approval for changes, store
 * before and after values." Pure, testable rules that store/AssetStore.tsx's updateAssetFields
 * runs before it ever touches an asset -- same reasoning as lib/capitalization.ts (B3/D3) and
 * lib/grnControls.ts (B9).
 */

/** The fields that make up an asset's capitalised financial position. Every asset in this
 *  register is capitalised from the moment it's created (`capitalizedOn` is never blank), so
 *  these are locked unconditionally, not just "after" some later capitalisation step -- changing
 *  any of them needs a reason and an approving role, never a plain field edit. */
export const FINANCIAL_FIELD_KEYS = [
    'purchaseCost',
    'capitalizedOn',
    'usefulLifeYears',
    'salvageValuePct',
    'depreciationMethod',
    'costBreakdown',
] as const;

export type FinancialFieldKey = (typeof FINANCIAL_FIELD_KEYS)[number];

export const FINANCIAL_FIELD_LABELS: Record<FinancialFieldKey, string> = {
    purchaseCost: 'Purchase Cost',
    capitalizedOn: 'Capitalised On',
    usefulLifeYears: 'Useful Life (years)',
    salvageValuePct: 'Salvage Value %',
    depreciationMethod: 'Depreciation Method',
    costBreakdown: 'Cost Breakdown',
};

/** Roles allowed to approve a change to a locked financial field -- the same bar AUDIT fix B5
 *  set for "Run & Lock Period" (pages/Reports.tsx's `canRun`), since both change the numbers
 *  behind the register rather than everyday asset housekeeping. */
export const FINANCIAL_FIELD_APPROVER_ROLES: UserRole[] = [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT];

export const canApproveFinancialFieldEdit = (role: UserRole): boolean =>
    FINANCIAL_FIELD_APPROVER_ROLES.includes(role);

/** Which of this patch's own keys touch a locked financial field, in FINANCIAL_FIELD_KEYS's
 *  stable order (not insertion order, so the message/summary reads the same regardless of how
 *  the caller built the patch object). A key present with value `undefined` still counts --
 *  that's still a deliberate attempt to change the field. */
export const financialFieldsInPatch = (patch: Partial<Asset>): FinancialFieldKey[] =>
    FINANCIAL_FIELD_KEYS.filter(key => Object.prototype.hasOwnProperty.call(patch, key));

const formatFieldValue = (key: FinancialFieldKey, value: unknown): string => {
    if (value === undefined || value === null || value === ('' as unknown)) return '—';
    if (key === 'costBreakdown') return JSON.stringify(value);
    return String(value);
};

/**
 * "require a reason and approval for changes" -- returns the blocking error when a patch
 * touches a locked field without a non-blank reason, or without the actor holding an approving
 * role; returns null when the edit may proceed (including always, for a patch that touches no
 * financial field at all).
 */
export const guardFinancialFieldEdit = (
    fields: FinancialFieldKey[],
    role: UserRole,
    reason: string | undefined,
): string | null => {
    if (fields.length === 0) return null;
    const names = fields.map(f => FINANCIAL_FIELD_LABELS[f]).join(', ');
    if (!reason || !reason.trim()) {
        return `Changing ${names} is locked once an asset is capitalised -- enter a reason for the change.`;
    }
    if (!canApproveFinancialFieldEdit(role)) {
        return `Changing ${names} requires Admin, Management or Superadmin approval.`;
    }
    return null;
};

/** "store before and after values" -- renders every touched financial field's old vs. new value
 *  for the asset's permanent history entry, so the record (not just "asset updated") shows
 *  exactly what changed. */
export const buildFinancialFieldChangeSummary = (
    asset: Asset,
    patch: Partial<Asset>,
    fields: FinancialFieldKey[],
): string =>
    fields
        .map(key => `${FINANCIAL_FIELD_LABELS[key]}: ${formatFieldValue(key, asset[key])} → ${formatFieldValue(key, patch[key])}`)
        .join('; ');
import { Asset, AssetCondition, Criticality } from '../types';
import { isArchived } from './assetArchive';

/**
 * Fields a bulk edit may change. Deliberately the same ordinary (non-financial) fields the
 * single-asset edit form already allows. Custodian, department, status and money fields are NOT
 * here: moving custody goes through Transfers (with approval) and financial fields need a
 * reason and an approver -- a bulk edit must not become a way around either.
 */
export interface BulkEditChanges {
    condition?: AssetCondition;
    criticality?: Criticality;
    locationId?: string;
    subLocation?: string;
    warrantyExpiry?: string;
    insurancePolicyNo?: string;
    insuranceExpiry?: string;
}

export const BULK_EDIT_LABELS: Record<keyof BulkEditChanges, string> = {
    condition: 'Condition',
    criticality: 'Criticality',
    locationId: 'Location',
    subLocation: 'Sub-location',
    warrantyExpiry: 'Warranty expiry',
    insurancePolicyNo: 'Insurance policy no.',
    insuranceExpiry: 'Insurance expiry',
};

const DATE_FIELDS: (keyof BulkEditChanges)[] = ['warrantyExpiry', 'insuranceExpiry'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns what is wrong with the requested changes, or null when they are fine to apply. */
export const validateBulkChanges = (changes: BulkEditChanges, validLocationIds: string[]): string | null => {
    const keys = (Object.keys(changes) as (keyof BulkEditChanges)[]).filter(k => changes[k] !== undefined);
    if (keys.length === 0) return 'Choose at least one thing to change.';
    for (const k of DATE_FIELDS) {
        const v = changes[k];
        if (v !== undefined && v !== '' && (!ISO_DATE.test(v) || Number.isNaN(Date.parse(v)))) return `${BULK_EDIT_LABELS[k]} is not a valid date.`;
    }
    if (changes.locationId !== undefined && !validLocationIds.includes(changes.locationId)) return 'Choose a valid location.';
    if (changes.condition !== undefined && !Object.values(AssetCondition).includes(changes.condition)) return 'Choose a valid condition.';
    if (changes.criticality !== undefined && !Object.values(Criticality).includes(changes.criticality)) return 'Choose a valid criticality.';
    return null;
};

export interface BulkEditPlan {
    /** Per asset, only the fields that would actually change. */
    apply: { asset: Asset; patch: Partial<Asset> }[];
    skipped: { asset: Asset; reason: string }[];
    /** Assets that already had every requested value. */
    unchanged: Asset[];
}

/**
 * Works out what a bulk edit would do, without doing it. Archived assets are skipped, and so are
 * assets tied up in an open transfer/gate pass/disposal/etc. when the location is being changed
 * (that document is what decides where the asset goes next).
 */
export const planBulkEdit = (
    assets: Asset[],
    changes: BulkEditChanges,
    openDocLabel: (assetId: string) => string | null,
): BulkEditPlan => {
    const plan: BulkEditPlan = { apply: [], skipped: [], unchanged: [] };
    for (const asset of assets) {
        if (isArchived(asset)) { plan.skipped.push({ asset, reason: 'Archived' }); continue; }
        const patch: Partial<Asset> = {};
        (Object.keys(changes) as (keyof BulkEditChanges)[]).forEach(k => {
            const next = changes[k];
            if (next === undefined) return;
            const current = (asset as any)[k] ?? '';
            if (current !== next) (patch as any)[k] = next === '' ? undefined : next;
        });
        if (Object.keys(patch).length === 0) { plan.unchanged.push(asset); continue; }
        if ('locationId' in patch) {
            const doc = openDocLabel(asset.id);
            if (doc) { plan.skipped.push({ asset, reason: `In ${doc}` }); continue; }
        }
        plan.apply.push({ asset, patch });
    }
    return plan;
};

/** One-line history note: "Bulk edit: Condition → Good; Location → Pune". */
export const describeBulkChanges = (changes: BulkEditChanges, labelFor: (key: keyof BulkEditChanges, value: string) => string): string =>
    'Bulk edit: ' + (Object.keys(changes) as (keyof BulkEditChanges)[])
        .filter(k => changes[k] !== undefined)
        .map(k => `${BULK_EDIT_LABELS[k]} → ${changes[k] === '' ? '(cleared)' : labelFor(k, changes[k] as string)}`)
        .join('; ');
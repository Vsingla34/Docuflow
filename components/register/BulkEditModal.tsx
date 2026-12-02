import React, { useMemo, useState } from 'react';
import { Asset, AssetCondition, Criticality } from '../../types';
import { BULK_EDIT_LABELS, BulkEditChanges, BulkEditPlan, planBulkEdit, validateBulkChanges } from '../../lib/bulkEditAssets';
import { Modal } from '../ui/Overlay';
import { Field, Input, Select, PrimaryButton, SecondaryButton } from '../ui/FormControls';

type Draft = { condition: string; criticality: string; locationId: string; subLocation: string | null; warrantyExpiry: string | null; insurancePolicyNo: string | null; insuranceExpiry: string | null };
const KEEP = '';

/**
 * Edit the same ordinary fields on many assets at once. Every field starts on "keep as is"; only
 * what the person actually sets is changed. The summary shows exactly how many assets will change,
 * and which are skipped and why, before anything is saved.
 */
const BulkEditModal: React.FC<{
    assets: Asset[];
    locations: { id: string; name: string }[];
    openDocLabel: (assetId: string) => string | null;
    onClose: () => void;
    onApply: (plan: BulkEditPlan, changes: BulkEditChanges) => void;
}> = ({ assets, locations, openDocLabel, onClose, onApply }) => {
    const [d, setD] = useState<Draft>({ condition: KEEP, criticality: KEEP, locationId: KEEP, subLocation: null, warrantyExpiry: null, insurancePolicyNo: null, insuranceExpiry: null });

    // Text-like fields: null = leave alone, '' = clear it, anything else = set it.
    const changes = useMemo<BulkEditChanges>(() => {
        const c: BulkEditChanges = {};
        if (d.condition) c.condition = d.condition as AssetCondition;
        if (d.criticality) c.criticality = d.criticality as Criticality;
        if (d.locationId) c.locationId = d.locationId;
        if (d.subLocation !== null) c.subLocation = d.subLocation;
        if (d.warrantyExpiry !== null) c.warrantyExpiry = d.warrantyExpiry;
        if (d.insurancePolicyNo !== null) c.insurancePolicyNo = d.insurancePolicyNo;
        if (d.insuranceExpiry !== null) c.insuranceExpiry = d.insuranceExpiry;
        return c;
    }, [d]);

    const error = Object.keys(changes).length ? validateBulkChanges(changes, locations.map(l => l.id)) : null;
    const plan = useMemo(() => (Object.keys(changes).length && !error ? planBulkEdit(assets, changes, openDocLabel) : null), [assets, changes, error, openDocLabel]);

    const optionalText = (key: 'subLocation' | 'insurancePolicyNo', label: string) => (
        <Field label={label} hint={d[key] === null ? 'Not changing.' : d[key] === '' ? 'Will be cleared.' : undefined}>
            <div className="flex gap-2">
                <Input value={d[key] ?? ''} placeholder="Keep as is" onChange={e => setD({ ...d, [key]: e.target.value === '' ? null : e.target.value })} />
                <SecondaryButton type="button" onClick={() => setD({ ...d, [key]: d[key] === '' ? null : '' })}>{d[key] === '' ? 'Undo' : 'Clear'}</SecondaryButton>
            </div>
        </Field>
    );
    const optionalDate = (key: 'warrantyExpiry' | 'insuranceExpiry', label: string) => (
        <Field label={label} hint={d[key] === null ? 'Not changing.' : d[key] === '' ? 'Will be cleared.' : undefined}>
            <div className="flex gap-2">
                <Input type="date" value={d[key] ?? ''} onChange={e => setD({ ...d, [key]: e.target.value === '' ? null : e.target.value })} />
                <SecondaryButton type="button" onClick={() => setD({ ...d, [key]: d[key] === '' ? null : '' })}>{d[key] === '' ? 'Undo' : 'Clear'}</SecondaryButton>
            </div>
        </Field>
    );

    return (
        <Modal isOpen onClose={onClose} title={`Edit ${assets.length} asset${assets.length === 1 ? '' : 's'}`} wide>
            <p className="text-sm text-text-light">Only the fields you set are changed. To change who holds an asset use a Transfer, and money fields are edited on each asset (they need a reason).</p>
            <div className="grid grid-cols-2 gap-4 mt-4">
                <Field label="Condition">
                    <Select value={d.condition} onChange={e => setD({ ...d, condition: e.target.value })}>
                        <option value={KEEP}>Keep as is</option>
                        {Object.values(AssetCondition).map(c => <option key={c} value={c}>{c}</option>)}
                    </Select>
                </Field>
                <Field label="Criticality">
                    <Select value={d.criticality} onChange={e => setD({ ...d, criticality: e.target.value })}>
                        <option value={KEEP}>Keep as is</option>
                        {Object.values(Criticality).map(c => <option key={c} value={c}>{c}</option>)}
                    </Select>
                </Field>
                <Field label="Location">
                    <Select value={d.locationId} onChange={e => setD({ ...d, locationId: e.target.value })}>
                        <option value={KEEP}>Keep as is</option>
                        {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </Select>
                </Field>
                {optionalText('subLocation', 'Sub-location')}
                {optionalDate('warrantyExpiry', 'Warranty expiry')}
                {optionalText('insurancePolicyNo', 'Insurance policy no.')}
                {optionalDate('insuranceExpiry', 'Insurance expiry')}
            </div>

            <div className="mt-5 rounded-lg border border-border bg-slate-50 p-3 text-sm">
                {error ? <p className="text-red-600">{error}</p>
                    : !plan ? <p className="text-text-light">Set at least one field above to see what will change.</p>
                        : (
                            <>
                                <p><span className="font-semibold">{plan.apply.length}</span> asset{plan.apply.length === 1 ? '' : 's'} will be changed
                                    ({(Object.keys(changes) as (keyof BulkEditChanges)[]).map(k => BULK_EDIT_LABELS[k]).join(', ')}).</p>
                                {plan.unchanged.length > 0 && <p className="text-text-light mt-1">{plan.unchanged.length} already have these values.</p>}
                                {plan.skipped.length > 0 && (
                                    <div className="mt-1 text-amber-700">
                                        <p>{plan.skipped.length} will be skipped:</p>
                                        <ul className="list-disc pl-5 max-h-24 overflow-y-auto">
                                            {plan.skipped.map(s => <li key={s.asset.id}>{s.asset.assetTag} — {s.reason}</li>)}
                                        </ul>
                                    </div>
                                )}
                            </>
                        )}
            </div>

            <div className="flex justify-end gap-3 pt-5">
                <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
                <PrimaryButton disabled={!plan || plan.apply.length === 0} onClick={() => plan && onApply(plan, changes)}>
                    Apply to {plan?.apply.length ?? 0}
                </PrimaryButton>
            </div>
        </Modal>
    );
};

export default BulkEditModal;
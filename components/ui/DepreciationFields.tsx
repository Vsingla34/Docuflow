// Depreciation section shown on every asset-creation form.
import React from 'react';
import { AssetCategory, DepreciationInput, DepreciationMethod, DepreciationRateRule } from '../../types';
import { Field, Input, Select } from './FormControls';
import {
    defaultDepreciationFor, effectiveAnnualRatePct, sameDepreciation, validateDepreciationInput,
} from '../../lib/depreciationInput';

interface Props {
    value: DepreciationInput;
    onChange: (next: DepreciationInput) => void;
    category?: AssetCategory;
    rules?: DepreciationRateRule[];
    compact?: boolean;
}

const DepreciationFields: React.FC<Props> = ({ value, onChange, category, rules, compact }) => {
    const defaults = defaultDepreciationFor(category, rules);
    const error = validateDepreciationInput(value);
    const none = value.method === DepreciationMethod.None;
    const rate = effectiveAnnualRatePct(value);
    const differs = !sameDepreciation(value, defaults);
    // lib/depreciation.ts lets a Depreciation Rate Master row take precedence over the asset's own
    // values, so a custom value here would be ignored while that row is effective.
    const masterWins = defaults.fromMaster && differs;

    return (
        <div className={compact ? '' : 'border-t border-border mt-4 pt-4'}>
            <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-semibold text-text-main">Depreciation</h4>
                {category && differs && (
                    <button type="button" className="text-xs text-primary hover:underline"
                        onClick={() => onChange({ method: defaults.method, usefulLifeYears: defaults.usefulLifeYears, salvageValuePct: defaults.salvageValuePct })}>
                        Reset to {defaults.fromMaster ? 'Rate Master' : 'category'} default
                    </button>
                )}
            </div>
            <div className="grid grid-cols-2 gap-3">
                <Field label="Method">
                    <Select value={value.method} onChange={e => onChange({ ...value, method: e.target.value as DepreciationMethod })}>
                        {Object.values(DepreciationMethod).map(m => <option key={m} value={m}>{m}</option>)}
                    </Select>
                </Field>
                <Field label="Useful Life (years)">
                    <Input type="number" min={0} step="any" disabled={none} value={value.usefulLifeYears}
                        onChange={e => onChange({ ...value, usefulLifeYears: Number(e.target.value) })} />
                </Field>
                <Field label="Salvage Value (%)">
                    <Input type="number" min={0} max={100} step="any" disabled={none} value={value.salvageValuePct}
                        onChange={e => onChange({ ...value, salvageValuePct: Number(e.target.value) })} />
                </Field>
                <Field label="Annual Rate" hint={none ? 'Not depreciated' : value.method === DepreciationMethod.WDV ? 'Written-down-value rate implied by life and salvage' : 'Straight-line rate implied by life and salvage'}>
                    <Input value={none ? '0.00 %' : `${rate.toFixed(2)} %`} disabled readOnly />
                </Field>
            </div>
            {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
            {masterWins && !error && (
                <p className="text-xs text-amber-700 mt-2">
                    A Depreciation Rate Master row is in force for this category and currently takes precedence over values entered here. Change the master (Settings) if this asset needs a different rate.
                </p>
            )}
        </div>
    );
};

export default DepreciationFields;
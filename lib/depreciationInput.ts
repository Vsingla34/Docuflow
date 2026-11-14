// Depreciation settings captured on the asset-creation forms (manual, bulk upload, GRN, CWIP).
// The category (or its Depreciation Rate Master row) supplies the starting values; whoever creates
// the asset can change them for that one asset.

import { AssetCategory, DepreciationInput, DepreciationMethod, DepreciationRateRule } from '../types';
import { findDepreciationOverride } from './depreciation';
import { today } from './format';

export interface DepreciationDefaults extends DepreciationInput {
    /** True when a Depreciation Rate Master row for this category supplied the values. */
    fromMaster: boolean;
}

/** Starting values for a category: its Rate Master row if one is effective, else the category itself. */
export const defaultDepreciationFor = (
    category: Pick<AssetCategory, 'id' | 'depreciationMethod' | 'usefulLifeYears' | 'salvageValuePct'> | undefined,
    rules: DepreciationRateRule[] | undefined,
    asOf: string = today(),
): DepreciationDefaults => {
    const override = category ? findDepreciationOverride(category.id, rules, undefined, asOf) : undefined;
    return {
        method: override?.method ?? category?.depreciationMethod ?? DepreciationMethod.SLM,
        usefulLifeYears: override?.usefulLifeYears ?? category?.usefulLifeYears ?? 5,
        salvageValuePct: override?.salvageValuePct ?? category?.salvageValuePct ?? 5,
        fromMaster: !!override,
    };
};

export const validateDepreciationInput = (d: DepreciationInput): string | null => {
    if (!Object.values(DepreciationMethod).includes(d.method)) return 'Choose a depreciation method.';
    if (d.method === DepreciationMethod.None) return null;
    if (!Number.isFinite(d.usefulLifeYears) || d.usefulLifeYears <= 0) return 'Useful life must be more than 0 years.';
    if (d.usefulLifeYears > 100) return 'Useful life cannot exceed 100 years.';
    if (!Number.isFinite(d.salvageValuePct) || d.salvageValuePct < 0 || d.salvageValuePct > 100) return 'Salvage value must be between 0% and 100%.';
    return null;
};

/** Annual rate implied by the inputs, mirroring lib/depreciation.ts (WDV with no salvage assumes 5%). */
export const effectiveAnnualRatePct = (d: DepreciationInput): number => {
    if (d.method === DepreciationMethod.None) return 0;
    const life = Math.max(1, d.usefulLifeYears || 1);
    const salvage = d.salvageValuePct || 0;
    if (d.method === DepreciationMethod.WDV) {
        const residual = salvage > 0 ? salvage / 100 : 0.05;
        return (1 - Math.pow(residual, 1 / life)) * 100;
    }
    return (100 - salvage) / life;
};

/** The explicit input when it is valid, otherwise the category/master defaults. */
export const resolveDepreciation = (
    input: DepreciationInput | undefined,
    category: Parameters<typeof defaultDepreciationFor>[0],
    rules?: DepreciationRateRule[],
): DepreciationInput => {
    if (input && !validateDepreciationInput(input)) return { method: input.method, usefulLifeYears: input.usefulLifeYears, salvageValuePct: input.salvageValuePct };
    const d = defaultDepreciationFor(category, rules);
    return { method: d.method, usefulLifeYears: d.usefulLifeYears, salvageValuePct: d.salvageValuePct };
};

export const sameDepreciation = (a: DepreciationInput, b: DepreciationInput): boolean =>
    a.method === b.method && a.usefulLifeYears === b.usefulLifeYears && a.salvageValuePct === b.salvageValuePct;

/** Accepts "SLM", "WDV", "None", "Not Depreciated" or the full label, in any case. */
export const parseDepreciationMethod = (raw: string | undefined): DepreciationMethod | null => {
    const v = (raw || '').trim().toLowerCase();
    if (!v) return null;
    if (v === 'slm' || v.startsWith('straight')) return DepreciationMethod.SLM;
    if (v === 'wdv' || v.startsWith('written')) return DepreciationMethod.WDV;
    if (v === 'none' || v === 'nil' || v.startsWith('not dep')) return DepreciationMethod.None;
    return null;
};

/**
 * Bulk-upload cells -> depreciation input. Blank cells fall back to the defaults; a filled cell
 * that cannot be read is an error (never silently replaced).
 */
export const parseDepreciationCells = (
    cells: { method?: string; life?: string; salvage?: string },
    defaults: DepreciationInput,
): { value: DepreciationInput; error?: string } => {
    const out = { ...defaults };
    if ((cells.method || '').trim()) {
        const m = parseDepreciationMethod(cells.method);
        if (!m) return { value: out, error: `Depreciation method '${cells.method}' is not recognised (use SLM, WDV or None).` };
        out.method = m;
    }
    if ((cells.life || '').trim()) {
        const n = Number(cells.life);
        if (!Number.isFinite(n)) return { value: out, error: `Useful life '${cells.life}' is not a number.` };
        out.usefulLifeYears = n;
    }
    if ((cells.salvage || '').trim()) {
        const n = Number(cells.salvage);
        if (!Number.isFinite(n)) return { value: out, error: `Salvage % '${cells.salvage}' is not a number.` };
        out.salvageValuePct = n;
    }
    const err = validateDepreciationInput(out);
    return err ? { value: out, error: err } : { value: out };
};
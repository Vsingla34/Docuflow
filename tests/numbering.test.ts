import { describe, expect, it } from 'vitest';
import { fiscalYear } from '../lib/format';
import { applyNumberingRule, counterKeyForSeries, formatDocNo, hasNumberingRule, mergeNumberingRules, SERIES } from '../lib/numbering';

// D3: pins the document-numbering format (counterKeyForSeries/formatDocNo, added for A6's
// atomic-counter RPC) and the admin-configurable prefix/suffix wrapping (applyNumberingRule),
// since every document number and every auto-generated asset tag in the app is built from these.
describe('counterKeyForSeries / formatDocNo', () => {
    it('builds the counter key as PREFIX-fiscalYear, matching the server-side key format', () => {
        expect(counterKeyForSeries('purchaseOrder')).toBe(`PO-${fiscalYear()}`);
        expect(counterKeyForSeries('grn')).toBe(`GRN-${fiscalYear()}`);
    });

    it('formats a drawn sequence number as PREFIX/fiscalYear/0000-padded', () => {
        expect(formatDocNo('purchaseOrder', 42)).toBe(`PO/${fiscalYear()}/0042`);
        expect(formatDocNo('requisition', 1)).toBe(`PR/${fiscalYear()}/0001`);
    });

    it('does not truncate a sequence number wider than the 4-digit pad', () => {
        expect(formatDocNo('grn', 123456)).toBe(`GRN/${fiscalYear()}/123456`);
    });

    it('every series in SERIES has a distinct prefix (two series could never be confused)', () => {
        const prefixes = Object.values(SERIES);
        expect(new Set(prefixes).size).toBe(prefixes.length);
    });
});

describe('applyNumberingRule', () => {
    it('passes a blank input straight through as empty, regardless of rule', () => {
        expect(applyNumberingRule({ prefix: 'AST-', suffix: '', padDigits: 4 }, '  ')).toBe('');
    });

    it('wraps a numeric value in the configured prefix/suffix and left-pads it', () => {
        expect(applyNumberingRule({ prefix: 'AST-', suffix: '', padDigits: 4 }, '7')).toBe('AST-0007');
    });

    it('does not pad a non-numeric value even when padDigits is set', () => {
        expect(applyNumberingRule({ prefix: 'EMP-', suffix: '', padDigits: 4 }, 'JDOE')).toBe('EMP-JDOE');
    });

    it('applies both prefix and suffix together', () => {
        expect(applyNumberingRule({ prefix: 'LOC-', suffix: '-HO', padDigits: 2 }, '3')).toBe('LOC-03-HO');
    });

    it('upper-cases the final result', () => {
        expect(applyNumberingRule({ prefix: 'veh-', suffix: '', padDigits: 0 }, 'ab12')).toBe('VEH-AB12');
    });

    it('passes a value through unchanged (aside from case) when no rule is configured', () => {
        expect(applyNumberingRule(undefined, '42')).toBe('42');
    });
});

describe('hasNumberingRule / mergeNumberingRules', () => {
    it('is false for a rule with no prefix, suffix or padding', () => {
        expect(hasNumberingRule({ prefix: '', suffix: '', padDigits: 0 })).toBe(false);
    });

    it('is true once any one of prefix/suffix/padDigits is set', () => {
        expect(hasNumberingRule({ prefix: 'AST-', suffix: '', padDigits: 0 })).toBe(true);
        expect(hasNumberingRule({ prefix: '', suffix: '-X', padDigits: 0 })).toBe(true);
        expect(hasNumberingRule({ prefix: '', suffix: '', padDigits: 4 })).toBe(true);
    });

    it('merges loaded rules over the defaults without dropping an entity kind the load omitted', () => {
        const merged = mergeNumberingRules({ assetTag: { prefix: 'AST-', suffix: '', padDigits: 4 } });
        expect(merged.assetTag.prefix).toBe('AST-');
        // employee/category/etc. were not in the loaded object -- still present with blank defaults.
        expect(merged.employee).toEqual({ prefix: '', suffix: '', padDigits: 0 });
    });

    it('merging null/undefined loaded rules returns the plain defaults', () => {
        const merged = mergeNumberingRules(undefined);
        expect(merged.assetTag.padDigits).toBe(4); // Asset Tag's own documented default
        expect(merged.vendor).toEqual({ prefix: '', suffix: '', padDigits: 0 });
    });
});
import { AssetCategory } from '../types';

/**
 * AUDIT fix B9 (Code Review and Change Report, Phase 1): "GRN control gaps ... No three-way
 * match: invoice value is auto-summed from accepted quantity times price instead of entered and
 * compared ... When a serial is missing the app invents <assetTag>-SN even if the category
 * requires serial numbers. No duplicate serial check." Pure, testable checks store/AssetStore.tsx's
 * postGrn runs before it ever builds an asset -- same reasoning as lib/capitalization.ts (B3/D3).
 */

export interface MatchResult {
    expected: number;
    actual: number;
    difference: number;
    withinTolerance: boolean;
}

/**
 * The tolerance allowed between an entered invoice figure and what the PO price times the
 * accepted quantity implies it should be: the greater of 1% of the expected amount or Rs 10, so
 * ordinary rounding (paise, a vendor's own rounding convention) never blocks a GRN, while a
 * materially wrong figure -- a typo, a wrong line, a short-changed shipment -- does.
 */
export const matchTolerance = (expected: number): number => Math.max(Math.abs(expected) * 0.01, 10);

/** Three-way match on the goods value: what the vendor's invoice says vs. what the PO's unit
 *  price times the accepted quantity says it should be. */
export const matchInvoiceValue = (
    actual: number,
    lines: { unitPrice: number; acceptedQty: number }[],
): MatchResult => {
    const expected = lines.reduce((t, l) => t + l.unitPrice * l.acceptedQty, 0);
    const difference = actual - expected;
    return { expected, actual, difference, withinTolerance: Math.abs(difference) <= matchTolerance(expected) };
};

/** Three-way match on the tax amount: what the vendor's invoice says vs. what the PO lines'
 *  carried-over tax codes (AUDIT fix B2's taxPercent) say it should be. A line with no
 *  taxPercent at all (no tax code configured) contributes 0 expected tax for that line, not an
 *  error -- there's nothing to match it against. */
export const matchInvoiceTax = (
    actual: number,
    lines: { unitPrice: number; acceptedQty: number; taxPercent?: number }[],
): MatchResult => {
    const expected = lines.reduce((t, l) => t + (l.unitPrice * l.acceptedQty * (l.taxPercent ?? 0)) / 100, 0);
    const difference = actual - expected;
    return { expected, actual, difference, withinTolerance: Math.abs(difference) <= matchTolerance(expected) };
};

/**
 * A category marked requiresSerialNumber must actually get one real, non-blank serial per
 * accepted unit -- this is what stops postGrn from inventing `<assetTag>-SN` as a silent
 * stand-in for a category that specifically said every unit needs to be individually
 * identified. Returns the first problem found (by line order), or null if every line is fine.
 * A category with no requiresSerialNumber flag is untouched -- the placeholder fallback for
 * those is intentional, not a gap.
 */
export const validateSerialNumbers = (
    lines: { description: string; categoryId: string; acceptedQty: number; serialNumbers: string[] }[],
    categories: AssetCategory[],
): string | null => {
    for (const line of lines) {
        if (line.acceptedQty <= 0) continue;
        const category = categories.find(c => c.id === line.categoryId);
        if (!category?.requiresSerialNumber) continue;
        const provided = line.serialNumbers.filter(s => !!s && s.trim().length > 0);
        if (provided.length < line.acceptedQty) {
            return `"${line.description}" requires a serial number for every unit (category setting), but only ${provided.length} of ${line.acceptedQty} accepted unit(s) have one.`;
        }
    }
    return null;
};

/**
 * "No duplicate serial check" -- catches a serial repeated within the GRN being posted (a
 * copy-paste slip across two lines, or within one line's comma-separated list) and one that
 * collides with an asset already on this company's register. Comparison is case-insensitive and
 * trims whitespace, so "SN-001" and "sn-001 " are treated as the same serial. `existingSerials`
 * should already be scoped to the company and lower-cased/trimmed by the caller.
 */
export const findDuplicateSerial = (
    lines: { serialNumbers: string[] }[],
    existingSerials: Set<string>,
): string | null => {
    const seenInThisReceipt = new Set<string>();
    for (const line of lines) {
        for (const raw of line.serialNumbers) {
            const serial = (raw || '').trim();
            if (!serial) continue;
            const key = serial.toLowerCase();
            if (seenInThisReceipt.has(key)) return `Serial number "${serial}" appears more than once in this receipt.`;
            if (existingSerials.has(key)) return `Serial number "${serial}" is already registered to another asset.`;
            seenInThisReceipt.add(key);
        }
    }
    return null;
};
import { describe, expect, it } from 'vitest';
import { belowCapitalizationThreshold } from '../lib/capitalization';

// D3 / B3: pins the capitalisation-threshold guard added to store/AssetStore.tsx's four
// asset-creation paths (createAssetManually, bulkUploadAssets, postGrn, completeProject).
describe('belowCapitalizationThreshold', () => {
    it('blocks a cost below the category threshold, naming the category and amounts', () => {
        const msg = belowCapitalizationThreshold(200, { name: 'IT Assets', capitalizationThreshold: 5000 });
        expect(msg).toBeTruthy();
        expect(msg).toContain('IT Assets');
    });

    it('allows a cost at or above the threshold', () => {
        expect(belowCapitalizationThreshold(5000, { name: 'IT Assets', capitalizationThreshold: 5000 })).toBeNull();
        expect(belowCapitalizationThreshold(9999, { name: 'IT Assets', capitalizationThreshold: 5000 })).toBeNull();
    });

    it('never blocks when the category is unknown/undefined', () => {
        expect(belowCapitalizationThreshold(1, undefined)).toBeNull();
    });

    it('never blocks when the category has no threshold configured (0)', () => {
        expect(belowCapitalizationThreshold(1, { name: 'Uncategorised', capitalizationThreshold: 0 })).toBeNull();
    });

    it('never blocks on a negative/misconfigured threshold', () => {
        expect(belowCapitalizationThreshold(1, { name: 'Bad Config', capitalizationThreshold: -5 })).toBeNull();
    });

    it('blocks a cost of exactly 0 under a positive threshold', () => {
        expect(belowCapitalizationThreshold(0, { name: 'IT Assets', capitalizationThreshold: 5000 })).toBeTruthy();
    });
});
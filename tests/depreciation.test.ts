import { describe, expect, it } from 'vitest';
import { bookValue, computeDepreciation, findDepreciationOverride, totalBookValue } from '../lib/depreciation';
import { Asset, AssetCondition, AssetStatus, Criticality, DepreciationMethod, DepreciationRateRule, DepreciationRateType } from '../types';



const baseAsset = (overrides: Partial<Asset> = {}): Asset => ({
    id: 'asset-1',
    assetTag: 'AST-0001',
    name: 'Test Laptop',
    categoryId: 'cat-it',
    serialNumber: 'SN123',
    status: AssetStatus.InUse,
    condition: AssetCondition.Good,
    criticality: Criticality.Low,
    departmentId: 'dept-1',
    locationId: 'loc-1',
    purchaseDate: '2024-01-01',
    capitalizedOn: '2024-01-01',
    purchaseCost: 100000,
    usefulLifeYears: 4,
    salvageValuePct: 5,
    depreciationMethod: DepreciationMethod.SLM,
    history: [],
    ...overrides,
});

describe('computeDepreciation — SLM', () => {
    it('charges nothing and reports full cost as NBV on the capitalisation date itself', () => {
        const summary = computeDepreciation(baseAsset(), '2024-01-01');
        expect(summary.accumulated).toBe(0);
        expect(summary.netBookValue).toBe(summary.cost);
    });

    it('spreads the depreciable amount (cost - salvage) evenly per year', () => {
        const asset = baseAsset({ purchaseCost: 100000, salvageValuePct: 5, usefulLifeYears: 4 });
        const summary = computeDepreciation(asset, '2024-01-01');
        const expectedAnnual = (100000 - 5000) / 4;
        expect(summary.annualCharge).toBeCloseTo(expectedAnnual, 5);
        expect(summary.schedule).toHaveLength(4);
        expect(summary.schedule[0].charge).toBeCloseTo(expectedAnnual, 5);
    });

    it('accumulates proportionally to months elapsed, exactly half the annual charge at 6 months', () => {
        const asset = baseAsset({ purchaseCost: 120000, salvageValuePct: 0, usefulLifeYears: 4 });
        const summary = computeDepreciation(asset, '2024-07-01');
        expect(summary.monthsInService).toBe(6);
        const expectedAnnual = 120000 / 4;
        expect(summary.accumulated).toBeCloseTo(expectedAnnual / 2, 2);
    });

    it('never depreciates below the salvage value, even far beyond the useful life', () => {
        const asset = baseAsset({ purchaseCost: 100000, salvageValuePct: 10, usefulLifeYears: 2 });
        const summary = computeDepreciation(asset, '2030-01-01'); // years past useful life
        expect(summary.netBookValue).toBeCloseTo(10000, 2);
        expect(summary.accumulated).toBeCloseTo(90000, 2);
    });
});

describe('computeDepreciation — WDV', () => {
    it('each year\'s charge is a fixed percentage of the prior closing value (declining charge)', () => {
        const asset = baseAsset({ purchaseCost: 100000, salvageValuePct: 10, usefulLifeYears: 5, depreciationMethod: DepreciationMethod.WDV });
        const summary = computeDepreciation(asset, '2024-01-01');
        expect(summary.schedule[0].charge).toBeGreaterThan(summary.schedule[1].charge);
        expect(summary.schedule[1].charge).toBeGreaterThan(summary.schedule[2].charge);
    });

    it('closing value after the full useful life lands at (approximately) the salvage value', () => {
        const asset = baseAsset({ purchaseCost: 100000, salvageValuePct: 10, usefulLifeYears: 5, depreciationMethod: DepreciationMethod.WDV });
        const summary = computeDepreciation(asset, '2024-01-01');
        const finalClosing = summary.schedule[summary.schedule.length - 1].closingValue;
        expect(finalClosing).toBeCloseTo(10000, 0);
    });
});

describe('computeDepreciation — None', () => {
    it('never depreciates: NBV always equals cost, regardless of time elapsed', () => {
        const asset = baseAsset({ purchaseCost: 50000, depreciationMethod: DepreciationMethod.None });
        const summary = computeDepreciation(asset, '2030-01-01');
        expect(summary.accumulated).toBe(0);
        expect(summary.netBookValue).toBe(50000);
        expect(summary.schedule).toEqual([]);
    });
});

describe('findDepreciationOverride / rate-master precedence', () => {
    const overrides: DepreciationRateRule[] = [
        { id: 'o1', categoryId: 'cat-it', rateType: DepreciationRateType.CompaniesAct, method: DepreciationMethod.WDV, usefulLifeYears: 3, salvageValuePct: 0, updatedAt: '2024-01-01' },
    ];

    it('finds the override matching both category and rate type', () => {
        const found = findDepreciationOverride('cat-it', overrides, DepreciationRateType.CompaniesAct);
        expect(found?.id).toBe('o1');
    });

    it('is undefined for a category/rate-type combination with no override row', () => {
        expect(findDepreciationOverride('cat-it', overrides, DepreciationRateType.IncomeTax)).toBeUndefined();
        expect(findDepreciationOverride('cat-facilities', overrides)).toBeUndefined();
    });

    it('a central override wins over the asset\'s own stored method/life/salvage', () => {
        const asset = baseAsset({ categoryId: 'cat-it', depreciationMethod: DepreciationMethod.SLM, usefulLifeYears: 10, salvageValuePct: 20 });
        const summary = computeDepreciation(asset, '2024-01-01', overrides);
        // WDV with a 3-year life and 0% salvage should produce a much larger first-year charge than
        // the asset's own SLM/10-year/20% settings would have.
        expect(summary.schedule).toHaveLength(3);
        expect(summary.salvageValue).toBe(0);
    });
});

describe('bookValue / totalBookValue', () => {
    it('bookValue is the same figure computeDepreciation reports as netBookValue', () => {
        const asset = baseAsset();
        expect(bookValue(asset, '2024-07-01')).toBe(computeDepreciation(asset, '2024-07-01').netBookValue);
    });

    it('totalBookValue sums bookValue across every asset given', () => {
        const a = baseAsset({ id: 'a', purchaseCost: 100000, salvageValuePct: 0, usefulLifeYears: 4 });
        const b = baseAsset({ id: 'b', purchaseCost: 50000, salvageValuePct: 0, usefulLifeYears: 4 });
        const total = totalBookValue([a, b], '2024-01-01');
        expect(total).toBe(bookValue(a, '2024-01-01') + bookValue(b, '2024-01-01'));
    });

    it('totalBookValue of an empty list is 0', () => {
        expect(totalBookValue([], '2024-01-01')).toBe(0);
    });
});
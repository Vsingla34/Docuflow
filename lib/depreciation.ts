import { Asset, DepreciationMethod, DepreciationRateRule, DepreciationRateType } from '../types';
import { today } from './format';

export interface DepreciationRow {
  year: number;
  label: string;
  openingValue: number;
  charge: number;
  closingValue: number;
}

export interface DepreciationSummary {
  cost: number;
  salvageValue: number;
  monthsInService: number;
  accumulated: number;
  netBookValue: number;
  annualCharge: number;
  percentDepreciated: number;
  schedule: DepreciationRow[];
  /** AUDIT fix B5: the method actually used (after any Depreciation Rate Master override), so a
   *  caller building a depreciation run's ledger rows (lib/depreciationRun.ts) doesn't have to
   *  re-derive it by separately calling findDepreciationOverride itself. */
  method: DepreciationMethod;
}

const monthsElapsed = (from: string, to: string): number => {
  const start = new Date(from);
  const end = new Date(to);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  return Math.max(0, months + (end.getDate() >= start.getDate() ? 0 : -1));
};


export const findDepreciationOverride = (
  categoryId: string | undefined,
  overrides: DepreciationRateRule[] | undefined,
  rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
  asOf: string = today(),
): DepreciationRateRule | undefined => {
  if (!categoryId || !overrides) return undefined;
  const candidates = overrides.filter(
    o => o.categoryId === categoryId
      && (o.rateType || DepreciationRateType.CompaniesAct) === rateType
      && (!o.effectiveFrom || o.effectiveFrom <= asOf),
  );
  if (candidates.length === 0) return undefined;
  return candidates.reduce((latest, row) => ((row.effectiveFrom || '') > (latest.effectiveFrom || '') ? row : latest));
};



export const computeDepreciation = (
  asset: Asset,
  asOf: string = today(),
  overrides?: DepreciationRateRule[],
  rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
): DepreciationSummary => {
  // AUDIT fix B5: stop at disposal. Depreciation never continues to accrue past the date an
  // asset was actually disposed of -- asOf for every calculation below is clamped to whichever
  // is earlier, the requested date or the disposal date.
  const effectiveAsOf = asset.disposal?.date && asset.disposal.date < asOf ? asset.disposal.date : asOf;

  const override = findDepreciationOverride(asset.categoryId, overrides, rateType, asOf);
  const depreciationMethod = override?.method ?? asset.depreciationMethod;
  const usefulLifeYears = override?.usefulLifeYears ?? asset.usefulLifeYears;
  const salvageValuePct = override?.salvageValuePct ?? asset.salvageValuePct;

  const cost = asset.purchaseCost || 0;
  const salvageValue = (cost * (salvageValuePct || 0)) / 100;
  const life = Math.max(1, usefulLifeYears || 1);
  const start = asset.capitalizedOn || asset.purchaseDate;
  const months = Math.min(monthsElapsed(start, effectiveAsOf), life * 12);
  const schedule: DepreciationRow[] = [];

  if (depreciationMethod === DepreciationMethod.None) {
    return {
      cost,
      salvageValue,
      monthsInService: monthsElapsed(start, effectiveAsOf),
      accumulated: 0,
      netBookValue: cost,
      annualCharge: 0,
      percentDepreciated: 0,
      schedule,
      method: depreciationMethod,
    };
  }

  const startYear = new Date(start).getFullYear();
  let accumulated = 0;
  let annualCharge = 0;

  if (depreciationMethod === DepreciationMethod.WDV) {

    const rate = override?.wdvRatePercent != null
      ? override.wdvRatePercent / 100
      : (salvageValue > 0 && cost > 0 ? 1 - Math.pow(salvageValue / cost, 1 / life) : 1 - Math.pow(0.05, 1 / life));
    let opening = cost;
    for (let year = 0; year < life; year += 1) {
      const charge = opening * rate;
      schedule.push({
        year: startYear + year,
        label: `Year ${year + 1}`,
        openingValue: opening,
        charge,
        closingValue: opening - charge,
      });
      opening -= charge;
    }
    const fullYears = Math.floor(months / 12);
    const partMonths = months % 12;
    accumulated = schedule.slice(0, fullYears).reduce((total, row) => total + row.charge, 0);
    if (partMonths > 0 && schedule[fullYears]) {
      accumulated += (schedule[fullYears].charge * partMonths) / 12;
    }
    annualCharge = schedule[Math.min(fullYears, schedule.length - 1)]?.charge || 0;
  } else {
    annualCharge = (cost - salvageValue) / life;
    let opening = cost;
    for (let year = 0; year < life; year += 1) {
      schedule.push({
        year: startYear + year,
        label: `Year ${year + 1}`,
        openingValue: opening,
        charge: annualCharge,
        closingValue: opening - annualCharge,
      });
      opening -= annualCharge;
    }
    accumulated = (annualCharge / 12) * months;
  }

  accumulated = Math.min(accumulated, Math.max(0, cost - salvageValue));
  const netBookValue = Math.max(salvageValue, cost - accumulated);

  return {
    cost,
    salvageValue,
    monthsInService: monthsElapsed(start, effectiveAsOf),
    accumulated,
    netBookValue,
    annualCharge,
    percentDepreciated: cost > 0 ? Math.round((accumulated / cost) * 100) : 0,
    schedule,
    method: depreciationMethod,
  };
};

export const bookValue = (
  asset: Asset, asOf?: string, overrides?: DepreciationRateRule[], rateType?: DepreciationRateType,
): number => computeDepreciation(asset, asOf, overrides, rateType).netBookValue;

export const totalBookValue = (
  assets: Asset[], asOf?: string, overrides?: DepreciationRateRule[], rateType?: DepreciationRateType,
): number => assets.reduce((total, asset) => total + bookValue(asset, asOf, overrides, rateType), 0);
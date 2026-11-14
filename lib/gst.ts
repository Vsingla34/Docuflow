import { TaxCode } from '../types';

/**
 * AUDIT fix B2 (Code Review and Change Report, Phase 1): convertRequisitionToPo used to hard-code
 * every PO at a flat 18% GST with no HSN/SAC, no CGST/SGST/IGST split and no input-tax-credit
 * handling. This module holds the pure GST logic that replaces it: picking a rate from the tax
 * code master, deciding place-of-supply (intra-state vs inter-state), and splitting the result
 * into CGST/SGST or IGST. store/AssetStore.tsx's convertRequisitionToPo and createPurchaseOrder
 * call this; the UI (pages/PurchaseOrders.tsx, pages/Settings.tsx's Tax Code Master tab) is the
 * other half of B2.
 */

export interface TaxSplit {
    cgst: number;
    sgst: number;
    igst: number;
}

/** GST state codes (first two digits of a GSTIN) -> canonical state / UT name. */
const GST_STATE_CODES: Record<string, string> = {
    '01': 'jammu and kashmir', '02': 'himachal pradesh', '03': 'punjab', '04': 'chandigarh', '05': 'uttarakhand',
    '06': 'haryana', '07': 'delhi', '08': 'rajasthan', '09': 'uttar pradesh', '10': 'bihar', '11': 'sikkim',
    '12': 'arunachal pradesh', '13': 'nagaland', '14': 'manipur', '15': 'mizoram', '16': 'tripura', '17': 'meghalaya',
    '18': 'assam', '19': 'west bengal', '20': 'jharkhand', '21': 'odisha', '22': 'chhattisgarh', '23': 'madhya pradesh',
    '24': 'gujarat', '26': 'dadra and nagar haveli and daman and diu', '27': 'maharashtra', '29': 'karnataka',
    '30': 'goa', '31': 'lakshadweep', '32': 'kerala', '33': 'tamil nadu', '34': 'puducherry',
    '35': 'andaman and nicobar islands', '36': 'telangana', '37': 'andhra pradesh', '38': 'ladakh',
};

/** Common abbreviations / alternate spellings -> canonical name (keys already normalised). */
const STATE_ALIASES: Record<string, string> = {
    jk: 'jammu and kashmir', hp: 'himachal pradesh', pb: 'punjab', ch: 'chandigarh', uk: 'uttarakhand', ut: 'uttarakhand',
    uttaranchal: 'uttarakhand', hr: 'haryana', dl: 'delhi', 'new delhi': 'delhi', 'nct of delhi': 'delhi', rj: 'rajasthan',
    up: 'uttar pradesh', br: 'bihar', sk: 'sikkim', ar: 'arunachal pradesh', nl: 'nagaland', mn: 'manipur', mz: 'mizoram',
    tr: 'tripura', ml: 'meghalaya', as: 'assam', wb: 'west bengal', jh: 'jharkhand', od: 'odisha', or: 'odisha',
    orissa: 'odisha', cg: 'chhattisgarh', ct: 'chhattisgarh', chattisgarh: 'chhattisgarh', mp: 'madhya pradesh',
    gj: 'gujarat', dn: 'dadra and nagar haveli and daman and diu', dd: 'dadra and nagar haveli and daman and diu',
    dh: 'dadra and nagar haveli and daman and diu', 'dadra and nagar haveli': 'dadra and nagar haveli and daman and diu',
    'daman and diu': 'dadra and nagar haveli and daman and diu', mh: 'maharashtra', ka: 'karnataka', ga: 'goa',
    ld: 'lakshadweep', kl: 'kerala', tn: 'tamil nadu', py: 'puducherry', pu: 'puducherry', pondicherry: 'puducherry',
    an: 'andaman and nicobar islands', 'andaman and nicobar': 'andaman and nicobar islands', ts: 'telangana',
    tg: 'telangana', telengana: 'telangana', ap: 'andhra pradesh', la: 'ladakh',
};

const normaliseStateText = (raw: string): string =>
    raw.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Canonical state name for free text such as "MH", "maharashtra ", "Orissa" or "Jammu & Kashmir".
 *  Unrecognised text is returned normalised, so two identical unknown spellings still match. */
export const canonicalState = (raw?: string): string => {
    if (!raw) return '';
    const n = normaliseStateText(raw);
    return STATE_ALIASES[n] || n;
};

/** State for a 2-digit GST state code such as "27", or '' if blank/unknown. */
export const stateFromCode = (code?: string): string => GST_STATE_CODES[(code || '').trim().padStart(2, '0')] || '';

/** Two-digit GST code for free-text state ("Maharashtra", "MH"), or '' if it is not recognised. */
export const codeFromState = (raw?: string): string => {
    const canonical = canonicalState(raw);
    const hit = Object.entries(GST_STATE_CODES).find(([, name]) => name === canonical);
    return hit ? hit[0] : '';
};

/** State derived from a GSTIN's first two digits, or '' if the GSTIN is blank/malformed/unknown. */
export const stateFromGstin = (gstin?: string): string => {
    const g = (gstin || '').trim().toUpperCase();
    if (!/^[0-9]{2}[A-Z0-9]{13}$/.test(g)) return '';
    return GST_STATE_CODES[g.slice(0, 2)] || '';
};

/**
 * Place of supply: is the vendor in a different state from where the goods are delivered?
 * Different state -> inter-state (IGST); same state -> intra-state (CGST+SGST).
 *
 * Fixes vs. the earlier plain string compare: "MH" vs "Maharashtra" (or "Orissa" vs "Odisha") no
 * longer reads as inter-state, and when the vendor has a valid GSTIN its state code is used in
 * preference to the free-text state, since the GSTIN is what the tax invoice will carry.
 * A missing state on either side still returns false (unknown) -- use placeOfSupplyIssue() to
 * warn the user instead of letting that pass silently.
 */
export const isInterState = (vendorState?: string, deliveryState?: string, vendorGstin?: string, deliveryGstCode?: string): boolean => {
    const vendor = stateFromGstin(vendorGstin) || canonicalState(vendorState);
    const delivery = stateFromCode(deliveryGstCode) || canonicalState(deliveryState);
    if (!vendor || !delivery) return false;
    return vendor !== delivery;
};

/** A human-readable reason the place of supply could not be determined, or null if it can. */
export const placeOfSupplyIssue = (vendorState?: string, deliveryState?: string, vendorGstin?: string, deliveryGstCode?: string): string | null => {
    if (!(stateFromGstin(vendorGstin) || canonicalState(vendorState))) return 'Vendor state / GSTIN is missing, so CGST+SGST vs IGST cannot be determined.';
    if (!(stateFromCode(deliveryGstCode) || canonicalState(deliveryState))) return 'Delivery location has no state, so CGST+SGST vs IGST cannot be determined.';
    return null;
};

/** Phase 3.8: the issue that must STOP a purchase order, or null. Tax is only at stake when the
 *  order actually carries tax, so a zero-tax order (for example from an unregistered vendor) is
 *  not blocked. Before this, an unknown place of supply silently defaulted to intra-state
 *  (CGST+SGST), which is wrong for every inter-state purchase. */
export const placeOfSupplyBlock = (
    taxTotal: number, vendorState?: string, deliveryState?: string, vendorGstin?: string, deliveryGstCode?: string,
): string | null => (taxTotal > 0 ? placeOfSupplyIssue(vendorState, deliveryState, vendorGstin, deliveryGstCode) : null);

/** Splits a tax total into CGST/SGST (intra-state, split evenly) or IGST (inter-state, all of it). */
export const splitTax = (taxTotal: number, interState: boolean): TaxSplit =>
    interState ? { cgst: 0, sgst: 0, igst: taxTotal } : { cgst: taxTotal / 2, sgst: taxTotal / 2, igst: 0 };

/**
 * The portion of a line's tax that is NOT claimable as Input Tax Credit, and must instead be
 * capitalised into the asset's cost (see AUDIT fix B1's `ineligibleTax` cost component -- this is
 * exactly what feeds it, computed from whichever tax code the GRN line carries over from its
 * source PO line).
 */
/**
 * Phase 3.7: the GST credit (ITC) claimed on ONE unit when it is received, or undefined when it
 * cannot be known. With a tax code: the tax on the unit if the code is creditable, else 0. With
 * no tax code and no tax percent: 0 (nothing was charged). With a tax percent but no tax code (an
 * order from before tax codes existed): unknown -- better to record "not known" than to invent a
 * figure, because a reversal computed from a guess would be wrong in either direction.
 */
export const itcAvailedPerUnit = (unitPrice: number, taxCode?: Pick<TaxCode, 'ratePercent' | 'itcEligible'>, taxPercent = 0): number | undefined => {
    if (taxCode) return taxCode.itcEligible ? Math.round(unitPrice * taxCode.ratePercent) / 100 : 0;
    return taxPercent > 0 ? undefined : 0;
};

export const ineligibleTaxForLine = (lineValue: number, ratePercent: number, itcEligible: boolean): number =>
    itcEligible ? 0 : (lineValue * ratePercent) / 100;

/** Finds an active tax code by id. Returns undefined for an unset, unknown, or deactivated id --
 *  callers should fall back to the line's own stored taxPercent/taxCodeId in that case, not throw. */
export const findTaxCode = (taxCodes: TaxCode[], id?: string): TaxCode | undefined =>
    id ? taxCodes.find(t => t.id === id && t.active) : undefined;

/** The tax code marked as the default, for a flow (like convertRequisitionToPo) that has to pick
 *  a rate automatically with no per-line UI step of its own. Falls back to the first active code
 *  if none is explicitly marked default, and undefined if the master is empty -- callers should
 *  treat "no tax code configured yet" as 0% rather than resurrecting the old 18% guess. */
export const defaultTaxCode = (taxCodes: TaxCode[]): TaxCode | undefined => {
    const active = taxCodes.filter(t => t.active);
    return active.find(t => t.isDefault) || active[0];
};
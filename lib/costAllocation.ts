import { CostComponents, emptyCostComponents } from '../types';

/**
 * AUDIT fix B1 (Code Review and Change Report, Phase 1): postGrn used to capitalise every asset
 * at exactly `line.unitPrice`, dropping freight, installation, customs duty, any other
 * directly-attributable cost, and non-creditable ("ineligible") GST on the floor. Those costs are
 * real to the shipment as a whole, not to any one line, so they have to be allocated across every
 * accepted unit in proportion to its share of the shipment's base value -- the standard
 * absorption-costing treatment for incidental acquisition costs under both Ind AS 16 / AS 10 and
 * IAS 16. This module is the pure allocation math; store/AssetStore.tsx's postGrn calls it before
 * capitalising anything, and the B3 capitalisation-threshold guard runs against ITS output (the
 * final per-unit total), not the bare unit price, since that's what the asset will actually be
 * capitalised at.
 */

export interface GrnCostLine {
    /** Caller's own key for this line (the PO line id works well) -- echoed back unchanged so the
     *  caller can map the result back onto its own line list. */
    key: string;
    /** Base, ex-incidental unit price for this line. */
    unitPrice: number;
    /** Units actually accepted on this line. Rejected units were never received, so they carry no
     *  share of the shipment's incidental costs. */
    acceptedQty: number;
}

export interface AllocatedUnitCost extends CostComponents {
    /** The line's own unit price, unchanged -- carried through for convenience. */
    baseCost: number;
    /** baseCost plus every allocated component: what one unit from this line is capitalised at. */
    totalCost: number;
}

export interface AllocatedLineCost {
    key: string;
    /** Already divided by acceptedQty -- this is what belongs on ONE asset created from this line. */
    perUnit: AllocatedUnitCost;
}

/**
 * Allocates a GRN's shipment-level incidental costs across its accepted lines by value: a line
 * worth 70% of the shipment's base (ex-incidental) value absorbs 70% of the freight, 70% of the
 * duty, and so on. When every line's base value is zero (every line was received free of cost, or
 * there are simply no accepted units at all) there is nothing meaningful to allocate BY VALUE, so
 * this falls back to splitting evenly across whichever lines have accepted units -- better than
 * silently discarding real incidental costs just because the goods themselves were free.
 */
export const allocateGrnCosts = (
    lines: GrnCostLine[],
    grnLevel: CostComponents = emptyCostComponents(),
): AllocatedLineCost[] => {
    const acceptedLines = lines.filter(l => l.acceptedQty > 0);
    const baseTotal = acceptedLines.reduce((t, l) => t + l.unitPrice * l.acceptedQty, 0);
    const evenShare = acceptedLines.length > 0 ? 1 / acceptedLines.length : 0;

    return lines.map(line => {
        if (line.acceptedQty <= 0) {
            return { key: line.key, perUnit: { baseCost: line.unitPrice, totalCost: line.unitPrice, ...emptyCostComponents() } };
        }
        const lineBase = line.unitPrice * line.acceptedQty;
        const share = baseTotal > 0 ? lineBase / baseTotal : evenShare;

        const freight = grnLevel.freight * share;
        const installation = grnLevel.installation * share;
        const duty = grnLevel.duty * share;
        const other = grnLevel.other * share;
        const ineligibleTax = grnLevel.ineligibleTax * share;
        const lineTotal = lineBase + freight + installation + duty + other + ineligibleTax;

        return {
            key: line.key,
            perUnit: {
                baseCost: line.unitPrice,
                freight: freight / line.acceptedQty,
                installation: installation / line.acceptedQty,
                duty: duty / line.acceptedQty,
                other: other / line.acceptedQty,
                ineligibleTax: ineligibleTax / line.acceptedQty,
                totalCost: lineTotal / line.acceptedQty,
            },
        };
    });
};

/** Sum of every GRN-level component -- used by the UI to show "Total Incidental Costs". */
export const totalIncidentalCost = (c: CostComponents): number =>
    c.freight + c.installation + c.duty + c.other + c.ineligibleTax;
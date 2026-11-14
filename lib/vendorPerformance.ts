import { AmcContract, DocStatus, Grn, PurchaseOrder, ServiceTicket, Vendor } from '../types';



export interface VendorPerformance {
    score: number | null;
    tier: 'Excellent' | 'Good' | 'Fair' | 'Poor' | 'No Data';
    delivery: { pct: number | null; onTime: number; total: number };
    quality: { pct: number | null; acceptedQty: number; rejectedQty: number; receivedQty: number };
    service: { resolutionPct: number | null; slaPct: number | null; avgResolutionDays: number | null; total: number; resolved: number; slaEligible: number; slaMet: number };
}

const daysBetween = (a: string, b: string): number => {
    const ms = new Date(b).getTime() - new Date(a).getTime();
    return ms / (1000 * 60 * 60 * 24);
};

export const tierForScore = (score: number | null): VendorPerformance['tier'] => {
    if (score === null) return 'No Data';
    if (score >= 85) return 'Excellent';
    if (score >= 70) return 'Good';
    if (score >= 50) return 'Fair';
    return 'Poor';
};

export const computeVendorPerformance = (
    vendor: Vendor,
    purchaseOrders: PurchaseOrder[],
    grns: Grn[],
    serviceTickets: ServiceTicket[],
    amcContracts: AmcContract[],
): VendorPerformance => {
    const vendorPOs = purchaseOrders.filter(po => po.vendorId === vendor.id && po.status !== DocStatus.Cancelled && po.status !== DocStatus.Rejected);
    const vendorGrns = grns.filter(g => vendorPOs.some(po => po.id === g.poId));


    let onTime = 0;
    let deliveryTotal = 0;
    for (const po of vendorPOs) {
        const grnsForPo = vendorGrns.filter(g => g.poId === po.id);
        if (grnsForPo.length === 0 || !po.expectedDeliveryDate) continue;
        const earliest = grnsForPo.reduce((min, g) => (g.receivedOn < min ? g.receivedOn : min), grnsForPo[0].receivedOn);
        deliveryTotal += 1;
        if (earliest <= po.expectedDeliveryDate) onTime += 1;
    }
    const deliveryPct = deliveryTotal > 0 ? onTime / deliveryTotal : null;


    let acceptedQty = 0;
    let rejectedQty = 0;
    let receivedQty = 0;
    for (const g of vendorGrns) {
        for (const line of g.lines) {
            acceptedQty += line.acceptedQty || 0;
            rejectedQty += line.rejectedQty || 0;
            receivedQty += line.receivedQty || 0;
        }
    }
    const qualityPct = receivedQty > 0 ? acceptedQty / receivedQty : null;


    const vendorTickets = serviceTickets.filter(t => t.vendorId === vendor.id);
    const resolved = vendorTickets.filter(t => t.status === DocStatus.Completed && t.closedOn);
    const resolutionPct = vendorTickets.length > 0 ? resolved.length / vendorTickets.length : null;

    let slaEligible = 0;
    let slaMet = 0;
    const resolutionDays: number[] = [];
    for (const t of resolved) {
        if (!t.closedOn) continue;
        const days = daysBetween(t.reportedOn, t.closedOn);
        resolutionDays.push(days);
        const contract = t.amcContractId ? amcContracts.find(c => c.id === t.amcContractId) : undefined;
        if (contract?.slaResponseHours) {
            slaEligible += 1;
            if (days * 24 <= contract.slaResponseHours) slaMet += 1;
        }
    }
    const slaPct = slaEligible > 0 ? slaMet / slaEligible : null;
    const avgResolutionDays = resolutionDays.length > 0 ? resolutionDays.reduce((a, b) => a + b, 0) / resolutionDays.length : null;


    const serviceScore = vendor.isAmcPartner && resolutionPct !== null
        ? (slaPct !== null ? resolutionPct * 70 + slaPct * 30 : resolutionPct * 100)
        : null;
    const pillars: { weight: number; value: number }[] = [];
    if (deliveryPct !== null) pillars.push({ weight: 1, value: deliveryPct * 100 });
    if (qualityPct !== null) pillars.push({ weight: 1, value: qualityPct * 100 });
    if (serviceScore !== null) pillars.push({ weight: 1, value: serviceScore });

    const score = pillars.length > 0
        ? Math.round(pillars.reduce((sum, p) => sum + p.value * p.weight, 0) / pillars.reduce((sum, p) => sum + p.weight, 0))
        : null;
    return {
        score,
        tier: tierForScore(score),
        delivery: { pct: deliveryPct, onTime, total: deliveryTotal },
        quality: { pct: qualityPct, acceptedQty, rejectedQty, receivedQty },
        service: { resolutionPct, slaPct, avgResolutionDays, total: vendorTickets.length, resolved: resolved.length, slaEligible, slaMet },
    };
};
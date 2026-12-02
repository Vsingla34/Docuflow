import { ApprovalDocType, ApprovalStep, AssetState, AssetStatus, DocStatus, GatePassType, User } from '../types';
import { canAct, currentStep } from './doa';
import { daysFromToday, formatDate } from './format';
import { breachedOpenTickets, slaDueDate } from './sla';
// AUDIT fix C9 ("preventive maintenance without AMC"): same in-app alert treatment as the
// warranty/insurance/AMC-renewal/gate-pass-overdue categories below -- see that lib's own header
// for why this is NOT also wired into the server-side get_due_alerts digest RPC (AUDIT fix C8).
import { pmStatus } from './preventiveMaintenance';
import { PageKey } from '../components/layout/nav';

export interface PendingApprovalItem {
  docType: ApprovalDocType;
  id: string;
  docNo: string;
  title: string;
  amount: number;
  page: PageKey;
}

/** Every open document across the whole state, flattened with a common shape so the
 * header/dashboard can list "things awaiting approval" without one branch per type. */
export const listPendingApprovals = (state: AssetState): PendingApprovalItem[] => {
  const items: PendingApprovalItem[] = [];

  state.requisitions.forEach(r => {
    if (r.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.Requisition, id: r.id, docNo: r.prNo, title: r.justification, amount: r.estimatedValue, page: 'requisitions' });
  });
  state.purchaseOrders.forEach(po => {
    if (po.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.PurchaseOrder, id: po.id, docNo: po.poNo, title: `PO to vendor`, amount: po.grandTotal, page: 'purchaseOrders' });
  });
  state.transfers.forEach(t => {
    if (t.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.Transfer, id: t.id, docNo: t.transferNo, title: t.reason, amount: t.value, page: 'transfers' });
  });
  state.gatePasses.forEach(g => {
    if (g.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.GatePass, id: g.id, docNo: g.gatePassNo, title: `${g.purpose} - ${g.issuedToName}`, amount: g.value, page: 'gatePasses' });
  });
  state.amcContracts.forEach(c => {
    if (c.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.AmcContract, id: c.id, docNo: c.contractNo, title: `AMC contract`, amount: c.contractValue, page: 'amc' });
  });
  state.serviceTickets.forEach(t => {
    if (t.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.ServiceTicket, id: t.id, docNo: t.ticketNo, title: t.faultDescription, amount: t.estimatedCost, page: 'serviceTickets' });
  });
  state.replacements.forEach(r => {
    if (r.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.Replacement, id: r.id, docNo: r.replacementNo, title: r.reason, amount: r.estimatedCost, page: 'replacements' });
  });
  state.disposals.forEach(d => {
    if (d.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.Disposal, id: d.id, docNo: d.disposalNo, title: d.reason, amount: d.totalRealisedValue, page: 'disposals' });
  });

  // Impairment & Revaluation requests go through the same DOA chain but were never listed here,
  // so they never reached the bell, the dashboard tile or the My approvals inbox.
  (state.assetRevaluations || []).forEach(r => {
    if (r.status === DocStatus.PendingApproval) items.push({ docType: ApprovalDocType.AssetRevaluation, id: r.id, docNo: r.revaluationNo, title: r.reason, amount: Math.abs(r.adjustmentAmount), page: 'assetRevaluations' });
  });

  return items;
};

/** Each approvable document's chain + who raised it, keyed by document id. */
export const approvalDocIndex = (state: AssetState): Map<string, { approvals: ApprovalStep[]; initiatorId?: string }> => {
  const index = new Map<string, { approvals: ApprovalStep[]; initiatorId?: string }>();
  state.requisitions.forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.requestedById }));
  state.purchaseOrders.forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.createdById }));
  state.transfers.forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.requestedById }));
  state.gatePasses.forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.issuedById }));
  state.amcContracts.forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.ownerId }));
  state.serviceTickets.forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.reportedById }));
  state.replacements.forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.requestedById }));
  state.disposals.forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.requestedById }));
  (state.assetRevaluations || []).forEach(r => index.set(r.id, { approvals: r.approvals, initiatorId: r.requestedById }));
  return index;
};

/** Narrows the full pending list to the ones this signed-in user (directly, or via delegation) can act on right now. */
export const myPendingApprovals = (state: AssetState, user: User): PendingApprovalItem[] => {
  const all = listPendingApprovals(state);
  const approvalsById = approvalDocIndex(state);

  return all.filter(item => {
    const doc = approvalsById.get(item.id);
    if (!doc) return false;
    const step = currentStep(doc.approvals);
    return canAct(user, step, { docType: item.docType, delegations: state.delegations, employees: state.employees, initiatorId: doc.initiatorId }).allowed;
  });
};

export interface AlertItem {
  id: string;
  title: string;
  detail: string;
  severity: 'warning' | 'critical';
  page: PageKey;
}

/** Asset statuses where the asset is gone/written off — warranty and insurance tracking no
 *  longer matters once it's in one of these, so they're excluded from the expiry alerts below. */
const RETIRED_ASSET_STATUSES = new Set<AssetStatus>([AssetStatus.Sold, AssetStatus.Scrapped, AssetStatus.WrittenOff, AssetStatus.Lost]);

/** AMC contracts have their own admin-configurable `renewalReminderDays` per contract. Assets
 *  don't have a per-record reminder window for warranty/insurance, so a single global one is used
 *  for both — 30 days gives enough runway to actually renew a policy or raise a warranty claim
 *  before it lapses, without flooding the bell with things that are still months away. */
const EXPIRY_REMINDER_DAYS = 30;

/** AMC renewals, warranty/insurance expiry, and overdue returnable gate passes — the "watch this" categories shown in the bell. */
export const listAlerts = (state: AssetState): AlertItem[] => {
  const alerts: AlertItem[] = [];

  state.assets.forEach(a => {
    if (RETIRED_ASSET_STATUSES.has(a.status)) return;

    if (a.warrantyExpiry) {
      const days = daysFromToday(a.warrantyExpiry);
      if (days !== null && days <= EXPIRY_REMINDER_DAYS) {
        alerts.push({
          id: `warranty-${a.id}`,
          title: days < 0 ? `${a.assetTag} warranty has expired` : `${a.assetTag} warranty expires in ${days} day${days === 1 ? '' : 's'}`,
          detail: `${a.name} — warranty cover ${days < 0 ? 'lapsed' : 'ends'} ${formatDate(a.warrantyExpiry)}.`,
          severity: days < 0 ? 'critical' : 'warning',
          page: 'assets',
        });
      }
    }

    if (a.insuranceExpiry) {
      const days = daysFromToday(a.insuranceExpiry);
      if (days !== null && days <= EXPIRY_REMINDER_DAYS) {
        alerts.push({
          id: `insurance-${a.id}`,
          title: days < 0 ? `${a.assetTag} insurance has expired` : `${a.assetTag} insurance expires in ${days} day${days === 1 ? '' : 's'}`,
          detail: `${a.name} — ${a.insurancePolicyNo ? `policy ${a.insurancePolicyNo}` : 'insurance'} ${days < 0 ? 'lapsed' : 'ends'} ${formatDate(a.insuranceExpiry)}.`,
          severity: days < 0 ? 'critical' : 'warning',
          page: 'assets',
        });
      }
    }

    // AUDIT fix C9 ("preventive maintenance without AMC"): an asset on its own PM schedule
    // (never one still covered by AMC -- pmStatus/isUnderAmc already keep those out of
    // pmIntervalDays/pmNextDueOn in the first place) that's due within PM_DUE_SOON_DAYS or
    // overdue. a.pmNextDueOn is asserted non-null below only once pmStatus has already confirmed
    // the asset has one (pmStatus returns 'Not Scheduled' otherwise, which is filtered out here).
    const pm = pmStatus(a);
    if (pm === 'Due Soon' || pm === 'Overdue') {
      const days = daysFromToday(a.pmNextDueOn)!;
      alerts.push({
        id: `pm-${a.id}`,
        title: pm === 'Overdue' ? `${a.assetTag} preventive maintenance is overdue` : `${a.assetTag} preventive maintenance due in ${days} day${days === 1 ? '' : 's'}`,
        detail: `${a.name} — scheduled every ${a.pmIntervalDays} day(s); ${pm === 'Overdue' ? `was due ${formatDate(a.pmNextDueOn)}` : `due ${formatDate(a.pmNextDueOn)}`}.`,
        severity: pm === 'Overdue' ? 'critical' : 'warning',
        page: 'assets',
      });
    }
  });

  state.amcContracts.forEach(c => {
    if (c.status !== DocStatus.Active) return;
    const days = daysFromToday(c.endDate);
    if (days !== null && days <= c.renewalReminderDays) {
      alerts.push({
        id: `amc-${c.id}`,
        title: days < 0 ? `${c.contractNo} has expired` : `${c.contractNo} expires in ${days} day${days === 1 ? '' : 's'}`,
        detail: 'AMC renewal due — raise a renewal before cover lapses.',
        severity: days < 0 ? 'critical' : 'warning',
        page: 'amc',
      });
    }
  });

  state.gatePasses.forEach(g => {
    if (g.type !== GatePassType.Returnable || g.status !== DocStatus.Issued || !g.expectedReturnDate) return;
    const days = daysFromToday(g.expectedReturnDate);
    if (days !== null && days < 0) {
      alerts.push({
        id: `gp-${g.id}`,
        title: `${g.gatePassNo} overdue for return`,
        detail: `Expected back ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago from ${g.issuedToName}.`,
        severity: 'critical',
        page: 'gatePasses',
      });
    }
  });

  // Open service tickets that have missed their priority-based SLA. See lib/sla.ts.
  breachedOpenTickets(state.serviceTickets).forEach(t => {
    const days = daysFromToday(slaDueDate(t));
    const over = Math.abs(days ?? 0);
    alerts.push({
      id: `sla-${t.id}`,
      title: `${t.ticketNo} has breached its SLA`,
      detail: `${t.priority} priority fault was due ${over} day${over === 1 ? '' : 's'} ago — ${t.faultDescription}`,
      severity: 'critical',
      page: 'serviceTickets',
    });
  });

  return alerts;
};
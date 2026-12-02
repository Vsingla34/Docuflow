import { Asset, AssetEventType, AssetState, AssetStatus, CustomRole, DocStatus, GatePassType, InventoryStatus, LIVE_ASSET_STATUSES, ProjectStatus, User, UserRole } from '../types';
import { PageKey } from '../components/layout/nav';
import { computeDepreciation } from './depreciation';
import { listAlerts, listPendingApprovals } from './notifications';
import { daysBetween, today } from './format';
import { pendingFor } from './custody';

/**
 * Role-based home dashboards. The same data, framed for the job: Finance sees money and
 * approvals, Store sees what is waiting to be received, issued or returned, the Auditor sees what
 * has not been verified, and an Employee sees their own assets and requests.
 *
 * "Finance" and "Store" are not account roles in this app (accounts are Superadmin / Admin /
 * Management / Employee / Auditor), so they are views: a person who can run the whole company may
 * switch between them, and a custom role is opened on the view that matches what it can edit.
 */

export type Persona = 'overview' | 'finance' | 'store' | 'auditor' | 'employee';

export const PERSONA_LABELS: Record<Persona, string> = {
    overview: 'Overview', finance: 'Finance', store: 'Store', auditor: 'Auditor', employee: 'My assets',
};

/** Which home views this person may switch between. An Employee only ever sees their own. */
export const availablePersonas = (user: Pick<User, 'role'>): Persona[] => {
    switch (user.role) {
        case UserRole.EMPLOYEE: return ['employee'];
        case UserRole.AUDITOR: return ['auditor', 'overview'];
        default: return ['overview', 'finance', 'store', 'auditor'];
    }
};

/** The view a person lands on: their role, or for a custom role the area it can edit. */
export const defaultPersona = (user: Pick<User, 'role'>, customRole?: CustomRole | null): Persona => {
    if (user.role === UserRole.EMPLOYEE) return 'employee';
    if (user.role === UserRole.AUDITOR) return 'auditor';
    const can = (m: string) => !!(customRole?.permissions as any)?.[m]?.edit;
    if (customRole) {
        if (can('grns') || can('transfers') || can('gatePasses')) return 'store';
        if (can('budgets') || can('assetRevaluations') || can('purchaseOrders')) return 'finance';
        if (can('audits')) return 'auditor';
    }
    return 'overview';
};

/** A remembered choice is honoured only if the person may still use that view. */
export const resolvePersona = (stored: string | null | undefined, user: Pick<User, 'role'>, customRole?: CustomRole | null): Persona => {
    const allowed = availablePersonas(user);
    return allowed.includes(stored as Persona) ? (stored as Persona) : allowed.includes(defaultPersona(user, customRole)) ? defaultPersona(user, customRole) : allowed[0];
};

export interface Kpi {
    key: string;
    label: string;
    value: number;
    kind: 'count' | 'money';
    tone: 'blue' | 'amber' | 'green' | 'red' | 'purple' | 'slate';
    icon: 'box' | 'layers' | 'tag' | 'wrench' | 'clipboard' | 'swap' | 'shield' | 'trash' | 'alert' | 'check' | 'receipt';
    hint?: string;
    page?: PageKey;
}

const isLive = (a: Asset): boolean => LIVE_ASSET_STATUSES.includes(a.status) && !a.archivedOn;
/** Assets that count as fixed assets: live and already issued (unissued stock is Inventory). */
const fixedAssets = (state: AssetState): Asset[] => state.assets.filter(a => isLive(a) && a.status !== AssetStatus.InStore);

export const financeKpis = (state: AssetState, asOf: string = today()): Kpi[] => {
    const dep = fixedAssets(state).map(a => computeDepreciation(a, asOf, state.depreciationRateRules));
    const sum = (f: (d: typeof dep[number]) => number) => dep.reduce((t, d) => t + f(d), 0);
    const pending = listPendingApprovals(state);
    const cwip = state.projects.filter(p => p.status === ProjectStatus.InProgress);
    const poOpen = state.purchaseOrders.filter(p => p.status === DocStatus.PendingApproval);
    const expiries = listAlerts(state).filter(a => /^(warranty|insurance)-/.test(a.id));
    return [
        { key: 'gross', label: 'Gross block (cost)', value: sum(d => d.cost), kind: 'money', tone: 'blue', icon: 'box', hint: 'Issued, live assets', page: 'assets' },
        { key: 'accdep', label: 'Accumulated depreciation', value: sum(d => d.accumulated), kind: 'money', tone: 'amber', icon: 'tag' },
        { key: 'nbv', label: 'Net book value', value: sum(d => d.netBookValue), kind: 'money', tone: 'green', icon: 'tag', page: 'reports' },
        { key: 'charge', label: 'Annual depreciation charge', value: sum(d => d.annualCharge), kind: 'money', tone: 'slate', icon: 'receipt', hint: 'At current cost and rates', page: 'reports' },
        { key: 'cwip', label: 'Capital work in progress', value: cwip.reduce((t, p) => t + p.totalSpent, 0), kind: 'money', tone: 'purple', icon: 'layers', hint: `${cwip.length} open project${cwip.length === 1 ? '' : 's'}`, page: 'projects' },
        { key: 'pendingValue', label: 'Awaiting approval (value)', value: pending.reduce((t, p) => t + p.amount, 0), kind: 'money', tone: 'amber', icon: 'clipboard', hint: `${pending.length} document${pending.length === 1 ? '' : 's'} company-wide`, page: 'myApprovals' },
        { key: 'poPending', label: 'Purchase orders to approve', value: poOpen.reduce((t, p) => t + p.grandTotal, 0), kind: 'money', tone: 'slate', icon: 'clipboard', hint: `${poOpen.length} order${poOpen.length === 1 ? '' : 's'}`, page: 'purchaseOrders' },
        { key: 'expiring', label: 'Warranty / insurance expiring', value: expiries.length, kind: 'count', tone: expiries.length ? 'red' : 'slate', icon: 'shield', hint: 'Within 30 days or lapsed', page: 'assets' },
    ];
};

export const storeKpis = (state: AssetState, asOf: string = today()): Kpi[] => {
    const inInventory = (state.inventoryItems || []).filter(i => i.status === InventoryStatus.InInventory).length
        + state.assets.filter(a => a.status === AssetStatus.InStore && !a.archivedOn).length;
    const toReceive = state.purchaseOrders.filter(p => p.status === DocStatus.Approved || p.status === DocStatus.PartiallyReceived);
    const month = asOf.slice(0, 7);
    const grnsThisMonth = state.grns.filter(g => (g.receivedOn || '').startsWith(month));
    const out = state.gatePasses.filter(g => g.type === GatePassType.Returnable && g.status === DocStatus.Issued);
    const overdue = out.filter(g => g.expectedReturnDate && g.expectedReturnDate < asOf);
    return [
        { key: 'inventory', label: 'In inventory, to assign', value: inInventory, kind: 'count', tone: 'blue', icon: 'layers', hint: 'Received, not yet issued', page: 'inventory' },
        { key: 'toReceive', label: 'Purchase orders to receive', value: toReceive.length, kind: 'count', tone: 'amber', icon: 'clipboard', hint: 'Approved or part-received', page: 'purchaseOrders' },
        { key: 'grnMonth', label: 'GRNs this month', value: grnsThisMonth.length, kind: 'count', tone: 'green', icon: 'receipt', page: 'grns' },
        { key: 'transit', label: 'Transfers in transit', value: state.transfers.filter(t => t.status === DocStatus.InTransit).length, kind: 'count', tone: 'blue', icon: 'swap', page: 'transfers' },
        { key: 'out', label: 'Items out on gate pass', value: out.length, kind: 'count', tone: 'slate', icon: 'box', hint: 'Returnable, not yet back', page: 'gatePasses' },
        { key: 'overdue', label: 'Overdue returns', value: overdue.length, kind: 'count', tone: overdue.length ? 'red' : 'slate', icon: 'alert', page: 'gatePasses' },
    ];
};

const FINISHED: DocStatus[] = [DocStatus.SignedOff, DocStatus.Completed, DocStatus.Cancelled, DocStatus.Closed];

/** Live assets never verified, or not verified within the last `days` days. */
export const unverifiedAssets = (state: AssetState, asOf: string = today(), days = 365): Asset[] =>
    state.assets.filter(a => {
        if (!isLive(a) || a.status === AssetStatus.InStore) return false;
        if (!a.lastVerifiedOn) return true;
        const age = daysBetween(a.lastVerifiedOn, asOf);
        return age !== null && age > days;
    });

export const auditorKpis = (state: AssetState, asOf: string = today()): Kpi[] => {
    const openPlans = state.auditPlans.filter(p => !FINISHED.includes(p.status));
    const overduePlans = openPlans.filter(p => p.plannedTo < asOf);
    const corrections = state.auditPlans.reduce((t, p) => t + p.lines.filter(l => l.correctionStatus === 'Pending').length, 0);
    const cutoff = new Date(asOf); cutoff.setDate(cutoff.getDate() - 7);
    const since = cutoff.toISOString().split('T')[0];
    const flagged = state.activity.filter(e => e.severity !== 'info' && e.timestamp.split(' ')[0] >= since);
    const cutoff30 = new Date(asOf); cutoff30.setDate(cutoff30.getDate() - 30);
    const since30 = cutoff30.toISOString().split('T')[0];
    const financialEdits = state.assets.reduce((t, a) => t + a.history.filter(h => h.type === AssetEventType.FinancialFieldsChanged && h.date >= since30).length, 0);
    return [
        { key: 'unverified', label: 'Not verified in 12 months', value: unverifiedAssets(state, asOf).length, kind: 'count', tone: 'amber', icon: 'alert', hint: 'Issued assets, or never verified', page: 'audits' },
        { key: 'openAudits', label: 'Audits in progress', value: openPlans.length, kind: 'count', tone: 'blue', icon: 'clipboard', page: 'audits' },
        { key: 'overdueAudits', label: 'Audits past their end date', value: overduePlans.length, kind: 'count', tone: overduePlans.length ? 'red' : 'slate', icon: 'alert', page: 'audits' },
        { key: 'corrections', label: 'Register corrections to decide', value: corrections, kind: 'count', tone: 'purple', icon: 'check', page: 'audits' },
        { key: 'flagged', label: 'Warnings in the last 7 days', value: flagged.length, kind: 'count', tone: flagged.length ? 'amber' : 'slate', icon: 'alert', hint: 'Activity log, warning or critical', page: 'activity' },
        { key: 'finEdits', label: 'Financial edits, last 30 days', value: financialEdits, kind: 'count', tone: 'slate', icon: 'tag', hint: 'Cost, life or method changes', page: 'assets' },
    ];
};

export const myAssets = (state: AssetState, employeeId: string | undefined): Asset[] =>
    employeeId ? state.assets.filter(a => a.custodianId === employeeId && isLive(a)) : [];

export const employeeKpis = (state: AssetState, employeeId: string | undefined, asOf: string = today()): Kpi[] => {
    const mine = myAssets(state, employeeId);
    const openTickets = state.serviceTickets.filter(t => t.reportedById === employeeId && [DocStatus.Open, DocStatus.InProgress, DocStatus.PendingApproval].includes(t.status));
    const requests = state.requisitions.filter(r => r.requestedById === employeeId && [DocStatus.Draft, DocStatus.PendingApproval].includes(r.status));
    const expiring = mine.filter(a => a.warrantyExpiry && (daysBetween(asOf, a.warrantyExpiry) ?? 999) <= 30);
    const toSign = pendingFor(state.custodyAcks || [], employeeId);
    return [
        { key: 'acks', label: 'Waiting for my signature', value: toSign.length, kind: 'count', tone: toSign.length ? 'amber' : 'slate', icon: 'clipboard', hint: 'Custody acknowledgements', page: 'custodyAcks' },
        { key: 'mine', label: 'Assets with me', value: mine.length, kind: 'count', tone: 'blue', icon: 'box', page: 'assets' },
        { key: 'tickets', label: 'My open repair requests', value: openTickets.length, kind: 'count', tone: 'amber', icon: 'wrench', page: 'serviceTickets' },
        { key: 'requests', label: 'My pending requisitions', value: requests.length, kind: 'count', tone: 'purple', icon: 'clipboard', page: 'requisitions' },
        { key: 'warranty', label: 'My assets with warranty ending', value: expiring.length, kind: 'count', tone: expiring.length ? 'red' : 'slate', icon: 'shield', hint: 'Within 30 days or lapsed', page: 'assets' },
    ];
};

/** Net book value per top-level category (sub-categories roll up into their parent), largest first. */
export const nbvByCategory = (state: AssetState, asOf: string = today()): { name: string; value: number }[] => {
    const parentOf = (id: string) => { const c = state.categories.find(x => x.id === id); return c?.parentId || c?.id || id; };
    const totals = new Map<string, number>();
    for (const a of fixedAssets(state)) {
        const key = parentOf(a.categoryId);
        totals.set(key, (totals.get(key) || 0) + computeDepreciation(a, asOf, state.depreciationRateRules).netBookValue);
    }
    return [...totals.entries()]
        .map(([id, value]) => ({ name: state.categories.find(c => c.id === id)?.name || 'Uncategorised', value: Math.round(value) }))
        .filter(r => r.value > 0)
        .sort((a, b) => b.value - a.value);
};
import { ApprovalDocType, ApprovalStatus, AssetState, DoaDelegation, EmployeeStatus, User } from '../types';
import { canAct, currentStep } from './doa';
import { approvalDocIndex, listPendingApprovals, PendingApprovalItem } from './notifications';
import { today } from './format';

/** One row of the "My approvals" inbox: a pending document plus the step this person would sign. */
export interface InboxItem extends PendingApprovalItem {
    level: number;
    stepTitle: string;
    /** Set when this person can act only because someone delegated to them. */
    onBehalfOf?: string;
    raisedBy?: string;
}

/** Everything waiting on this user right now (own authority or delegated), biggest value first. */
export const buildInbox = (state: AssetState, user: User): InboxItem[] => {
    const index = approvalDocIndex(state);
    const items: InboxItem[] = [];
    for (const item of listPendingApprovals(state)) {
        const doc = index.get(item.id);
        if (!doc) continue;
        const step = currentStep(doc.approvals);
        if (!step) continue;
        const right = canAct(user, step, { docType: item.docType, delegations: state.delegations, employees: state.employees, initiatorId: doc.initiatorId });
        if (!right.allowed) continue;
        items.push({
            ...item,
            level: step.level,
            stepTitle: step.approverTitle,
            onBehalfOf: right.onBehalfOf,
            raisedBy: state.employees.find(e => e.id === doc.initiatorId)?.name,
        });
    }
    return items.sort((a, b) => b.amount - a.amount || a.docNo.localeCompare(b.docNo));
};

export interface InboxSummary { count: number; totalAmount: number; byType: { docType: ApprovalDocType; count: number }[] }

export const summariseInbox = (items: InboxItem[]): InboxSummary => {
    const counts = new Map<ApprovalDocType, number>();
    items.forEach(i => counts.set(i.docType, (counts.get(i.docType) || 0) + 1));
    return {
        count: items.length,
        totalAmount: items.reduce((sum, i) => sum + i.amount, 0),
        byType: [...counts.entries()].map(([docType, count]) => ({ docType, count })),
    };
};

export interface BulkFailure { id: string; docNo: string; error: string }
export interface BulkResult { succeeded: string[]; failed: BulkFailure[] }

/**
 * Applies one decision to many documents, one after another (each decision moves the document's
 * version on the server, so parallel calls would only fight each other). A failure never stops the
 * rest -- the caller gets the list of what went through and what didn't, with the reason.
 */
export const runBulkDecision = async (
    items: InboxItem[],
    decide: (item: InboxItem) => Promise<{ ok: boolean; error?: string }>,
    onProgress?: (done: number, total: number) => void,
): Promise<BulkResult> => {
    const result: BulkResult = { succeeded: [], failed: [] };
    let done = 0;
    for (const item of items) {
        try {
            const res = await decide(item);
            if (res.ok) result.succeeded.push(item.id);
            else result.failed.push({ id: item.id, docNo: item.docNo, error: res.error || 'The decision was not accepted.' });
        } catch (e) {
            result.failed.push({ id: item.id, docNo: item.docNo, error: e instanceof Error ? e.message : 'Unexpected error.' });
        }
        done += 1;
        onProgress?.(done, items.length);
    }
    return result;
};

/** Only items signed on this person's own authority can be handed on -- a delegate can't re-delegate. */
export const delegatableItems = (items: InboxItem[]): InboxItem[] => items.filter(i => !i.onBehalfOf);

export type DelegationResult =
    | { ok: true; delegation: DoaDelegation; /** doc numbers the delegate can't act on because they raised them themselves */ blocked: string[] }
    | { ok: false; error: string };

/**
 * Builds the delegation for "hand these over to X". Delegations in this app cover a document
 * TYPE for a date range (not individual documents), so the result covers every type present in the
 * selection and the UI says so. The delegate still can't approve what they raised themselves.
 */
export const buildDelegation = (input: {
    state: AssetState;
    user: User;
    items: InboxItem[];
    toEmployeeId: string;
    fromDate: string;
    toDate: string;
    reason: string;
    id: string;
}): DelegationResult => {
    const { state, user, toEmployeeId, fromDate, toDate, reason, id } = input;
    const me = state.employees.find(e => e.id === user.employeeId);
    if (!me) return { ok: false, error: 'Your login is not linked to an employee record, so authority cannot be delegated from it.' };
    const own = delegatableItems(input.items);
    if (own.length === 0) return { ok: false, error: 'None of the selected items are on your own authority, so there is nothing to delegate.' };
    const to = state.employees.find(e => e.id === toEmployeeId);
    if (!to) return { ok: false, error: 'Choose who should receive the authority.' };
    if (to.id === me.id) return { ok: false, error: 'You cannot delegate to yourself.' };
    if (to.status === EmployeeStatus.Exited) return { ok: false, error: `${to.name} has left the company.` };
    if (!fromDate || !toDate) return { ok: false, error: 'Choose the start and end dates.' };
    if (toDate < fromDate) return { ok: false, error: 'The end date cannot be before the start date.' };
    if (toDate < today()) return { ok: false, error: 'The end date is already in the past.' };
    if (!reason.trim()) return { ok: false, error: 'Add a reason (for example "On leave 20-25 Nov").' };

    const docTypes = [...new Set(own.map(i => i.docType))];
    const index = approvalDocIndex(state);
    const blocked = own.filter(i => index.get(i.id)?.initiatorId === to.id).map(i => i.docNo);
    return {
        ok: true,
        blocked,
        delegation: { id, fromEmployeeId: me.id, toEmployeeId: to.id, docTypes, fromDate, toDate, reason: reason.trim(), active: true },
    };
};

/** Maps a decision label to the store enum value, kept here so the page and tests agree. */
export const decisionFor = (approve: boolean): ApprovalStatus.Approved | ApprovalStatus.Rejected =>
    approve ? ApprovalStatus.Approved : ApprovalStatus.Rejected;
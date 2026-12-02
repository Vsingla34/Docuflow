import React, { useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { ApprovalDocType, ApprovalStatus } from '../types';
import { PageKey } from '../components/layout/nav';
import { TableCard, THead, Tr, Td, ListToolbar } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, Checkbox, PrimaryButton, SecondaryButton, LinkButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import Icon from '../components/icons/Icon';
import { addDays, formatCurrency, today, uid } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { buildDelegation, buildInbox, decisionFor, delegatableItems, InboxItem, runBulkDecision, summariseInbox, BulkFailure } from '../lib/approvalsInbox';

/** Everything waiting on the signed-in person, in one list, with bulk approve/reject and "hand over while I'm away". */
const MyApprovals: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
    const store = useAssetStore();
    const { state, currentUser, saveDelegation } = store;
    const showToast = useToast();

    const inbox = useMemo(() => buildInbox(state, currentUser), [state, currentUser]);
    const summary = useMemo(() => summariseInbox(inbox), [inbox]);

    const [typeFilter, setTypeFilter] = useState<'all' | ApprovalDocType>('all');
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [decisionModal, setDecisionModal] = useState<null | { approve: boolean }>(null);
    const [delegateOpen, setDelegateOpen] = useState(false);
    const [lastFailures, setLastFailures] = useState<BulkFailure[]>([]);

    const visible = typeFilter === 'all' ? inbox : inbox.filter(i => i.docType === typeFilter);
    const picked = inbox.filter(i => selected.has(i.id));
    const allVisibleSelected = visible.length > 0 && visible.every(i => selected.has(i.id));

    const toggle = (id: string) => setSelected(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    const toggleAllVisible = () => setSelected(prev => {
        const next = new Set(prev);
        if (allVisibleSelected) visible.forEach(i => next.delete(i.id)); else visible.forEach(i => next.add(i.id));
        return next;
    });

    // One entry per document type, so the bulk runner doesn't need to know which store call is which.
    const decide = (item: InboxItem, approve: boolean, remarks: string) => {
        const d = decisionFor(approve);
        const r = remarks || undefined;
        switch (item.docType) {
            case ApprovalDocType.Requisition: return store.actOnRequisition(item.id, d, r);
            case ApprovalDocType.PurchaseOrder: return store.actOnPurchaseOrder(item.id, d, r);
            case ApprovalDocType.Transfer: return store.actOnTransfer(item.id, d, r);
            case ApprovalDocType.GatePass: return store.actOnGatePass(item.id, d, r);
            case ApprovalDocType.AmcContract: return store.actOnAmc(item.id, d, r);
            case ApprovalDocType.ServiceTicket: return store.actOnServiceTicket(item.id, d, r);
            case ApprovalDocType.Replacement: return store.actOnReplacement(item.id, d, r);
            case ApprovalDocType.Disposal: return store.actOnDisposal(item.id, d, r);
            case ApprovalDocType.AssetRevaluation: return store.actOnAssetRevaluation(item.id, d, r);
            default: return Promise.resolve({ ok: false, error: `${item.docType} cannot be approved from here.` });
        }
    };

    return (
        <div>
            <ListToolbar title="My approvals" count={summary.count}>
                <Select value={typeFilter} onChange={e => setTypeFilter(e.target.value as 'all' | ApprovalDocType)} className="!w-auto">
                    <option value="all">All document types</option>
                    {summary.byType.map(t => <option key={t.docType} value={t.docType}>{t.docType} ({t.count})</option>)}
                </Select>
                <SecondaryButton disabled={delegatableItems(picked).length === 0} onClick={() => setDelegateOpen(true)} icon={<Icon name="users" className="w-4 h-4" />}>
                    Delegate selected
                </SecondaryButton>
                <SecondaryButton className="!text-red-600 !border-red-200 hover:!bg-red-50" disabled={picked.length === 0} onClick={() => setDecisionModal({ approve: false })} icon={<Icon name="close" className="w-4 h-4" />}>
                    Reject selected
                </SecondaryButton>
                <PrimaryButton disabled={picked.length === 0} onClick={() => setDecisionModal({ approve: true })} icon={<Icon name="check" className="w-4 h-4" />}>
                    Approve selected{picked.length ? ` (${picked.length})` : ''}
                </PrimaryButton>
            </ListToolbar>

            {lastFailures.length > 0 && (
                <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
                    <p className="font-semibold">{lastFailures.length} item{lastFailures.length === 1 ? '' : 's'} could not be processed and {lastFailures.length === 1 ? 'is' : 'are'} still in your list:</p>
                    <ul className="mt-1 list-disc pl-5">
                        {lastFailures.map(f => <li key={f.id}><span className="font-medium">{f.docNo}</span> — {f.error}</li>)}
                    </ul>
                    <button className="mt-2 text-xs underline" onClick={() => setLastFailures([])}>Dismiss</button>
                </div>
            )}

            {inbox.length === 0 ? (
                <EmptyState icon="check" title="You're all caught up" message="Nothing is waiting for your approval right now." />
            ) : (
                <>
                    <p className="text-sm text-text-light mb-3">
                        {summary.count} document{summary.count === 1 ? '' : 's'} worth {formatCurrency(summary.totalAmount)} are waiting for you.
                    </p>
                    <TableCard>
                        <THead columns={['', 'Document', 'Type', 'Details', 'Raised by', 'Your step', 'Value', '']} />
                        <tbody>
                            <tr className="border-b border-border bg-slate-50/60">
                                <Td><input type="checkbox" aria-label="Select all shown" checked={allVisibleSelected} onChange={toggleAllVisible} className="w-4 h-4 rounded border-border text-primary" /></Td>
                                <Td className="text-xs text-text-light" ><span>Select all shown ({visible.length})</span></Td>
                                <Td /><Td /><Td /><Td /><Td /><Td />
                            </tr>
                            {visible.map(item => (
                                <Tr key={item.id}>
                                    <Td><input type="checkbox" aria-label={`Select ${item.docNo}`} checked={selected.has(item.id)} onChange={() => toggle(item.id)} className="w-4 h-4 rounded border-border text-primary" /></Td>
                                    <Td className="font-medium whitespace-nowrap">{item.docNo}</Td>
                                    <Td><Pill label={item.docType} tone="blue" /></Td>
                                    <Td className="max-w-xs truncate" >{item.title}</Td>
                                    <Td>{item.raisedBy || '—'}</Td>
                                    <Td className="whitespace-nowrap">
                                        L{item.level} · {item.stepTitle}
                                        {item.onBehalfOf && <span className="block text-xs text-text-light">for {item.onBehalfOf} (delegated)</span>}
                                    </Td>
                                    <Td className="whitespace-nowrap font-medium">{formatCurrency(item.amount)}</Td>
                                    <Td><LinkButton onClick={() => onNavigate(item.page)}>Open</LinkButton></Td>
                                </Tr>
                            ))}
                        </tbody>
                    </TableCard>
                </>
            )}

            {decisionModal && (
                <BulkDecisionModal
                    approve={decisionModal.approve}
                    items={picked}
                    onClose={() => setDecisionModal(null)}
                    onRun={async (remarks, onProgress) => {
                        const res = await runBulkDecision(picked, item => decide(item, decisionModal.approve, remarks), onProgress);
                        setSelected(prev => { const next = new Set(prev); res.succeeded.forEach(id => next.delete(id)); return next; });
                        setLastFailures(res.failed);
                        const verb = decisionModal.approve ? 'approved' : 'rejected';
                        if (res.succeeded.length) showToast(`${res.succeeded.length} document${res.succeeded.length === 1 ? '' : 's'} ${verb}.`);
                        if (res.failed.length) showToast(`${res.failed.length} could not be ${verb}. See the list above.`, 'error');
                        setDecisionModal(null);
                    }}
                />
            )}

            {delegateOpen && (
                <DelegateModal
                    items={picked}
                    onClose={() => setDelegateOpen(false)}
                    onSave={(toEmployeeId, fromDate, toDate, reason) => {
                        const res = buildDelegation({ state, user: currentUser, items: picked, toEmployeeId, fromDate, toDate, reason, id: uid('del') });
                        if (!res.ok) return res.error;
                        saveDelegation(res.delegation);
                        showToast(res.blocked.length
                            ? `Delegated. ${res.blocked.join(', ')} will still need someone else, because the person you chose raised ${res.blocked.length === 1 ? 'it' : 'them'}.`
                            : 'Authority delegated.');
                        setDelegateOpen(false);
                        return null;
                    }}
                />
            )}
        </div>
    );
};

const BulkDecisionModal: React.FC<{
    approve: boolean;
    items: InboxItem[];
    onClose: () => void;
    onRun: (remarks: string, onProgress: (done: number, total: number) => void) => Promise<void>;
}> = ({ approve, items, onClose, onRun }) => {
    const [remarks, setRemarks] = useState('');
    const [confirmed, setConfirmed] = useState(false);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const total = items.reduce((sum, i) => sum + i.amount, 0);
    const needsRemarks = !approve;
    const canRun = !progress && confirmed && (!needsRemarks || remarks.trim().length > 0);
    const verb = approve ? 'Approve' : 'Reject';

    return (
        <Modal isOpen onClose={progress ? () => { } : onClose} title={`${verb} ${items.length} document${items.length === 1 ? '' : 's'}`}>
            <p className="text-sm text-text-light">Total value {formatCurrency(total)}. Each one is decided separately; any that fail stay in your list.</p>
            <ul className="mt-3 max-h-40 overflow-y-auto rounded-lg border border-border divide-y divide-border text-sm">
                {items.map(i => (
                    <li key={i.id} className="flex justify-between gap-3 px-3 py-1.5">
                        <span className="truncate"><span className="font-medium">{i.docNo}</span> · {i.title}</span>
                        <span className="shrink-0">{formatCurrency(i.amount)}</span>
                    </li>
                ))}
            </ul>
            <Field label={needsRemarks ? 'Reason for rejecting (required)' : 'Remarks (optional)'} className="mt-4">
                <TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} />
            </Field>
            <Checkbox className="mt-3" checked={confirmed} onChange={setConfirmed}
                label={`I have reviewed these ${items.length} item${items.length === 1 ? '' : 's'} and want to ${verb.toLowerCase()} them.`} />
            {progress && <p className="mt-3 text-sm text-text-light">Working… {progress.done} of {progress.total} done.</p>}
            <div className="flex justify-end gap-3 pt-5">
                <SecondaryButton disabled={!!progress} onClick={onClose}>Cancel</SecondaryButton>
                <PrimaryButton disabled={!canRun} onClick={async () => { setProgress({ done: 0, total: items.length }); await onRun(remarks.trim(), (done, t) => setProgress({ done, total: t })); }}>
                    {verb} {items.length}
                </PrimaryButton>
            </div>
        </Modal>
    );
};

const DelegateModal: React.FC<{
    items: InboxItem[];
    onClose: () => void;
    onSave: (toEmployeeId: string, fromDate: string, toDate: string, reason: string) => string | null;
}> = ({ items, onClose, onSave }) => {
    const { state, currentUser } = useAssetStore();
    const [to, setTo] = useState('');
    const [fromDate, setFromDate] = useState(today());
    const [toDate, setToDate] = useState(addDays(today(), 7));
    const [reason, setReason] = useState('');
    const [error, setError] = useState<string | null>(null);
    const own = delegatableItems(items);
    const types = [...new Set(own.map(i => i.docType))];
    const people = state.employees.filter(e => e.id !== currentUser.employeeId && e.status !== 'Exited');

    return (
        <Modal isOpen onClose={onClose} title="Delegate your approvals" wide>
            <p className="text-sm text-text-light">
                The person you choose can approve <span className="font-medium text-text-main">{types.join(', ')}</span> on your behalf between the dates below
                (not only the {own.length} item{own.length === 1 ? '' : 's'} you selected — delegation covers the document type). They still can't approve anything they raised themselves.
                You keep your own authority and can switch it off any time under Delegation of Authority.
            </p>
            <div className="grid grid-cols-2 gap-4 mt-4">
                <Field label="Delegate to" className="col-span-2">
                    <Select value={to} onChange={e => setTo(e.target.value)}>
                        <option value="">Choose a person…</option>
                        {people.map(e => <option key={e.id} value={e.id}>{e.name} — {e.designation}</option>)}
                    </Select>
                </Field>
                <Field label="From"><Input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} /></Field>
                <Field label="Until"><Input type="date" value={toDate} onChange={e => setToDate(e.target.value)} /></Field>
                <Field label="Reason" className="col-span-2"><TextArea rows={2} value={reason} onChange={e => setReason(e.target.value)} /></Field>
            </div>
            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-3 pt-5">
                <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
                <PrimaryButton onClick={() => setError(onSave(to, fromDate, toDate, reason))}>Delegate</PrimaryButton>
            </div>
        </Modal>
    );
};

export default MyApprovals;
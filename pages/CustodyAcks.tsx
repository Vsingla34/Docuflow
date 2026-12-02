import React, { useEffect, useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { CustodyAck, UserRole } from '../types';
import { PageKey } from '../components/layout/nav';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { Modal } from '../components/ui/Overlay';
import { Checkbox, Field, Input, PrimaryButton, SecondaryButton, TextArea, LinkButton, Select } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import Icon from '../components/icons/Icon';
import { useToast } from '../components/ui/Toast';
import SignaturePad from '../components/custody/SignaturePad';
import { assetsNeedingAck, sortAcks, verifyAck } from '../lib/custody';
import { formatDate } from '../lib/format';
import { printCustodyAck } from '../lib/documentPrint';

const TONE: Record<string, 'green' | 'amber' | 'red' | 'gray'> = { Signed: 'green', Pending: 'amber', Declined: 'red', Withdrawn: 'gray' };

/** Employees sign here; admins request, chase and review. */
const CustodyAcks: React.FC<{ onNavigate: (page: PageKey) => void }> = () => {
    const { state, currentUser, companyName, companyLogoUrl, requestCustodyAcks, signCustodyAck, declineCustodyAck, withdrawCustodyAck } = useAssetStore();
    const showToast = useToast();
    const isManager = [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(currentUser.role);
    const myId = currentUser.employeeId;
    const acks = state.custodyAcks || [];
    const mine = useMemo(() => sortAcks(acks.filter(a => a.employeeId === myId)), [acks, myId]);
    const myPending = mine.filter(a => a.status === 'Pending');

    const [tab, setTab] = useState<'mine' | 'all'>(isManager && myPending.length === 0 ? 'all' : 'mine');
    const [statusFilter, setStatusFilter] = useState('all');
    const [signing, setSigning] = useState<CustodyAck | null>(null);
    const [declining, setDeclining] = useState<CustodyAck | null>(null);
    const [withdrawing, setWithdrawing] = useState<CustodyAck | null>(null);
    const [requestOpen, setRequestOpen] = useState(false);

    const needing = useMemo(() => assetsNeedingAck(state), [state]);
    const all = useMemo(() => sortAcks(acks).filter(a => statusFilter === 'all' || a.status === statusFilter), [acks, statusFilter]);
    const rows = tab === 'mine' ? mine : all;

    return (
        <div>
            <ListToolbar title="Custody acknowledgements" count={rows.length}>
                {isManager && (
                    <div className="flex gap-2" role="tablist">
                        {(['mine', 'all'] as const).map(t => (
                            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                                className={`px-4 py-1.5 rounded-full text-sm font-semibold border ${tab === t ? 'bg-primary text-white border-primary' : 'bg-white text-text-light border-border hover:bg-slate-50'}`}>
                                {t === 'mine' ? `For me${myPending.length ? ` (${myPending.length})` : ''}` : 'Everyone'}
                            </button>
                        ))}
                    </div>
                )}
                {tab === 'all' && (
                    <Select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="!w-auto">
                        <option value="all">All statuses</option>
                        {['Pending', 'Signed', 'Declined', 'Withdrawn'].map(s => <option key={s} value={s}>{s}</option>)}
                    </Select>
                )}
                {isManager && (
                    <PrimaryButton disabled={needing.length === 0} onClick={() => setRequestOpen(true)} icon={<Icon name="plus" className="w-4 h-4" />}>
                        Request from {needing.length} custodian{needing.length === 1 ? '' : 's'}
                    </PrimaryButton>
                )}
            </ListToolbar>

            {tab === 'mine' && !myId && (
                <p className="mb-4 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">Your login isn't linked to an employee record, so nothing can be signed in your name. Ask your administrator to link it.</p>
            )}

            {rows.length === 0 ? (
                <EmptyState icon="check" title={tab === 'mine' ? 'Nothing to sign' : 'No acknowledgements yet'} message={tab === 'mine' ? 'When an asset is assigned to you, it will appear here for your signature.' : 'Use "Request" to ask custodians to confirm the assets they hold.'} />
            ) : (
                <TableCard>
                    <THead columns={['No.', 'Asset', ...(tab === 'all' ? ['Employee'] : []), 'Reason', 'Requested', 'Status', 'Signed', '']} />
                    <tbody>
                        {rows.map(a => (
                            <Tr key={a.id}>
                                <Td className="font-mono text-xs whitespace-nowrap">{a.ackNo}</Td>
                                <Td><p className="font-medium">{a.assetTag}</p><p className="text-xs text-text-light">{a.assetName}</p></Td>
                                {tab === 'all' && <Td>{a.employeeName}</Td>}
                                <Td>{a.reason}</Td>
                                <Td className="whitespace-nowrap">{formatDate(a.requestedOn)}</Td>
                                <Td><Pill label={a.status} tone={TONE[a.status]} /></Td>
                                <Td className="whitespace-nowrap">{a.signedOn ? formatDate(a.signedOn) : '—'}</Td>
                                <Td>
                                    <div className="flex gap-3 justify-end whitespace-nowrap">
                                        {a.status === 'Pending' && a.employeeId === myId && <LinkButton onClick={() => setSigning(a)}>Review &amp; sign</LinkButton>}
                                        {a.status === 'Pending' && a.employeeId === myId && <LinkButton onClick={() => setDeclining(a)}>Decline</LinkButton>}
                                        {a.status === 'Pending' && isManager && a.employeeId !== myId && <LinkButton onClick={() => setWithdrawing(a)}>Withdraw</LinkButton>}
                                        {(a.status === 'Signed' || a.status === 'Declined') && <LinkButton onClick={() => printCustodyAck(a, companyName, companyLogoUrl)}>Print</LinkButton>}
                                        {a.status === 'Signed' && <VerifyBadge ack={a} />}
                                    </div>
                                </Td>
                            </Tr>
                        ))}
                    </tbody>
                </TableCard>
            )}

            {signing && (
                <SignModal ack={signing} onClose={() => setSigning(null)}
                    onSign={async (input, remarks) => {
                        const res = await signCustodyAck(signing.id, input, remarks);
                        if (!res.ok) return res.error || 'Could not save your signature.';
                        showToast('Signed. Thank you.');
                        setSigning(null);
                        return null;
                    }} />
            )}

            {declining && (
                <ReasonModal title={`Decline ${declining.assetTag}`} label="Why are you declining?" hint="For example: this asset is not with me, or it is in a different condition." action="Decline" onClose={() => setDeclining(null)}
                    onSubmit={reason => { const r = declineCustodyAck(declining.id, reason); if (r.ok) { showToast('Declined. Your administrator has been told.'); setDeclining(null); } return r.ok ? null : r.error || 'Could not decline.'; }} />
            )}
            {withdrawing && (
                <ReasonModal title={`Withdraw request ${withdrawing.ackNo}`} label="Why are you withdrawing it?" action="Withdraw" onClose={() => setWithdrawing(null)}
                    onSubmit={reason => { const r = withdrawCustodyAck(withdrawing.id, reason); if (r.ok) { showToast('Request withdrawn.'); setWithdrawing(null); } return r.ok ? null : r.error || 'Could not withdraw.'; }} />
            )}

            {requestOpen && (
                <Modal isOpen onClose={() => setRequestOpen(false)} title="Request acknowledgements">
                    <p className="text-sm text-text-light">{needing.length} asset{needing.length === 1 ? ' has' : 's have'} a custodian who hasn't signed for {needing.length === 1 ? 'it' : 'them'} (or declined). Each custodian will see the request under Custody acknowledgements.</p>
                    <ul className="mt-3 max-h-48 overflow-y-auto rounded-lg border border-border divide-y divide-border text-sm">
                        {needing.slice(0, 100).map(a => <li key={a.id} className="px-3 py-1.5 flex justify-between gap-3"><span>{a.assetTag} · {a.name}</span><span className="text-text-light">{state.employees.find(e => e.id === a.custodianId)?.name}</span></li>)}
                    </ul>
                    {needing.length > 100 && <p className="text-xs text-text-light mt-1">…and {needing.length - 100} more.</p>}
                    <div className="flex justify-end gap-3 pt-5">
                        <SecondaryButton onClick={() => setRequestOpen(false)}>Cancel</SecondaryButton>
                        <PrimaryButton onClick={async () => {
                            const res = await requestCustodyAcks(needing.map(a => ({ assetId: a.id, reason: 'Requested' })));
                            showToast(res.ok ? `Requested ${res.created} acknowledgement${res.created === 1 ? '' : 's'}${res.skipped ? `, ${res.skipped} skipped` : ''}.` : res.error || 'Could not request.', res.ok ? 'success' : 'error');
                            if (res.ok) setRequestOpen(false);
                        }}>Send {needing.length} request{needing.length === 1 ? '' : 's'}</PrimaryButton>
                    </div>
                </Modal>
            )}
        </div>
    );
};

const VerifyBadge: React.FC<{ ack: CustodyAck }> = ({ ack }) => {
    const [ok, setOk] = useState<boolean | null>(null);
    useEffect(() => { let live = true; verifyAck(ack).then(v => { if (live) setOk(v); }).catch(() => { if (live) setOk(false); }); return () => { live = false; }; }, [ack]);
    if (ok === null) return null;
    return <span className={`text-xs font-semibold ${ok ? 'text-emerald-600' : 'text-red-600'}`} title={ok ? 'The signed content matches the record check.' : 'The signed content no longer matches the record check.'}>{ok ? '✓ Verified' : '⚠ Altered'}</span>;
};

const SignModal: React.FC<{ ack: CustodyAck; onClose: () => void; onSign: (input: { typedName: string; signatureData: string; confirmed: boolean }, remarks: string) => Promise<string | null> }> = ({ ack, onClose, onSign }) => {
    const [typedName, setTypedName] = useState('');
    const [signatureData, setSignatureData] = useState('');
    const [confirmed, setConfirmed] = useState(false);
    const [remarks, setRemarks] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    return (
        <Modal isOpen onClose={busy ? () => { } : onClose} title={`Acknowledge ${ack.assetTag}`} wide>
            <div className="rounded-lg border border-border bg-slate-50 p-3 text-sm space-y-1">
                <p className="font-semibold">{ack.assetTag} · {ack.assetName}</p>
                <p className="text-text-light">{ack.serialNumber ? `Serial ${ack.serialNumber} · ` : ''}Condition: {ack.conditionAtHandover || '—'} · {ack.reason}{ack.refNo ? ` (${ack.refNo})` : ''}</p>
            </div>
            <p className="mt-3 text-sm">{ack.statement}</p>
            <Checkbox className="mt-3" checked={confirmed} onChange={setConfirmed} label="I have read and agree with the statement above." />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                <div>
                    <Field label="Type your full name" hint={`As on record: ${ack.employeeName}`}><Input value={typedName} onChange={e => setTypedName(e.target.value)} autoComplete="off" /></Field>
                    <Field label="Remarks (optional)" className="mt-3"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="e.g. small scratch on the lid" /></Field>
                </div>
                <Field label="Your signature"><SignaturePad onChange={setSignatureData} /></Field>
            </div>
            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-3 pt-5">
                <SecondaryButton disabled={busy} onClick={onClose}>Cancel</SecondaryButton>
                <PrimaryButton disabled={busy} onClick={async () => { setBusy(true); setError(null); const err = await onSign({ typedName, signatureData, confirmed }, remarks); setBusy(false); if (err) setError(err); }}>
                    {busy ? 'Saving…' : 'Sign'}
                </PrimaryButton>
            </div>
        </Modal>
    );
};

const ReasonModal: React.FC<{ title: string; label: string; hint?: string; action: string; onClose: () => void; onSubmit: (reason: string) => string | null }> = ({ title, label, hint, action, onClose, onSubmit }) => {
    const [reason, setReason] = useState('');
    const [error, setError] = useState<string | null>(null);
    return (
        <Modal isOpen onClose={onClose} title={title}>
            <Field label={label} hint={hint}><TextArea rows={3} value={reason} onChange={e => setReason(e.target.value)} /></Field>
            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-3 pt-5">
                <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
                <PrimaryButton onClick={() => setError(onSubmit(reason))}>{action}</PrimaryButton>
            </div>
        </Modal>
    );
};

export default CustodyAcks;
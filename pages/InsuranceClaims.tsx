import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { DocStatus, InsuranceClaim, InsuranceClaimIncidentType } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { StatusBadge } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
import { availableClaimTransitions, canManageInsuranceClaims } from '../lib/insuranceClaims';

const INCIDENT_TYPES: InsuranceClaimIncidentType[] = ['Damage', 'Theft', 'Fire', 'Natural Calamity', 'Other'];

// A claim's own small lifecycle (lib/insuranceClaims.ts's CLAIM_STATUS_TRANSITIONS) is NOT part
// of this app's DOA approval chain -- see that file's header comment. So, unlike Disposals/
// Requisitions/etc., there's no ApprovalChain component here: just a status dropdown offering
// only the transitions availableClaimTransitions(from) allows, plus the extra fields (settled
// amount/date, rejection reason) that transition requires.
const InsuranceClaims: React.FC = () => {
    const { state, currentUser, fileInsuranceClaim, updateInsuranceClaimStatus } = useAssetStore();
    const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'insuranceClaims') && canManageInsuranceClaims(currentUser.role);
    const showToast = useToast();
    const { insuranceClaims, assets } = state;

    const [statusFilter, setStatusFilter] = useState('all');
    const [selected, setSelected] = useState<InsuranceClaim | null>(null);
    const [newOpen, setNewOpen] = useState(false);

    const filtered = statusFilter === 'all' ? insuranceClaims : insuranceClaims.filter(c => c.status === statusFilter);
    // AUDIT fix D2: see lib/pagination.ts.
    const { pageItems: pagedClaims, ...pager } = usePagination(filtered, { resetKey: statusFilter });
    const selectedLive = selected ? insuranceClaims.find(c => c.id === selected.id) || selected : null;
    const assetOf = (id: string) => assets.find(a => a.id === id);

    return (
        <div>
            <ListToolbar title="Insurance Claims" count={filtered.length}>
                <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(DocStatus).filter(s => insuranceClaims.some(c => c.status === s)).map(s => ({ value: s, label: s }))]} />
                {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Claim</PrimaryButton>}
            </ListToolbar>

            {filtered.length === 0 ? <EmptyState icon="shield" title="No insurance claims" /> : (
                <TableCard>
                    <THead columns={['Claim No.', 'Asset', 'Incident', 'Claimed', 'Settled', 'Status', '']} />
                    <tbody>
                        {pagedClaims.map(c => (
                            <Tr key={c.id} onClick={() => setSelected(c)}>
                                <Td className="font-mono text-xs">{c.claimNo}</Td>
                                <Td>{assetOf(c.assetId)?.assetTag} · {assetOf(c.assetId)?.name}</Td>
                                <Td>{c.incidentType}</Td>
                                <Td>{formatCurrency(c.claimedAmount)}</Td>
                                <Td>{c.settledAmount != null ? formatCurrency(c.settledAmount) : '—'}</Td>
                                <Td><StatusBadge status={c.status} /></Td>
                                <Td><button className="text-primary text-sm font-semibold">View</button></Td>
                            </Tr>
                        ))}
                    </tbody>
                </TableCard>
            )}
            {filtered.length > 0 && (
                <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
            )}

            <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.claimNo || ''} subtitle={selectedLive ? `${assetOf(selectedLive.assetId)?.assetTag || ''} · ${assetOf(selectedLive.assetId)?.name || ''}` : ''}>
                {selectedLive && (
                    <>
                        <StatusBadge status={selectedLive.status} />
                        <p className="text-sm text-text-light">{selectedLive.description}</p>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                            <dt className="text-text-light">Incident Type</dt><dd className="text-right font-medium">{selectedLive.incidentType}</dd>
                            <dt className="text-text-light">Incident Date</dt><dd className="text-right font-medium">{formatDate(selectedLive.incidentDate)}</dd>
                            {selectedLive.policyNo && <><dt className="text-text-light">Policy No.</dt><dd className="text-right font-medium">{selectedLive.policyNo}</dd></>}
                            <dt className="text-text-light">Claimed Amount</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.claimedAmount)}</dd>
                            {selectedLive.insurerName && <><dt className="text-text-light">Insurer</dt><dd className="text-right font-medium">{selectedLive.insurerName}</dd></>}
                            {selectedLive.insurerReference && <><dt className="text-text-light">Insurer Reference</dt><dd className="text-right font-medium">{selectedLive.insurerReference}</dd></>}
                            {selectedLive.settledAmount != null && <><dt className="text-text-light">Settled Amount</dt><dd className="text-right font-medium text-emerald-600">{formatCurrency(selectedLive.settledAmount)}</dd></>}
                            {selectedLive.settledOn && <><dt className="text-text-light">Settled On</dt><dd className="text-right font-medium">{formatDate(selectedLive.settledOn)}</dd></>}
                            {selectedLive.rejectionReason && <><dt className="text-text-light">Rejection Reason</dt><dd className="text-right font-medium text-red-600">{selectedLive.rejectionReason}</dd></>}
                            <dt className="text-text-light">Filed On</dt><dd className="text-right font-medium">{formatDate(selectedLive.filedOn)}</dd>
                        </dl>
                        {canEdit && availableClaimTransitions(selectedLive.status).length > 0 && (
                            <section>
                                <h3 className="text-sm font-semibold mb-2">Update Status</h3>
                                <ClaimStatusForm
                                    claim={selectedLive}
                                    onSubmit={(to, details) => {
                                        const res = updateInsuranceClaimStatus(selectedLive.id, to, details);
                                        if (!res.ok) { showToast(res.error || 'Could not update claim status.', 'error'); return; }
                                        showToast(`Claim moved to ${to}.`);
                                    }}
                                />
                            </section>
                        )}
                    </>
                )}
            </Drawer>

            <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Insurance Claim" wide>
                <NewClaimForm
                    assets={assets}
                    onSubmit={async draft => {
                        const res = await fileInsuranceClaim(draft);
                        if (!res.ok) { showToast(res.error || 'Could not file insurance claim.', 'error'); return; }
                        showToast('Insurance claim filed.');
                        setNewOpen(false);
                    }}
                />
            </Modal>
        </div>
    );
};

const ClaimStatusForm: React.FC<{
    claim: InsuranceClaim;
    onSubmit: (to: DocStatus, details: { settledAmount?: number; settledOn?: string; rejectionReason?: string; insurerReference?: string }) => void;
}> = ({ claim, onSubmit }) => {
    const options = availableClaimTransitions(claim.status);
    const [to, setTo] = useState<DocStatus>(options[0]);
    const [settledAmount, setSettledAmount] = useState('');
    const [settledOn, setSettledOn] = useState(today());
    const [rejectionReason, setRejectionReason] = useState('');
    const [insurerReference, setInsurerReference] = useState(claim.insurerReference || '');

    return (
        <div className="space-y-3">
            <Field label="Move to">
                <Select value={to} onChange={e => setTo(e.target.value as DocStatus)}>
                    {options.map(o => <option key={o} value={o}>{o}</option>)}
                </Select>
            </Field>
            <Field label="Insurer Reference"><Input value={insurerReference} onChange={e => setInsurerReference(e.target.value)} /></Field>
            {to === DocStatus.Settled && (
                <div className="grid grid-cols-2 gap-3">
                    <Field label="Settled Amount" required><Input type="number" value={settledAmount} onChange={e => setSettledAmount(e.target.value)} /></Field>
                    <Field label="Settled On" required><Input type="date" value={settledOn} onChange={e => setSettledOn(e.target.value)} /></Field>
                </div>
            )}
            {to === DocStatus.Rejected && (
                <Field label="Rejection Reason" required><TextArea rows={2} value={rejectionReason} onChange={e => setRejectionReason(e.target.value)} /></Field>
            )}
            <div className="flex justify-end">
                <PrimaryButton
                    icon={<Icon name="check" className="w-4 h-4" />}
                    onClick={() => onSubmit(to, {
                        settledAmount: to === DocStatus.Settled ? Number(settledAmount) : undefined,
                        settledOn: to === DocStatus.Settled ? settledOn : undefined,
                        rejectionReason: to === DocStatus.Rejected ? rejectionReason : undefined,
                        insurerReference: insurerReference || undefined,
                    })}
                >
                    Update Status
                </PrimaryButton>
            </div>
        </div>
    );
};

const NewClaimForm: React.FC<{
    assets: { id: string; assetTag: string; name: string; insurancePolicyNo?: string }[];
    onSubmit: (draft: {
        assetId: string;
        incidentType: InsuranceClaimIncidentType;
        incidentDate: string;
        description: string;
        claimedAmount: number;
        insurerName?: string;
        insurerReference?: string;
    }) => void;
}> = ({ assets, onSubmit }) => {
    const [assetId, setAssetId] = useState(assets[0]?.id || '');
    const [incidentType, setIncidentType] = useState<InsuranceClaimIncidentType>('Damage');
    const [incidentDate, setIncidentDate] = useState(today());
    const [description, setDescription] = useState('');
    const [claimedAmount, setClaimedAmount] = useState('');
    const [insurerName, setInsurerName] = useState('');
    const [insurerReference, setInsurerReference] = useState('');

    const asset = assets.find(a => a.id === assetId);

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
                <Field label="Asset" required>
                    <Select value={assetId} onChange={e => setAssetId(e.target.value)}>
                        {assets.map(a => <option key={a.id} value={a.id}>{a.assetTag} · {a.name}</option>)}
                    </Select>
                </Field>
                <Field label="Policy No.">
                    <Input value={asset?.insurancePolicyNo || 'No policy on record'} disabled readOnly />
                </Field>
                <Field label="Incident Type" required>
                    <Select value={incidentType} onChange={e => setIncidentType(e.target.value as InsuranceClaimIncidentType)}>
                        {INCIDENT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </Select>
                </Field>
                <Field label="Incident Date" required><Input type="date" value={incidentDate} onChange={e => setIncidentDate(e.target.value)} /></Field>
                <Field label="Claimed Amount" required><Input type="number" value={claimedAmount} onChange={e => setClaimedAmount(e.target.value)} /></Field>
                <Field label="Insurer Name"><Input value={insurerName} onChange={e => setInsurerName(e.target.value)} /></Field>
                <Field label="Insurer Reference"><Input value={insurerReference} onChange={e => setInsurerReference(e.target.value)} /></Field>
            </div>
            <Field label="Description" required><TextArea rows={3} value={description} onChange={e => setDescription(e.target.value)} /></Field>
            <div className="flex justify-end">
                <PrimaryButton
                    disabled={!assetId || !description || !(Number(claimedAmount) > 0)}
                    onClick={() => onSubmit({
                        assetId, incidentType, incidentDate, description,
                        claimedAmount: Number(claimedAmount),
                        insurerName: insurerName || undefined,
                        insurerReference: insurerReference || undefined,
                    })}
                >
                    File Claim
                </PrimaryButton>
            </div>
        </div>
    );
};

export default InsuranceClaims;
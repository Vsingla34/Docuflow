import React, { useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { ApprovalDocType, ApprovalStatus, AssetRevaluation, DocStatus, RevaluationType } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { StatusBadge, Pill } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import ApprovalChain from '../components/ui/ApprovalChain';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today } from '../lib/format';
import { computeDepreciation } from '../lib/depreciation';
import { adjustedBookValue, canManageAssetRevaluation } from '../lib/revaluation';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';

const REVALUATION_TYPES: RevaluationType[] = ['Impairment', 'Revaluation'];

const AssetRevaluations: React.FC = () => {
    const {
        state, currentUser, me, createAssetRevaluation, actOnAssetRevaluation, applyAssetRevaluation, hasActiveDoaRules,
    } = useAssetStore();
    const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'assetRevaluations') && canManageAssetRevaluation(currentUser.role);
    const showToast = useToast();
    const { assetRevaluations, assets } = state;

    const [statusFilter, setStatusFilter] = useState('all');
    const [selected, setSelected] = useState<AssetRevaluation | null>(null);
    const [newOpen, setNewOpen] = useState(false);

    const filtered = statusFilter === 'all' ? assetRevaluations : assetRevaluations.filter(r => r.status === statusFilter);
    // AUDIT fix D2: see lib/pagination.ts.
    const { pageItems: pagedRevaluations, ...pager } = usePagination(filtered, { resetKey: statusFilter });
    const selectedLive = selected ? assetRevaluations.find(r => r.id === selected.id) || selected : null;
    const assetOf = (id: string) => assets.find(a => a.id === id);

    return (
        <div>
            <ListToolbar title="Impairment & Revaluation" count={filtered.length}>
                <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(DocStatus).filter(s => assetRevaluations.some(r => r.status === s)).map(s => ({ value: s, label: s }))]} />
                {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Record</PrimaryButton>}
            </ListToolbar>

            {filtered.length === 0 ? <EmptyState icon="alert" title="No impairment or revaluation records" /> : (
                <TableCard>
                    <THead columns={['Ref No.', 'Asset', 'Type', 'Book Value', 'Revised Value', 'Adjustment', 'Status', '']} />
                    <tbody>
                        {pagedRevaluations.map(r => (
                            <Tr key={r.id} onClick={() => setSelected(r)}>
                                <Td className="font-mono text-xs">{r.revaluationNo}</Td>
                                <Td>{assetOf(r.assetId)?.assetTag} · {assetOf(r.assetId)?.name}</Td>
                                <Td><Pill label={r.type} tone={r.type === 'Impairment' ? 'red' : 'green'} /></Td>
                                <Td>{formatCurrency(r.bookValueBefore)}</Td>
                                <Td>{formatCurrency(r.revisedValue)}</Td>
                                <Td className={r.adjustmentAmount < 0 ? 'text-red-600' : 'text-emerald-600'}>{formatCurrency(r.adjustmentAmount)}</Td>
                                <Td><StatusBadge status={r.status} /></Td>
                                <Td><button className="text-primary text-sm font-semibold">View</button></Td>
                            </Tr>
                        ))}
                    </tbody>
                </TableCard>
            )}
            {filtered.length > 0 && (
                <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
            )}

            <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.revaluationNo || ''} subtitle={selectedLive?.type}>
                {selectedLive && (
                    <>
                        <StatusBadge status={selectedLive.status} />
                        <p className="text-sm text-text-light">{selectedLive.reason}</p>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                            <dt className="text-text-light">Asset</dt>
                            <dd className="text-right font-medium">{assetOf(selectedLive.assetId)?.assetTag} · {assetOf(selectedLive.assetId)?.name}</dd>
                            <dt className="text-text-light">Valuation Date</dt><dd className="text-right font-medium">{formatDate(selectedLive.valuationDate)}</dd>
                            <dt className="text-text-light">Book Value Before{selectedLive.status === DocStatus.Completed ? ` (as on ${formatDate(selectedLive.valuationDate)})` : ' (estimate)'}</dt>
                            <dd className="text-right font-medium">{formatCurrency(selectedLive.bookValueBefore)}</dd>
                            <dt className="text-text-light">Revised Value</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.revisedValue)}</dd>
                            <dt className="text-text-light">Adjustment</dt>
                            <dd className={`text-right font-medium ${selectedLive.adjustmentAmount < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{formatCurrency(selectedLive.adjustmentAmount)}</dd>
                            {selectedLive.valuerName && <><dt className="text-text-light">Valuer</dt><dd className="text-right font-medium">{selectedLive.valuerName}</dd></>}
                            {selectedLive.valuerReference && <><dt className="text-text-light">Valuer Reference</dt><dd className="text-right font-medium">{selectedLive.valuerReference}</dd></>}
                            {selectedLive.appliedOn && <><dt className="text-text-light">Applied On</dt><dd className="text-right font-medium">{formatDate(selectedLive.appliedOn)}</dd></>}
                        </dl>
                        <section>
                            <h3 className="text-sm font-semibold mb-2">Approval Chain</h3>
                            <ApprovalChain
                                approvals={selectedLive.approvals}
                                docType={ApprovalDocType.AssetRevaluation}
                                amount={Math.abs(selectedLive.adjustmentAmount)}
                                initiatorId={selectedLive.requestedById}
                                currentUser={currentUser}
                                employees={state.employees}
                                delegations={state.delegations}
                                onDecide={async (decision, remarks) => {
                                    const res = await actOnAssetRevaluation(selectedLive.id, decision, remarks);
                                    if (res.ok) showToast(`${selectedLive.type} ${decision.toLowerCase()}.`, decision === ApprovalStatus.Rejected ? 'error' : 'success');
                                    else showToast(res.error || 'Could not record the decision.', 'error');
                                }}
                            />
                        </section>
                        {canEdit && selectedLive.status === DocStatus.Approved && (
                            <PrimaryButton
                                icon={<Icon name="check" className="w-4 h-4" />}
                                onClick={() => {
                                    const res = applyAssetRevaluation(selectedLive.id);
                                    if (!res.ok) { showToast(res.error || 'Could not apply this adjustment.', 'error'); return; }
                                    showToast(`${selectedLive.type} applied to the asset's carrying value.`);
                                }}
                            >
                                Apply {selectedLive.type}
                            </PrimaryButton>
                        )}
                    </>
                )}
            </Drawer>

            <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Impairment / Revaluation" wide>
                <NewRevaluationForm
                    assets={assets}
                    depreciationRateRules={state.depreciationRateRules}
                    requesterId={me?.id || currentUser.id}
                    onSubmit={async draft => {
                        // AUDIT fix GOV-01 — see the matching guard in pages/Disposals.tsx. An impairment or
                        // revaluation adjusts an asset's carrying value with zero sign-off if the DOA band
                        // for it was never configured, same reasoning as Disposal's own guard.
                        if (!hasActiveDoaRules(ApprovalDocType.AssetRevaluation)) {
                            showToast('No DOA approval rules exist for Impairment & Revaluation yet. Ask your Superadmin to configure Governance → DOA Rules before this can be submitted.', 'error');
                            return;
                        }
                        const res = await createAssetRevaluation(draft);
                        if (!res.ok) { showToast(res.error || 'Could not submit this record.', 'error'); return; }
                        showToast(`${draft.type} filed.`);
                        setNewOpen(false);
                    }}
                />
            </Modal>
        </div>
    );
};

const NewRevaluationForm: React.FC<{
    assets: { id: string; assetTag: string; name: string }[];
    depreciationRateRules: Parameters<typeof computeDepreciation>[2];
    requesterId: string;
    onSubmit: (draft: Omit<AssetRevaluation, 'id' | 'revaluationNo' | 'status' | 'approvals' | 'adjustmentAmount' | 'appliedOn'>) => void;
}> = ({ assets, depreciationRateRules, requesterId, onSubmit }) => {
    const { state } = useAssetStore();
    const [assetId, setAssetId] = useState(assets[0]?.id || '');
    const [type, setType] = useState<RevaluationType>('Impairment');
    const [valuationDate, setValuationDate] = useState(today());
    const [reason, setReason] = useState('');
    const [revisedValue, setRevisedValue] = useState('');
    const [valuerName, setValuerName] = useState('');
    const [valuerReference, setValuerReference] = useState('');

    const asset = state.assets.find(a => a.id === assetId);
    const bookValueBefore = useMemo(() => {
        if (!asset) return 0;
        return adjustedBookValue(
            computeDepreciation(asset, valuationDate, depreciationRateRules).netBookValue,
            asset.carryingValueAdjustment,
        );
    }, [asset, valuationDate, depreciationRateRules]);
    const revisedValueNum = Number(revisedValue) || 0;
    const adjustmentAmount = revisedValueNum - bookValueBefore;
    const invalid = !assetId || !reason || !revisedValue
        || (type === 'Impairment' && revisedValueNum >= bookValueBefore)
        || revisedValueNum === bookValueBefore
        || revisedValueNum < 0;

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
                <Field label="Asset" required>
                    <Select value={assetId} onChange={e => setAssetId(e.target.value)}>
                        {assets.map(a => <option key={a.id} value={a.id}>{a.assetTag} · {a.name}</option>)}
                    </Select>
                </Field>
                <Field label="Type" required>
                    <Select value={type} onChange={e => setType(e.target.value as RevaluationType)}>
                        {REVALUATION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </Select>
                </Field>
                <Field label="Valuation Date" required><Input type="date" value={valuationDate} onChange={e => setValuationDate(e.target.value)} /></Field>
                <Field label="Current Book Value" hint="Computed automatically as of the valuation date; includes any earlier applied adjustment.">
                    <Input value={formatCurrency(bookValueBefore)} disabled readOnly />
                </Field>
                <Field label="Revised Value" required><Input type="number" value={revisedValue} onChange={e => setRevisedValue(e.target.value)} /></Field>
                <Field label="Valuer Name"><Input value={valuerName} onChange={e => setValuerName(e.target.value)} /></Field>
                <Field label="Valuer Reference"><Input value={valuerReference} onChange={e => setValuerReference(e.target.value)} /></Field>
            </div>
            <Field label="Reason / Basis" required><TextArea rows={3} value={reason} onChange={e => setReason(e.target.value)} /></Field>
            {type === 'Impairment' && revisedValueNum >= bookValueBefore && revisedValue && (
                <p className="text-sm text-red-600">An impairment must bring the carrying value down below {formatCurrency(bookValueBefore)} — file a Revaluation instead if the value is going up.</p>
            )}
            <div className="flex justify-between items-center pt-2 border-t border-border">
                <p className={`text-sm font-semibold ${adjustmentAmount < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                    Adjustment: {formatCurrency(adjustmentAmount)}
                </p>
                <PrimaryButton
                    disabled={invalid}
                    onClick={() => onSubmit({
                        assetId, type, valuationDate, reason, bookValueBefore, revisedValue: revisedValueNum,
                        valuerName: valuerName || undefined, valuerReference: valuerReference || undefined,
                        requestedById: requesterId, requestedOn: today(),
                    })}
                >
                    Submit
                </PrimaryButton>
            </div>
        </div>
    );
};

export default AssetRevaluations;
import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { ApprovalDocType, ApprovalStatus, AssetStatus, Disposal, DisposalLine, DisposalMode, DocStatus } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { StatusBadge } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import ApprovalChain from '../components/ui/ApprovalChain';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today } from '../lib/format';
import { computeDepreciation } from '../lib/depreciation';
import { defaultTaxCode, findTaxCode } from '../lib/gst';
import { saleTaxAmount } from '../lib/disposal';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
// AUDIT fix C1 ("One asset in several open documents"): hide an asset already claimed by an
// open transfer/gate pass/disposal/replacement from this picker, instead of only finding out
// at submit time (createDisposal's matching guard in store/AssetStore.tsx).
import { isAssetLocked } from '../lib/assetLock';

const DISPOSABLE = [AssetStatus.AwaitingDisposal, AssetStatus.InStore, AssetStatus.UnderRepair, AssetStatus.Retired];

// AUDIT fix B6 ("...there is no GST on sale..."): GST on disposal only applies where there's
// actual sale consideration changing hands -- scrapping, donating, writing off or losing an
// asset has no buyer and no invoice to tax.
const TAXABLE_DISPOSAL_MODES = [DisposalMode.Sale, DisposalMode.Buyback, DisposalMode.TradeIn];

const Disposals: React.FC = () => {
  const { state, currentUser, me, createDisposal, actOnDisposal, completeDisposal, hasActiveDoaRules } = useAssetStore();
  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'disposals');
  const showToast = useToast();
  const { disposals, assets } = state;

  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<Disposal | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);

  const filtered = statusFilter === 'all' ? disposals : disposals.filter(d => d.status === statusFilter);
  // AUDIT fix D2: see lib/pagination.ts.
  const { pageItems: pagedDisposals, ...pager } = usePagination(filtered, { resetKey: statusFilter });
  const selectedLive = selected ? disposals.find(d => d.id === selected.id) || selected : null;
  const assetOf = (id: string) => assets.find(a => a.id === id);

  return (
    <div>
      <ListToolbar title="Disposal & Sale" count={filtered.length}>
        <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(DocStatus).filter(s => disposals.some(d => d.status === s)).map(s => ({ value: s, label: s }))]} />
        {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Disposal</PrimaryButton>}
      </ListToolbar>

      {filtered.length === 0 ? <EmptyState icon="trash" title="No disposal records" /> : (
        <TableCard>
          <THead columns={['Disposal No.', 'Mode', 'Assets', 'Book Value', 'Realised', 'Gain/Loss', 'Status', '']} />
          <tbody>
            {pagedDisposals.map(d => (
              <Tr key={d.id} onClick={() => setSelected(d)}>
                <Td className="font-mono text-xs">{d.disposalNo}</Td>
                <Td>{d.mode}</Td>
                <Td>{d.lines.length}</Td>
                <Td>{formatCurrency(d.totalBookValue)}</Td>
                <Td>{formatCurrency(d.totalRealisedValue)}</Td>
                <Td className={d.gainLoss < 0 ? 'text-red-600' : 'text-emerald-600'}>{formatCurrency(d.gainLoss)}</Td>
                <Td><StatusBadge status={d.status} /></Td>
                <Td><button className="text-primary text-sm font-semibold">View</button></Td>
              </Tr>
            ))}
          </tbody>
        </TableCard>
      )}
      {filtered.length > 0 && (
        <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      )}

      <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.disposalNo || ''} subtitle={selectedLive?.mode}>
        {selectedLive && (
          <>
            <StatusBadge status={selectedLive.status} />
            <p className="text-sm text-text-light">{selectedLive.reason}</p>
            <section>
              <h3 className="text-sm font-semibold mb-2">Assets</h3>
              <div className="space-y-1.5">
                {selectedLive.lines.map((l: DisposalLine) => (
                  <div key={l.assetId} className="border border-border rounded-lg px-3 py-2 text-sm flex justify-between">
                    <span className="font-mono text-xs">{assetOf(l.assetId)?.assetTag} · {assetOf(l.assetId)?.name}</span>
                    <span>
                      Book {formatCurrency(l.bookValue)} → Realised {formatCurrency(l.realisedValue)}
                      {!!l.taxAmount && ` + GST ${formatCurrency(l.taxAmount)}`}
                      {selectedLive.status === DocStatus.Completed && (
                        assetOf(l.assetId)?.disposal?.itcReversal !== undefined
                          ? ` · GST credit to reverse ${formatCurrency(assetOf(l.assetId)!.disposal!.itcReversal!)}`
                          : ' · GST credit availed not recorded'
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </section>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {/* AUDIT fix B6: once completed, these three are the actual derecognition entry as
                  of disposalDate (recomputed on completion, not the request-time estimate) --
                  shown only once set, since an open request hasn't derecognised anything yet. */}
              {selectedLive.totalGrossCost != null && (
                <><dt className="text-text-light">Gross Cost</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.totalGrossCost)}</dd></>
              )}
              {selectedLive.totalAccumulatedDepreciation != null && (
                <><dt className="text-text-light">Accumulated Depreciation</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.totalAccumulatedDepreciation)}</dd></>
              )}
              <dt className="text-text-light">Total Book Value{selectedLive.status === DocStatus.Completed ? ` (as on ${formatDate(selectedLive.disposalDate!)})` : ' (estimate)'}</dt>
              <dd className="text-right font-medium">{formatCurrency(selectedLive.totalBookValue)}</dd>
              <dt className="text-text-light">Total Realised</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.totalRealisedValue)}</dd>
              {!!selectedLive.totalTaxAmount && (
                <>
                  <dt className="text-text-light">GST on Sale</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.totalTaxAmount)}</dd>
                  <dt className="text-text-light">Total Invoice Value</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.totalRealisedValue + selectedLive.totalTaxAmount)}</dd>
                </>
              )}
              <dt className="text-text-light">Gain / (Loss)</dt><dd className={`text-right font-medium ${selectedLive.gainLoss < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{formatCurrency(selectedLive.gainLoss)}</dd>
              {selectedLive.status === DocStatus.Completed && (
                <>
                  <dt className="text-text-light">GST credit to reverse (s.18(6))</dt>
                  <dd className="text-right font-medium">{formatCurrency(selectedLive.lines.reduce((t: number, l: DisposalLine) => t + (assetOf(l.assetId)?.disposal?.itcReversal ?? 0), 0))}</dd>
                </>
              )}
              {selectedLive.buyerName && <><dt className="text-text-light">Buyer</dt><dd className="text-right font-medium">{selectedLive.buyerName}</dd></>}
              {selectedLive.disposalDate && <><dt className="text-text-light">Disposal Date</dt><dd className="text-right font-medium">{formatDate(selectedLive.disposalDate)}</dd></>}
              {selectedLive.gatePassNo && <><dt className="text-text-light">Gate Pass</dt><dd className="text-right font-medium">{selectedLive.gatePassNo}</dd></>}
            </dl>
            <section>
              <h3 className="text-sm font-semibold mb-2">Approval Chain</h3>
              <ApprovalChain
                approvals={selectedLive.approvals}
                docType={ApprovalDocType.Disposal}
                amount={selectedLive.totalRealisedValue}
                initiatorId={selectedLive.requestedById}
                currentUser={currentUser}
                employees={state.employees}
                delegations={state.delegations}
                onDecide={async (decision, remarks) => {
                  const res = await actOnDisposal(selectedLive.id, decision, remarks);
                  if (res.ok) showToast(`Disposal ${decision.toLowerCase()}.`, decision === ApprovalStatus.Rejected ? 'error' : 'success');
                  else showToast(res.error || 'Could not record the decision.', 'error');
                }}
              />
            </section>
            {selectedLive.status === DocStatus.Approved && (
              <PrimaryButton icon={<Icon name="check" className="w-4 h-4" />} onClick={() => setCompleteOpen(true)}>Complete Disposal</PrimaryButton>
            )}
          </>
        )}
      </Drawer>

      <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Disposal" wide>
        <NewDisposalForm
          assets={assets.filter(a => DISPOSABLE.includes(a.status) && !isAssetLocked(a.id, state))}
          requesterId={me?.id || currentUser.id}
          onSubmit={async draft => {
            // AUDIT fix GOV-01 — see the matching guard in pages/Requisitions.tsx. Disposal is
            // an irreversible, value-destroying transaction, so this check matters even more
            // here than on a Requisition: without it, any user who can reach this form can
            // dispose of any asset with zero sign-off if the Disposal DOA band was never set up.
            if (!hasActiveDoaRules(ApprovalDocType.Disposal)) {
              showToast('No DOA approval rules exist for Disposals yet. Ask your Superadmin to configure Governance → DOA Rules before this can be submitted.', 'error');
              return;
            }
            try {
              await createDisposal(draft);
              showToast('Disposal request submitted.');
              setNewOpen(false);
            } catch (e) {
              showToast(e instanceof Error ? e.message : 'Could not submit disposal request.', 'error');
            }
          }}
        />
      </Modal>

      {selectedLive && (
        <Modal isOpen={completeOpen} onClose={() => setCompleteOpen(false)} title="Complete Disposal">
          <CompleteDisposalForm onSubmit={(date, invoiceNo) => { const res = completeDisposal(selectedLive.id, date, invoiceNo); if (!res.ok) { showToast(res.error || 'Could not complete disposal.', 'error'); return; } showToast('Disposal completed.'); setCompleteOpen(false); }} />
        </Modal>
      )}
    </div>
  );
};

const NewDisposalForm: React.FC<{
  assets: { id: string; assetTag: string; name: string; purchaseCost: number }[];
  requesterId: string;
  onSubmit: (draft: Omit<Disposal, 'id' | 'disposalNo' | 'status' | 'approvals'>) => void;
}> = ({ assets, requesterId, onSubmit }) => {
  const { state } = useAssetStore();
  const [mode, setMode] = useState<DisposalMode>(DisposalMode.Sale);
  const [reason, setReason] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [buyerContact, setBuyerContact] = useState('');
  const [lineState, setLineState] = useState<Record<string, number>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // AUDIT fix B6: GST on the sale consideration, picked from the same Tax Code Master GRNs use
  // (B2) rather than the "no GST on sale" gap the report flagged. Only meaningful for a mode with
  // actual sale consideration -- see TAXABLE_DISPOSAL_MODES.
  const taxable = TAXABLE_DISPOSAL_MODES.includes(mode);
  const [taxCodeId, setTaxCodeId] = useState<string>(defaultTaxCode(state.taxCodes)?.id || '');
  const taxCode = taxable ? findTaxCode(state.taxCodes, taxCodeId) : undefined;

  const toggle = (id: string) => setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  const bookValueOf = (id: string) => {
    const asset = state.assets.find(a => a.id === id);
    return asset ? computeDepreciation(asset, undefined, state.depreciationRateRules).netBookValue : 0;
  };
  const realisedOf = (id: string) => lineState[id] || 0;
  const taxOf = (id: string) => saleTaxAmount(realisedOf(id), taxCode);
  const totalBookValue = selectedIds.reduce((t, id) => t + bookValueOf(id), 0);
  const totalRealisedValue = selectedIds.reduce((t, id) => t + realisedOf(id), 0);
  const totalTaxAmount = selectedIds.reduce((t, id) => t + taxOf(id), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Disposal Mode"><Select value={mode} onChange={e => setMode(e.target.value as DisposalMode)}>{Object.values(DisposalMode).map(m => <option key={m} value={m}>{m}</option>)}</Select></Field>
        {mode === DisposalMode.Sale && (
          <>
            <Field label="Buyer Name"><Input value={buyerName} onChange={e => setBuyerName(e.target.value)} /></Field>
            <Field label="Buyer Contact"><Input value={buyerContact} onChange={e => setBuyerContact(e.target.value)} /></Field>
          </>
        )}
        {taxable && (
          <Field label="GST on Sale">
            <Select value={taxCodeId} onChange={e => setTaxCodeId(e.target.value)}>
              <option value="">No GST (0%)</option>
              {state.taxCodes.filter(t => t.active).map(t => <option key={t.id} value={t.id}>{t.code} ({t.ratePercent}%)</option>)}
            </Select>
          </Field>
        )}
      </div>
      <Field label="Reason" required><TextArea rows={2} value={reason} onChange={e => setReason(e.target.value)} /></Field>
      <Field label={`Select Assets (${selectedIds.length} selected)`} required>
        <div className="border border-border rounded-lg max-h-64 overflow-y-auto divide-y divide-border">
          {assets.map(a => (
            <div key={a.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <input type="checkbox" checked={selectedIds.includes(a.id)} onChange={() => toggle(a.id)} className="rounded border-border text-primary" />
              <span className="font-mono text-xs text-text-light">{a.assetTag}</span>
              <span className="flex-1">{a.name}</span>
              <span className="text-xs text-text-light">Book: {formatCurrency(bookValueOf(a.id))}</span>
              {selectedIds.includes(a.id) && (
                <input
                  type="number" placeholder="Realised value" value={lineState[a.id] || 0}
                  onChange={e => setLineState(prev => ({ ...prev, [a.id]: Number(e.target.value) }))}
                  className="w-28 px-2 py-1 border border-border rounded text-xs"
                />
              )}
            </div>
          ))}
        </div>
      </Field>
      <div className="flex justify-between items-center pt-2 border-t border-border">
        <div className="text-sm font-semibold">
          <p>Book {formatCurrency(totalBookValue)} → Realised {formatCurrency(totalRealisedValue)}{!!totalTaxAmount && ` + GST ${formatCurrency(totalTaxAmount)}`}</p>
          <p className="text-xs font-normal text-text-light">
            Book value shown here is today's estimate — it's recomputed as of the actual disposal date when this is completed.
          </p>
        </div>
        <PrimaryButton
          disabled={selectedIds.length === 0 || !reason}
          onClick={() => onSubmit({
            mode, reason, requestedById: requesterId, requestedOn: today(), buyerName: buyerName || undefined, buyerContact: buyerContact || undefined,
            taxCodeId: taxCode ? taxCode.id : undefined,
            lines: selectedIds.map(id => ({
              assetId: id, bookValue: bookValueOf(id), realisedValue: realisedOf(id),
              taxAmount: taxOf(id) || undefined,
            })),
            totalBookValue, totalRealisedValue, totalTaxAmount: totalTaxAmount || undefined,
            gainLoss: totalRealisedValue - totalBookValue,
          })}
        >
          Submit Disposal
        </PrimaryButton>
      </div>
    </div>
  );
};

const CompleteDisposalForm: React.FC<{ onSubmit: (date: string, invoiceNo?: string) => void }> = ({ onSubmit }) => {
  const [date, setDate] = useState(today());
  const [invoiceNo, setInvoiceNo] = useState('');
  return (
    <div className="space-y-4">
      <Field label="Disposal Date" required><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="Invoice / Receipt No."><Input value={invoiceNo} onChange={e => setInvoiceNo(e.target.value)} /></Field>
      <div className="flex justify-end"><PrimaryButton onClick={() => onSubmit(date, invoiceNo || undefined)}>Complete Disposal</PrimaryButton></div>
    </div>
  );
};

export default Disposals;
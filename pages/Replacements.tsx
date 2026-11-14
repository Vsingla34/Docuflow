import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { ApprovalDocType, ApprovalStatus, AssetStatus, DocStatus, Replacement, ReplacementReason } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { StatusBadge } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import ApprovalChain from '../components/ui/ApprovalChain';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
// AUDIT fix C1 ("One asset in several open documents"): hide an asset already claimed by an
// open transfer/gate pass/disposal/replacement from this picker, instead of only finding out
// at submit time (createReplacement's matching guard in store/AssetStore.tsx).
import { isAssetLocked } from '../lib/assetLock';

const Replacements: React.FC = () => {
  const { state, currentUser, me, createReplacement, actOnReplacement, completeReplacement, hasActiveDoaRules } = useAssetStore();
  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'replacements');
  const showToast = useToast();
  const { replacements, assets, categories } = state;

  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<Replacement | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);

  const filtered = statusFilter === 'all' ? replacements : replacements.filter(r => r.status === statusFilter);
  // AUDIT fix D2: see lib/pagination.ts.
  const { pageItems: pagedReplacements, ...pager } = usePagination(filtered, { resetKey: statusFilter });
  const selectedLive = selected ? replacements.find(r => r.id === selected.id) || selected : null;
  const assetOf = (id: string) => assets.find(a => a.id === id);

  return (
    <div>
      <ListToolbar title="Asset Replacements" count={filtered.length}>
        <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(DocStatus).filter(s => replacements.some(r => r.status === s)).map(s => ({ value: s, label: s }))]} />
        {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Replacement</PrimaryButton>}
      </ListToolbar>

      {filtered.length === 0 ? <EmptyState icon="swap" title="No replacement requests" /> : (
        <TableCard>
          <THead columns={['Replacement No.', 'Old Asset', 'Reason', 'Est. Cost', 'New Asset', 'Status', '']} />
          <tbody>
            {pagedReplacements.map(r => (
              <Tr key={r.id} onClick={() => setSelected(r)}>
                <Td className="font-mono text-xs">{r.replacementNo}</Td>
                <Td className="font-mono text-xs">{assetOf(r.oldAssetId)?.assetTag}</Td>
                <Td>{r.reason}</Td>
                <Td>{formatCurrency(r.estimatedCost)}</Td>
                <Td className="font-mono text-xs">{r.newAssetId ? assetOf(r.newAssetId)?.assetTag : `— (${r.newAssetSource})`}</Td>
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

      <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.replacementNo || ''} subtitle={selectedLive ? assetOf(selectedLive.oldAssetId)?.name : ''}>
        {selectedLive && (
          <>
            <StatusBadge status={selectedLive.status} />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-text-light">Old Asset</dt><dd className="text-right font-medium">{assetOf(selectedLive.oldAssetId)?.assetTag}</dd>
              <dt className="text-text-light">Reason</dt><dd className="text-right font-medium">{selectedLive.reason}</dd>
              <dt className="text-text-light">New Asset Source</dt><dd className="text-right font-medium">{selectedLive.newAssetSource}</dd>
              <dt className="text-text-light">Old Asset Disposition</dt><dd className="text-right font-medium">{selectedLive.oldAssetDisposition}</dd>
              <dt className="text-text-light">Estimated Cost</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.estimatedCost)}</dd>
              {selectedLive.ticketNo && <><dt className="text-text-light">Source Ticket</dt><dd className="text-right font-medium">{selectedLive.ticketNo}</dd></>}
              {selectedLive.newAssetId && <><dt className="text-text-light">New Asset</dt><dd className="text-right font-medium">{assetOf(selectedLive.newAssetId)?.assetTag}</dd></>}
              {/* AUDIT fix C4: the disposal auto-created on completion to actually derecognise
                  the old asset, and the realised value / vendor credit captured for it. */}
              {selectedLive.linkedDisposalNo && <><dt className="text-text-light">Linked Disposal</dt><dd className="text-right font-medium">{selectedLive.linkedDisposalNo}</dd></>}
              {selectedLive.realisedValue != null && <><dt className="text-text-light">Realised Value</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.realisedValue)}</dd></>}
            </dl>
            {selectedLive.remarks && <p className="text-sm text-text-light italic">{selectedLive.remarks}</p>}
            <section>
              <h3 className="text-sm font-semibold mb-2">Approval Chain</h3>
              <ApprovalChain
                approvals={selectedLive.approvals}
                docType={ApprovalDocType.Replacement}
                amount={selectedLive.estimatedCost}
                initiatorId={selectedLive.requestedById}
                currentUser={currentUser}
                employees={state.employees}
                delegations={state.delegations}
                onDecide={async (decision, remarks) => {
                  const res = await actOnReplacement(selectedLive.id, decision, remarks);
                  if (res.ok) showToast(`Replacement ${decision.toLowerCase()}.`, decision === ApprovalStatus.Rejected ? 'error' : 'success');
                  else showToast(res.error || 'Could not record the decision.', 'error');
                }}
              />
            </section>
            {selectedLive.status === DocStatus.Approved && (
              <PrimaryButton icon={<Icon name="check" className="w-4 h-4" />} onClick={() => setCompleteOpen(true)}>Complete Replacement</PrimaryButton>
            )}
          </>
        )}
      </Drawer>

      <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Replacement Request" wide>
        <NewReplacementForm
          assets={assets.filter(a => a.status !== AssetStatus.Sold && a.status !== AssetStatus.Scrapped && a.status !== AssetStatus.WrittenOff && !isAssetLocked(a.id, state))}
          requesterId={me?.id || currentUser.id}
          onSubmit={async draft => {
            // AUDIT fix GOV-01 (extended to Replacements): see Requisitions/PurchaseOrders for
            // the original fix — a document type with zero configured DOA rules would otherwise
            // auto-approve silently regardless of value.
            if (!hasActiveDoaRules(ApprovalDocType.Replacement)) {
              showToast('No DOA approval rules exist for Replacements yet. Ask your Superadmin to configure Governance → DOA Rules before this can be submitted.', 'error');
              return;
            }
            try {
              await createReplacement(draft);
              showToast('Replacement request submitted.');
              setNewOpen(false);
            } catch (e) {
              showToast(e instanceof Error ? e.message : 'Could not submit replacement request.', 'error');
            }
          }}
        />
      </Modal>

      {selectedLive && (
        <Modal isOpen={completeOpen} onClose={() => setCompleteOpen(false)} title="Complete Replacement">
          <CompleteForm
            candidates={assets.filter(a => a.status === AssetStatus.InStore && a.categoryId === assetOf(selectedLive.oldAssetId)?.categoryId && !isAssetLocked(a.id, state))}
            source={selectedLive.newAssetSource}
            disposition={selectedLive.oldAssetDisposition}
            onSubmit={async (newAssetId, realisedValue) => {
              const res = await completeReplacement(selectedLive.id, newAssetId, realisedValue);
              if (!res.ok) { showToast(res.error || 'Could not complete replacement.', 'error'); return; }
              showToast('Replacement completed.');
              setCompleteOpen(false);
            }}
          />
        </Modal>
      )}
    </div>
  );
};

const NewReplacementForm: React.FC<{
  assets: { id: string; assetTag: string; name: string; categoryId: string }[];
  requesterId: string;
  onSubmit: (draft: Omit<Replacement, 'id' | 'replacementNo' | 'status' | 'approvals'>) => void;
}> = ({ assets, requesterId, onSubmit }) => {
  const [oldAssetId, setOldAssetId] = useState(assets[0]?.id || '');
  const [reason, setReason] = useState<ReplacementReason>(ReplacementReason.BeyondRepair);
  const [newAssetSource, setNewAssetSource] = useState<Replacement['newAssetSource']>('From Store');
  const [oldAssetDisposition, setOldAssetDisposition] = useState<Replacement['oldAssetDisposition']>('Scrap');
  const [estimatedCost, setEstimatedCost] = useState(0);
  const [remarks, setRemarks] = useState('');

  return (
    <div className="space-y-4">
      <Field label="Asset to Replace" required><Select value={oldAssetId} onChange={e => setOldAssetId(e.target.value)}>{assets.map(a => <option key={a.id} value={a.id}>{a.assetTag} · {a.name}</option>)}</Select></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Reason"><Select value={reason} onChange={e => setReason(e.target.value as ReplacementReason)}>{Object.values(ReplacementReason).map(r => <option key={r} value={r}>{r}</option>)}</Select></Field>
        <Field label="New Asset Source"><Select value={newAssetSource} onChange={e => setNewAssetSource(e.target.value as any)}><option>From Store</option><option>New Purchase</option><option>Vendor Buyback</option><option>Vendor Warranty</option></Select></Field>
        <Field label="Old Asset Disposition"><Select value={oldAssetDisposition} onChange={e => setOldAssetDisposition(e.target.value as any)}><option>Return to Store</option><option>Scrap</option><option>Sell</option><option>Return to Vendor</option><option>Write-Off (Lost/Stolen)</option></Select></Field>
        <Field label="Estimated Cost (₹)"><Input type="number" min={0} value={estimatedCost} onChange={e => setEstimatedCost(Number(e.target.value))} /></Field>
      </div>
      <Field label="Remarks"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      <div className="flex justify-end">
        <PrimaryButton disabled={!oldAssetId} onClick={() => onSubmit({ oldAssetId, reason, newAssetSource, requestedById: requesterId, requestedOn: today(), oldAssetDisposition, estimatedCost, remarks: remarks || undefined })}>
          Submit Request
        </PrimaryButton>
      </div>
    </div>
  );
};

// AUDIT fix C4 ("Replacement does not derecognise the old asset"): completing a replacement now
// auto-creates a linked, already-Completed Disposal for every disposition except "Return to
// Store" (see completeReplacement in store/AssetStore.tsx) -- so a Sell or Return to Vendor
// needs the realised value / vendor credit captured right here, the same way a normal Disposal
// captures its sale consideration. Scrap and Write-Off always derecognise at ₹0 (no
// consideration), so no input is shown for them.
const REALISED_VALUE_DISPOSITIONS: Replacement['oldAssetDisposition'][] = ['Sell', 'Return to Vendor'];

const CompleteForm: React.FC<{
  candidates: { id: string; assetTag: string; name: string }[];
  source: string;
  disposition: Replacement['oldAssetDisposition'];
  onSubmit: (newAssetId: string | undefined, realisedValue: number) => void;
}> = ({ candidates, source, disposition, onSubmit }) => {
  const [newAssetId, setNewAssetId] = useState(candidates[0]?.id || '');
  const [realisedValue, setRealisedValue] = useState(0);
  const needsRealisedValue = REALISED_VALUE_DISPOSITIONS.includes(disposition);

  return (
    <div className="space-y-4">
      {source === 'From Store' ? (
        candidates.length === 0 ? (
          <p className="text-sm text-text-light">No matching spare assets in store. You can still complete this and link the new asset later once purchased.</p>
        ) : (
          <Field label="Pick Replacement Asset from Store"><Select value={newAssetId} onChange={e => setNewAssetId(e.target.value)}>{candidates.map(a => <option key={a.id} value={a.id}>{a.assetTag} · {a.name}</option>)}</Select></Field>
        )
      ) : (
        <p className="text-sm text-text-light">Source is "{source}" — record the new asset via GRN/purchase, then link it here once available.</p>
      )}
      {needsRealisedValue && (
        <Field
          label={disposition === 'Return to Vendor' ? 'Vendor Credit (₹)' : 'Sale Value (₹)'}
          hint="Recorded as the realised value on the linked disposal this creates."
        >
          <Input type="number" min={0} value={realisedValue} onChange={e => setRealisedValue(Number(e.target.value))} />
        </Field>
      )}
      {disposition !== 'Return to Store' && disposition !== 'Sell' && disposition !== 'Return to Vendor' && (
        <p className="text-xs text-text-light">This will auto-create a linked disposal (no sale consideration for {disposition}).</p>
      )}
      <div className="flex justify-end">
        <PrimaryButton onClick={() => onSubmit(source === 'From Store' && newAssetId ? newAssetId : undefined, needsRealisedValue ? realisedValue : 0)}>Complete Replacement</PrimaryButton>
      </div>
    </div>
  );
};

export default Replacements;
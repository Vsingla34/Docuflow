import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { AmcContract, AmcType, ApprovalDocType, ApprovalStatus, DocStatus, PaymentFrequency } from '../types';
import { allocateAmcCostPerAsset, allocateAmcCostPerCostCentre } from '../lib/amcAllocation';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { Pill, StatusBadge } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, Checkbox, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import ApprovalChain from '../components/ui/ApprovalChain';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, daysFromToday, today } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';

const Amc: React.FC = () => {
  const { state, currentUser, me, createAmcContract, actOnAmc, logAmcVisit, renewAmcContract, setAmcAutoRenew, hasActiveDoaRules } = useAssetStore();
  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'amc');
  const showToast = useToast();
  const { amcContracts, assets, vendors, departments } = state;

  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<AmcContract | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [visitOpen, setVisitOpen] = useState(false);
  const [renewOpen, setRenewOpen] = useState(false);

  const filtered = statusFilter === 'all' ? amcContracts : amcContracts.filter(c => c.status === statusFilter);
  // AUDIT fix D2: see lib/pagination.ts.
  const { pageItems: pagedContracts, ...pager } = usePagination(filtered, { resetKey: statusFilter });
  const selectedLive = selected ? amcContracts.find(c => c.id === selected.id) || selected : null;
  const vendorName = (id: string) => vendors.find(v => v.id === id)?.name || '—';

  return (
    <div>
      <ListToolbar title="AMC Contracts" count={filtered.length}>
        <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(DocStatus).filter(s => amcContracts.some(c => c.status === s)).map(s => ({ value: s, label: s }))]} />
        {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New AMC Contract</PrimaryButton>}
      </ListToolbar>

      {filtered.length === 0 ? <EmptyState icon="shield" title="No AMC contracts" /> : (
        <TableCard>
          <THead columns={['Contract No.', 'Vendor', 'Type', 'Assets', 'Value', 'Ends', 'Auto-Renew', 'Status', '']} />
          <tbody>
            {pagedContracts.map(c => {
              const days = daysFromToday(c.endDate);
              const expiring = c.status === DocStatus.Active && days !== null && days <= c.renewalReminderDays;
              const alreadyRenewed = amcContracts.some(other => other.renewedFromId === c.id);
              return (
                <Tr key={c.id} onClick={() => setSelected(c)}>
                  <Td className="font-mono text-xs">{c.contractNo}</Td>
                  <Td>{vendorName(c.vendorId)}</Td>
                  <Td>{c.type}</Td>
                  <Td>{c.assetIds.length}</Td>
                  <Td className="font-medium">{formatCurrency(c.contractValue)}</Td>
                  <Td>{formatDate(c.endDate)} {expiring && <Pill label={days! < 0 ? 'Expired' : 'Expiring'} tone="red" className="ml-1" />}</Td>
                  <Td>{c.autoRenew ? <Pill label={alreadyRenewed ? 'Renewal drafted' : 'On'} tone="green" /> : <Pill label="Off" tone="gray" />}</Td>
                  <Td><StatusBadge status={c.status} /></Td>
                  <Td><button className="text-primary text-sm font-semibold">View</button></Td>
                </Tr>
              );
            })}
          </tbody>
        </TableCard>
      )}
      {filtered.length > 0 && (
        <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      )}

      <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.contractNo || ''} subtitle={selectedLive ? `${vendorName(selectedLive.vendorId)} · ${selectedLive.type}` : ''}>
        {selectedLive && (
          <>
            <StatusBadge status={selectedLive.status} />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-text-light">Coverage Period</dt><dd className="text-right font-medium">{formatDate(selectedLive.startDate)} – {formatDate(selectedLive.endDate)}</dd>
              <dt className="text-text-light">Contract Value</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.contractValue)}</dd>
              <dt className="text-text-light">Payment Frequency</dt><dd className="text-right font-medium">{selectedLive.paymentFrequency}</dd>
              <dt className="text-text-light">SLA Response</dt><dd className="text-right font-medium">{selectedLive.slaResponseHours} hrs</dd>
              <dt className="text-text-light">Preventive Visits/Year</dt><dd className="text-right font-medium">{selectedLive.preventiveVisitsPerYear}</dd>
              <dt className="text-text-light">Renewal Reminder</dt><dd className="text-right font-medium">{selectedLive.renewalReminderDays} days before expiry</dd>
            </dl>
            {selectedLive.status === DocStatus.Active && !selectedLive.renewedFromId && !amcContracts.some(c => c.renewedFromId === selectedLive.id) && (
              <div className="border border-border rounded-lg p-3 bg-slate-50">
                <Checkbox
                  label="Auto-renew — draft the renewal automatically when nearing expiry"
                  checked={!!selectedLive.autoRenew}
                  onChange={v => { setAmcAutoRenew(selectedLive.id, v); showToast(v ? 'Auto-renew turned on.' : 'Auto-renew turned off.'); }}
                />
                <p className="text-xs text-text-light mt-1.5">When on, a renewal is drafted automatically {selectedLive.renewalReminderDays} day(s) before this contract expires — it still needs the usual approval sign-off before it takes effect.</p>
              </div>
            )}
            <p className="text-sm text-text-light">{selectedLive.coverageNotes}</p>
            <section>
              <h3 className="text-sm font-semibold mb-2">Covered Assets ({selectedLive.assetIds.length})</h3>
              {/* AUDIT fix B12 ("AMC cost is not allocated to the assets or cost centres it
                  covers"): the contract names one lump-sum value, not a per-asset price, so this
                  is an even split across the covered assets -- a disclosed simplification, not a
                  priced schedule (see lib/amcAllocation.ts). */}
              {(() => {
                const perAsset = allocateAmcCostPerAsset(selectedLive);
                const shareOf = (id: string) => perAsset.find(p => p.assetId === id)?.share ?? 0;
                return (
                  <div className="space-y-1.5">
                    {selectedLive.assetIds.map(id => {
                      const a = assets.find(x => x.id === id);
                      return (
                        <div key={id} className="text-sm border border-border rounded-lg px-3 py-1.5 flex justify-between items-center">
                          <span className="font-mono text-xs">{a?.assetTag || id}</span>
                          <span className="text-xs text-text-light">{formatCurrency(shareOf(id))} / year (even split)</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </section>
            <section>
              <h3 className="text-sm font-semibold mb-2">Cost Allocation by Department</h3>
              {(() => {
                const perDept = allocateAmcCostPerCostCentre(selectedLive, assets);
                if (perDept.length === 0) return <p className="text-sm text-text-light">No covered assets with a known department.</p>;
                return (
                  <div className="space-y-1.5">
                    {perDept.map(d => {
                      const dept = departments.find(x => x.id === d.departmentId);
                      return (
                        <div key={d.departmentId} className="text-sm border border-border rounded-lg px-3 py-1.5 flex justify-between items-center">
                          <span>{dept?.name || d.departmentId} <span className="text-xs text-text-light">({dept?.costCenter || '—'}) · {d.assetCount} asset{d.assetCount === 1 ? '' : 's'}</span></span>
                          <span className="font-medium">{formatCurrency(d.totalShare)}</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </section>
            <section>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold">Service Visits</h3>
                {selectedLive.status === DocStatus.Active && <SecondaryButton onClick={() => setVisitOpen(true)} icon={<Icon name="plus" className="w-4 h-4" />}>Log Visit</SecondaryButton>}
              </div>
              {selectedLive.visits.length === 0 ? <p className="text-sm text-text-light">No visits logged yet.</p> : (
                <div className="space-y-1.5">
                  {selectedLive.visits.map(v => (
                    <div key={v.id} className="border border-border rounded-lg px-3 py-2 text-sm flex justify-between">
                      <div><p className="font-medium">{v.type} visit</p><p className="text-xs text-text-light">{v.technician}{v.remarks ? ` · ${v.remarks}` : ''}</p></div>
                      <div className="text-right text-xs text-text-light shrink-0 ml-2">
                        <p>Sched: {formatDate(v.scheduledOn)}</p>
                        {v.completedOn ? <p className="text-emerald-600">Done: {formatDate(v.completedOn)}</p> : <p className="text-amber-600">Pending</p>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section>
              <h3 className="text-sm font-semibold mb-2">Approval Chain</h3>
              <ApprovalChain
                approvals={selectedLive.approvals}
                docType={ApprovalDocType.AmcContract}
                amount={selectedLive.contractValue}
                initiatorId={selectedLive.ownerId}
                currentUser={currentUser}
                employees={state.employees}
                delegations={state.delegations}
                onDecide={async (decision, remarks) => {
                  const res = await actOnAmc(selectedLive.id, decision, remarks);
                  if (res.ok) showToast(`AMC contract ${decision.toLowerCase()}.`, decision === ApprovalStatus.Rejected ? 'error' : 'success');
                  else showToast(res.error || 'Could not record the decision.', 'error');
                }}
              />
            </section>
            {selectedLive.status === DocStatus.Active && !amcContracts.some(c => c.renewedFromId === selectedLive.id) && (
              <SecondaryButton icon={<Icon name="history" className="w-4 h-4" />} onClick={() => setRenewOpen(true)}>Draft Renewal</SecondaryButton>
            )}
          </>
        )}
      </Drawer>

      <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New AMC Contract" wide>
        <NewAmcForm
          vendors={vendors}
          assets={assets}
          ownerId={me?.id || currentUser.id}
          onSubmit={async draft => {
            // AUDIT fix GOV-01 (extended to AMC Contracts): see Requisitions/PurchaseOrders for
            // the original fix — a document type with zero configured DOA rules would otherwise
            // auto-approve silently regardless of value.
            if (!hasActiveDoaRules(ApprovalDocType.AmcContract)) {
              showToast('No DOA approval rules exist for AMC Contracts yet. Ask your Superadmin to configure Governance → DOA Rules before this can be submitted.', 'error');
              return;
            }
            try {
              await createAmcContract(draft);
              showToast('AMC contract drafted.');
              setNewOpen(false);
            } catch (e) {
              showToast(e instanceof Error ? e.message : 'Could not draft AMC contract.', 'error');
            }
          }}
        />
      </Modal>

      {selectedLive && (
        <Modal isOpen={visitOpen} onClose={() => setVisitOpen(false)} title="Log Service Visit">
          <VisitForm onSubmit={visit => { logAmcVisit(selectedLive.id, visit); showToast('Visit logged.'); setVisitOpen(false); }} />
        </Modal>
      )}

      {selectedLive && (
        <Modal isOpen={renewOpen} onClose={() => setRenewOpen(false)} title="Draft AMC Renewal">
          <RenewForm
            contract={selectedLive}
            onSubmit={async updates => {
              try {
                await renewAmcContract(selectedLive.id, updates);
                showToast('Renewal drafted for approval.');
                setRenewOpen(false);
              } catch (e) {
                showToast(e instanceof Error ? e.message : 'Could not draft renewal.', 'error');
              }
            }}
          />
        </Modal>
      )}
    </div>
  );
};

const NewAmcForm: React.FC<{
  vendors: { id: string; name: string }[];
  assets: { id: string; assetTag: string; name: string }[];
  ownerId: string;
  onSubmit: (draft: Omit<AmcContract, 'id' | 'contractNo' | 'status' | 'approvals' | 'createdOn'>) => void;
}> = ({ vendors, assets, ownerId, onSubmit }) => {
  const [vendorId, setVendorId] = useState(vendors[0]?.id || '');
  const [type, setType] = useState<AmcType>(AmcType.Comprehensive);
  const [assetIds, setAssetIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState('');
  const [contractValue, setContractValue] = useState(0);
  const [paymentFrequency, setPaymentFrequency] = useState<PaymentFrequency>(PaymentFrequency.Annual);
  const [slaResponseHours, setSlaResponseHours] = useState(24);
  const [preventiveVisitsPerYear, setPreventiveVisitsPerYear] = useState(2);
  const [coverageNotes, setCoverageNotes] = useState('');
  const [autoRenew, setAutoRenew] = useState(false);

  const toggleAsset = (id: string) => setAssetIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Vendor" required><Select value={vendorId} onChange={e => setVendorId(e.target.value)}>{vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Field>
        <Field label="Type"><Select value={type} onChange={e => setType(e.target.value as AmcType)}>{Object.values(AmcType).map(t => <option key={t} value={t}>{t}</option>)}</Select></Field>
        <Field label="Start Date" required><Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} /></Field>
        <Field label="End Date" required><Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} /></Field>
        <Field label="Contract Value (₹)"><Input type="number" min={0} value={contractValue} onChange={e => setContractValue(Number(e.target.value))} /></Field>
        <Field label="Payment Frequency"><Select value={paymentFrequency} onChange={e => setPaymentFrequency(e.target.value as PaymentFrequency)}>{Object.values(PaymentFrequency).map(f => <option key={f} value={f}>{f}</option>)}</Select></Field>
        <Field label="SLA Response (hours)"><Input type="number" min={1} value={slaResponseHours} onChange={e => setSlaResponseHours(Number(e.target.value))} /></Field>
        <Field label="Preventive Visits/Year"><Input type="number" min={0} value={preventiveVisitsPerYear} onChange={e => setPreventiveVisitsPerYear(Number(e.target.value))} /></Field>
      </div>
      <Field label="Coverage Notes"><TextArea rows={2} value={coverageNotes} onChange={e => setCoverageNotes(e.target.value)} /></Field>
      <Checkbox label="Auto-renew — draft the renewal automatically when nearing expiry" checked={autoRenew} onChange={setAutoRenew} />
      <Field label={`Covered Assets (${assetIds.length} selected)`} required>
        <div className="border border-border rounded-lg max-h-48 overflow-y-auto divide-y divide-border">
          {assets.map(a => (
            <label key={a.id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50">
              <input type="checkbox" checked={assetIds.includes(a.id)} onChange={() => toggleAsset(a.id)} className="rounded border-border text-primary" />
              <span className="font-mono text-xs text-text-light">{a.assetTag}</span><span>{a.name}</span>
            </label>
          ))}
        </div>
      </Field>
      <div className="flex justify-end">
        <PrimaryButton
          disabled={!vendorId || !endDate || assetIds.length === 0}
          onClick={() => onSubmit({ vendorId, type, assetIds, startDate, endDate, contractValue, paymentFrequency, slaResponseHours, preventiveVisitsPerYear, visits: [], coverageNotes, ownerId, renewalReminderDays: 30, autoRenew })}
        >
          Submit AMC Contract
        </PrimaryButton>
      </div>
    </div>
  );
};

const VisitForm: React.FC<{ onSubmit: (v: { scheduledOn: string; completedOn?: string; type: 'Preventive' | 'Breakdown'; technician?: string; remarks?: string }) => void }> = ({ onSubmit }) => {
  const [scheduledOn, setScheduledOn] = useState(today());
  const [type, setType] = useState<'Preventive' | 'Breakdown'>('Preventive');
  const [technician, setTechnician] = useState('');
  const [remarks, setRemarks] = useState('');
  const [completed, setCompleted] = useState(true);
  return (
    <div className="space-y-4">
      <Field label="Visit Date" required><Input type="date" value={scheduledOn} onChange={e => setScheduledOn(e.target.value)} /></Field>
      <Field label="Type"><Select value={type} onChange={e => setType(e.target.value as any)}><option value="Preventive">Preventive</option><option value="Breakdown">Breakdown</option></Select></Field>
      <Field label="Technician"><Input value={technician} onChange={e => setTechnician(e.target.value)} /></Field>
      <Field label="Remarks"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      <div className="flex justify-end">
        <PrimaryButton onClick={() => onSubmit({ scheduledOn, completedOn: completed ? scheduledOn : undefined, type, technician: technician || undefined, remarks: remarks || undefined })}>Log Visit</PrimaryButton>
      </div>
    </div>
  );
};

const RenewForm: React.FC<{ contract: AmcContract; onSubmit: (u: { startDate: string; endDate: string; contractValue: number }) => void }> = ({ contract, onSubmit }) => {
  const [startDate, setStartDate] = useState(contract.endDate);
  const [endDate, setEndDate] = useState('');
  const [contractValue, setContractValue] = useState(contract.contractValue);
  return (
    <div className="space-y-4">
      <Field label="New Start Date"><Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} /></Field>
      <Field label="New End Date" required><Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} /></Field>
      <Field label="Renewed Value (₹)"><Input type="number" value={contractValue} onChange={e => setContractValue(Number(e.target.value))} /></Field>
      <div className="flex justify-end"><PrimaryButton disabled={!endDate} onClick={() => onSubmit({ startDate, endDate, contractValue })}>Draft Renewal</PrimaryButton></div>
    </div>
  );
};

export default Amc;
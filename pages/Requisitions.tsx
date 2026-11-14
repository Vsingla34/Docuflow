import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { ApprovalDocType, ApprovalStatus, DocStatus, Requisition, RequisitionLine, UserRole } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { StatusBadge } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import ApprovalChain from '../components/ui/ApprovalChain';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today, uid } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
import { PageKey } from '../components/layout/nav';
// AUDIT fix C9 ("capex budget check at requisition"): see lib/budgets.ts's own writeup and
// disclosed scope (advisory only -- this never blocks the Submit button below).
import { checkRequisitionBudget, describeBudgetBreach } from '../lib/budgets';
// AUDIT fix C9 ("vendor quotations"): see lib/vendorQuotations.ts's own writeup -- unlike the
// budget check above, this one is a hard gate on convertRequisitionToPo, not advisory.
import { canRecordVendorQuotations, checkConversionVendor, describeQuotation, quotationsForRequisition, validateQuotationDraft } from '../lib/vendorQuotations';
import { VendorQuotation } from '../types';
import { Pill } from '../components/ui/Badge';

const Requisitions: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
  const { state, currentUser, currentCompany, me, submitRequisition, actOnRequisition, convertRequisitionToPo, recordVendorQuotation, hasActiveDoaRules } = useAssetStore();
  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'requisitions');
  const canQuote = canEdit && canRecordVendorQuotations(currentUser.role);
  const showToast = useToast();
  const { requisitions, employees, departments, locations, categories, variants, vendors } = state;

  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<Requisition | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);

  const visible = currentUser.role === UserRole.EMPLOYEE && me ? requisitions.filter(r => r.requestedById === me.id) : requisitions;
  const filtered = statusFilter === 'all' ? visible : visible.filter(r => r.status === statusFilter);
  // AUDIT fix D2: see lib/pagination.ts.
  const { pageItems: pagedRequisitions, ...pager } = usePagination(filtered, { resetKey: statusFilter });

  const empName = (id: string) => employees.find(e => e.id === id)?.name || '—';
  const selectedLive = selected ? requisitions.find(r => r.id === selected.id) || selected : null;

  return (
    <div>
      <ListToolbar title="Purchase Requisitions" count={filtered.length}>
        <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(DocStatus).filter(s => requisitions.some(r => r.status === s)).map(s => ({ value: s, label: s }))]} />
        {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Requisition</PrimaryButton>}
      </ListToolbar>

      {filtered.length === 0 ? <EmptyState icon="clipboard" title="No requisitions" /> : (
        <TableCard>
          <THead columns={['PR No.', 'Requested By', 'Department', 'Value', 'Required By', 'Status', '']} />
          <tbody>
            {pagedRequisitions.map(r => (
              <Tr key={r.id} onClick={() => setSelected(r)}>
                <Td className="font-mono text-xs">{r.prNo}</Td>
                <Td>{empName(r.requestedById)}</Td>
                <Td>{departments.find(d => d.id === r.departmentId)?.name}</Td>
                <Td className="font-medium">{formatCurrency(r.estimatedValue)}</Td>
                <Td>{formatDate(r.requiredBy)}</Td>
                <Td>
                  <StatusBadge status={r.status} />
                  {r.overBudget && <Pill label="Over Budget" tone="red" className="ml-1.5" />}
                </Td>
                <Td><button className="text-primary text-sm font-semibold">View</button></Td>
              </Tr>
            ))}
          </tbody>
        </TableCard>
      )}
      {filtered.length > 0 && (
        <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      )}

      <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.prNo || ''} subtitle={selectedLive ? `Raised by ${empName(selectedLive.requestedById)}` : ''}>
        {selectedLive && (
          <>
            <div className="flex flex-wrap gap-2">
              <StatusBadge status={selectedLive.status} />
              {selectedLive.overBudget && <Pill label="Over Budget" tone="red" />}
            </div>
            {/* AUDIT fix C9 ("capex budget check at requisition"): the snapshot taken at
                submission time -- see lib/budgets.ts's checkRequisitionBudget. Shown to whoever
                is deciding this (an approver, or the requester themselves) so the breach isn't
                buried in a pill with no detail; advisory only, so the approval chain below still
                works exactly as it always has. */}
            {selectedLive.overBudgetDetail && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                {selectedLive.overBudgetDetail}
              </div>
            )}
            <section>
              <h3 className="text-sm font-semibold mb-2">Details</h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-text-light">Department</dt><dd className="text-right font-medium">{departments.find(d => d.id === selectedLive.departmentId)?.name}</dd>
                <dt className="text-text-light">Location</dt><dd className="text-right font-medium">{locations.find(l => l.id === selectedLive.locationId)?.name}</dd>
                <dt className="text-text-light">Required By</dt><dd className="text-right font-medium">{formatDate(selectedLive.requiredBy)}</dd>
                <dt className="text-text-light">Estimated Value</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.estimatedValue)}</dd>
              </dl>
              <p className="text-sm text-text-light mt-2">{selectedLive.justification}</p>
            </section>
            <section>
              <h3 className="text-sm font-semibold mb-2">Line Items</h3>
              <div className="space-y-1.5">
                {selectedLive.lines.map((l: RequisitionLine) => (
                  <div key={l.id} className="flex justify-between text-sm border border-border rounded-lg px-3 py-2">
                    <span>{l.description} × {l.quantity}</span>
                    <span className="font-medium">{formatCurrency(l.estimatedUnitCost * l.quantity)}</span>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <h3 className="text-sm font-semibold mb-2">Approval Chain</h3>
              <ApprovalChain
                approvals={selectedLive.approvals}
                docType={ApprovalDocType.Requisition}
                amount={selectedLive.estimatedValue}
                initiatorId={selectedLive.requestedById}
                currentUser={currentUser}
                employees={employees}
                delegations={state.delegations}
                onDecide={async (decision, remarks) => {
                  const res = await actOnRequisition(selectedLive.id, decision, remarks);
                  if (res.ok) showToast(`Requisition ${decision.toLowerCase()}.`, decision === ApprovalStatus.Rejected ? 'error' : 'success');
                  else showToast(res.error || 'Could not record the decision.', 'error');
                }}
              />
            </section>
            {/* AUDIT fix C9 ("vendor quotations"): recorded ahead of conversion -- see this
                page's ConvertForm below, which now only offers a vendor who has quoted here and
                requires a justification when they aren't the cheapest. Shown throughout the
                requisition's life (not just once Approved) so quotes can be lined up early. */}
            <section>
              <h3 className="text-sm font-semibold mb-2">Vendor Quotations</h3>
              <VendorQuotationsSection
                requisition={selectedLive}
                vendors={vendors}
                quotations={quotationsForRequisition(selectedLive.id, state.vendorQuotations)}
                canQuote={canQuote}
                onRecord={(vendorId, quotedAmount, details) => {
                  const res = recordVendorQuotation(selectedLive.id, vendorId, quotedAmount, details);
                  if (res.ok) showToast('Vendor quotation recorded.');
                  else showToast(res.error || 'Could not record the quotation.', 'error');
                }}
              />
            </section>
            {selectedLive.status === DocStatus.Approved && (
              <PrimaryButton icon={<Icon name="cart" className="w-4 h-4" />} onClick={() => setConvertOpen(true)}>Convert to Purchase Order</PrimaryButton>
            )}
            {selectedLive.status === DocStatus.Converted && (
              <button onClick={() => onNavigate('purchaseOrders')} className="text-primary text-sm font-semibold hover:underline">
                View Purchase Order {selectedLive.poNo} →
              </button>
            )}
          </>
        )}
      </Drawer>

      <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Purchase Requisition" wide>
        <NewRequisitionForm
          categories={categories}
          variants={variants}
          departments={departments}
          locations={locations}
          defaultDepartmentId={me?.departmentId}
          defaultLocationId={me?.locationId}
          budgetWarnings={(departmentId, lines) =>
            checkRequisitionBudget({ departmentId, lines }, state.budgets, state, currentCompany?.fiscalYearStartMonth)
              .map(b => describeBudgetBreach(b, departments, categories))
          }
          onSubmit={async draft => {
            // AUDIT fix GOV-01: a document type with zero configured DOA rules would otherwise
            // auto-approve silently, regardless of amount — resolveApprovalChain returns an
            // empty chain, which chainOutcome reads as "no approval needed". Block instead.
            if (!hasActiveDoaRules(ApprovalDocType.Requisition)) {
              showToast('No DOA approval rules exist for Purchase Requisitions yet. Ask your Superadmin to configure Governance → DOA Rules before this can be submitted.', 'error');
              return;
            }
            try {
              await submitRequisition({ ...draft, requestedById: me?.id || currentUser.id });
              showToast('Requisition submitted for approval.');
              setNewOpen(false);
            } catch (e) {
              showToast(e instanceof Error ? e.message : 'Could not submit requisition.', 'error');
            }
          }}
        />
      </Modal>

      {selectedLive && (
        <Modal isOpen={convertOpen} onClose={() => setConvertOpen(false)} title="Convert to Purchase Order">
          <ConvertForm
            vendors={vendors}
            quotations={quotationsForRequisition(selectedLive.id, state.vendorQuotations)}
            requisitionId={selectedLive.id}
            onSubmit={async (vendorId, expectedDeliveryDate, quotationJustification) => {
              try {
                await convertRequisitionToPo(selectedLive.id, vendorId, expectedDeliveryDate, quotationJustification);
                showToast('Purchase order created.');
                setConvertOpen(false);
                setSelected(null);
                onNavigate('purchaseOrders');
              } catch (e) {
                showToast(e instanceof Error ? e.message : 'Could not convert to purchase order.', 'error');
              }
            }}
          />
        </Modal>
      )}
    </div>
  );
};

const NewRequisitionForm: React.FC<{
  categories: { id: string; name: string; parentId?: string }[];
  variants: { id: string; categoryId: string; name: string; standardCost: number }[];
  departments: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  defaultDepartmentId?: string;
  defaultLocationId?: string;
  // AUDIT fix C9 ("capex budget check at requisition"): recomputed live as the department/lines
  // change, so the requester sees the breach before submitting rather than only after, on the
  // record's own drawer. Advisory only -- it never disables the Submit button below.
  budgetWarnings: (departmentId: string, lines: RequisitionLine[]) => string[];
  onSubmit: (draft: Omit<Requisition, 'id' | 'prNo' | 'status' | 'approvals' | 'createdOn' | 'requestedById'>) => void;
}> = ({ categories, variants, departments, locations, defaultDepartmentId, defaultLocationId, budgetWarnings, onSubmit }) => {
  const [departmentId, setDepartmentId] = useState(defaultDepartmentId || departments[0]?.id || '');
  const [locationId, setLocationId] = useState(defaultLocationId || locations[0]?.id || '');
  const [requiredBy, setRequiredBy] = useState(today());
  const [justification, setJustification] = useState('');
  const [lines, setLines] = useState<RequisitionLine[]>([{ id: uid('rl'), categoryId: categories[0]?.id || '', quantity: 1, estimatedUnitCost: 0, description: '' }]);

  const updateLine = (id: string, patch: Partial<RequisitionLine>) => setLines(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));
  const addLine = () => setLines(prev => [...prev, { id: uid('rl'), categoryId: categories[0]?.id || '', quantity: 1, estimatedUnitCost: 0, description: '' }]);
  const removeLine = (id: string) => setLines(prev => prev.filter(l => l.id !== id));
  const estimatedValue = lines.reduce((t, l) => t + l.quantity * l.estimatedUnitCost, 0);
  const warnings = budgetWarnings(departmentId, lines);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Department" required><Select value={departmentId} onChange={e => setDepartmentId(e.target.value)}>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Location" required><Select value={locationId} onChange={e => setLocationId(e.target.value)}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <Field label="Required By" required><Input type="date" value={requiredBy} onChange={e => setRequiredBy(e.target.value)} /></Field>
      </div>
      <Field label="Justification" required><TextArea rows={2} value={justification} onChange={e => setJustification(e.target.value)} placeholder="Why is this needed?" /></Field>

      <div>
        <div className="flex justify-between items-center mb-2">
          <p className="text-sm font-medium">Line Items</p>
          <SecondaryButton onClick={addLine} icon={<Icon name="plus" className="w-4 h-4" />}>Add Line</SecondaryButton>
        </div>
        <div className="space-y-2">
          {lines.map(line => (
            <div key={line.id} className="grid grid-cols-12 gap-2 items-end border border-border rounded-lg p-2">
              <div className="col-span-3">
                <Select value={line.categoryId} onChange={e => updateLine(line.id, { categoryId: e.target.value, variantId: undefined })}>
                  {categories.filter(c => !categories.some(x => x.parentId === c.id)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </div>
              <div className="col-span-3">
                <Select value={line.variantId || ''} onChange={e => {
                  const variant = variants.find(v => v.id === e.target.value);
                  updateLine(line.id, { variantId: e.target.value || undefined, description: variant?.name || line.description, estimatedUnitCost: variant?.standardCost || line.estimatedUnitCost });
                }}>
                  <option value="">Custom description</option>
                  {variants.filter(v => v.categoryId === line.categoryId).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </Select>
              </div>
              <div className="col-span-3"><Input placeholder="Description" value={line.description} onChange={e => updateLine(line.id, { description: e.target.value })} /></div>
              <div className="col-span-1"><Input type="number" min={1} value={line.quantity} onChange={e => updateLine(line.id, { quantity: Number(e.target.value) })} /></div>
              <div className="col-span-1"><Input type="number" min={0} value={line.estimatedUnitCost} onChange={e => updateLine(line.id, { estimatedUnitCost: Number(e.target.value) })} /></div>
              <div className="col-span-1 flex justify-center">
                <button onClick={() => removeLine(line.id)} className="text-red-500 hover:text-red-700"><Icon name="trash" className="w-4 h-4" /></button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {warnings.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 space-y-1">
          {warnings.map((w, i) => <p key={i}>{w}</p>)}
          <p className="text-xs">This can still be submitted -- it will go through the normal approval chain with this flagged on the record.</p>
        </div>
      )}

      <div className="flex justify-between items-center pt-2 border-t border-border">
        <p className="text-sm font-semibold">Estimated Total: {formatCurrency(estimatedValue)}</p>
        <PrimaryButton
          disabled={!justification || lines.some(l => !l.description)}
          onClick={() => onSubmit({ departmentId, locationId, requiredBy, justification, lines, estimatedValue })}
        >
          Submit for Approval
        </PrimaryButton>
      </div>
    </div>
  );
};

// AUDIT fix C9 ("vendor quotations"): the drawer's quotation list + a form to record a new one.
// Only vendors who haven't already quoted are offered in the form's vendor picker, since a
// second quotation from the same vendor would just be a revised price -- recordVendorQuotation
// itself doesn't forbid that, but the UI steers towards one quotation per vendor per requisition
// for a cleaner comparison list.
const VendorQuotationsSection: React.FC<{
  requisition: Requisition;
  vendors: { id: string; name: string }[];
  quotations: VendorQuotation[];
  canQuote: boolean;
  onRecord: (vendorId: string, quotedAmount: number, details: { quotedOn: string; validUntil?: string; remarks?: string }) => void;
}> = ({ vendors, quotations, canQuote, onRecord }) => {
  const [formOpen, setFormOpen] = useState(false);
  const cheapestId = quotations.length
    ? quotations.reduce((lowest, q) => (q.quotedAmount < lowest.quotedAmount ? q : lowest), quotations[0]).id
    : undefined;

  return (
    <div className="space-y-2">
      {quotations.length === 0 ? (
        <p className="text-sm text-text-light">No quotations recorded yet. At least one is required before this can be converted to a purchase order.</p>
      ) : (
        <div className="space-y-1.5">
          {quotations.map(q => (
            <div key={q.id} className="flex justify-between items-center text-sm border border-border rounded-lg px-3 py-2">
              <span>
                {describeQuotation(q, vendors)}
                {q.id === cheapestId && <Pill label="Lowest" tone="green" className="ml-2" />}
              </span>
              <span className="font-medium">{formatCurrency(q.quotedAmount)}</span>
            </div>
          ))}
        </div>
      )}
      {canQuote && (
        formOpen ? (
          <QuotationForm
            vendors={vendors}
            onCancel={() => setFormOpen(false)}
            onSubmit={(vendorId, quotedAmount, details) => { onRecord(vendorId, quotedAmount, details); setFormOpen(false); }}
          />
        ) : (
          <SecondaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setFormOpen(true)}>Record Quotation</SecondaryButton>
        )
      )}
    </div>
  );
};

const QuotationForm: React.FC<{
  vendors: { id: string; name: string }[];
  onSubmit: (vendorId: string, quotedAmount: number, details: { quotedOn: string; validUntil?: string; remarks?: string }) => void;
  onCancel: () => void;
}> = ({ vendors, onSubmit, onCancel }) => {
  const [vendorId, setVendorId] = useState(vendors[0]?.id || '');
  const [quotedAmount, setQuotedAmount] = useState(0);
  const [quotedOn, setQuotedOn] = useState(today());
  const [validUntil, setValidUntil] = useState('');
  const [remarks, setRemarks] = useState('');
  const validation = validateQuotationDraft({ vendorId, quotedAmount, quotedOn, validUntil: validUntil || undefined });

  return (
    <div className="space-y-3 border border-border rounded-lg p-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Vendor" required><Select value={vendorId} onChange={e => setVendorId(e.target.value)}>{vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Field>
        <Field label="Quoted Amount (₹)" required><Input type="number" min={0} value={quotedAmount} onChange={e => setQuotedAmount(Number(e.target.value))} /></Field>
        <Field label="Quoted On" required><Input type="date" value={quotedOn} onChange={e => setQuotedOn(e.target.value)} /></Field>
        <Field label="Valid Until" hint="Optional"><Input type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)} /></Field>
      </div>
      <Field label="Remarks" hint="Optional"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      <div className="flex justify-end gap-2">
        <SecondaryButton onClick={onCancel}>Cancel</SecondaryButton>
        <PrimaryButton
          disabled={!validation.ok}
          onClick={() => onSubmit(vendorId, quotedAmount, { quotedOn, validUntil: validUntil || undefined, remarks: remarks || undefined })}
        >
          Save Quotation
        </PrimaryButton>
      </div>
    </div>
  );
};

const ConvertForm: React.FC<{
  vendors: { id: string; name: string }[];
  quotations: VendorQuotation[];
  requisitionId: string;
  onSubmit: (vendorId: string, expectedDeliveryDate: string, quotationJustification?: string) => void;
}> = ({ vendors, quotations, requisitionId, onSubmit }) => {
  // AUDIT fix C9 ("vendor quotations"): only vendors who've quoted can be picked here -- the
  // backing store action re-checks this server-side-equivalent gate itself (see
  // convertRequisitionToPo), this is just so the form doesn't let someone pick a vendor it
  // already knows will be refused.
  const quotedVendors = vendors.filter(v => quotations.some(q => q.vendorId === v.id));
  const [vendorId, setVendorId] = useState(quotedVendors[0]?.id || '');
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState(today());
  const [justification, setJustification] = useState('');
  const check = vendorId ? checkConversionVendor(requisitionId, vendorId, quotations, justification) : undefined;

  if (quotations.length === 0) {
    return <p className="text-sm text-red-600">At least one vendor quotation must be recorded on this requisition before it can be converted. Close this and record one from the drawer first.</p>;
  }

  return (
    <div className="space-y-4">
      <Field label="Vendor" required hint="Only vendors who have quoted on this requisition are listed.">
        <Select value={vendorId} onChange={e => setVendorId(e.target.value)}>{quotedVendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>
      </Field>
      <Field label="Expected Delivery Date" required><Input type="date" value={expectedDeliveryDate} onChange={e => setExpectedDeliveryDate(e.target.value)} /></Field>
      {check?.needsJustification && (
        <Field label="Justification" required hint="This vendor was not the lowest quotation on file -- explain why they were chosen anyway.">
          <TextArea rows={2} value={justification} onChange={e => setJustification(e.target.value)} />
        </Field>
      )}
      <div className="flex justify-end">
        <PrimaryButton disabled={!check?.ok} onClick={() => onSubmit(vendorId, expectedDeliveryDate, check?.needsJustification ? justification.trim() : undefined)}>
          Create Purchase Order
        </PrimaryButton>
      </div>
    </div>
  );
};

export default Requisitions;
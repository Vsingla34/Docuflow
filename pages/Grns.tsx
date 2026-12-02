import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { AssetCategory, DepreciationInput, DepreciationRateRule, DocStatus, Grn, GrnLine, PurchaseOrder, CostComponents, emptyCostComponents, RejectionStatus } from '../types';
import DepreciationFields from '../components/ui/DepreciationFields';
import { defaultDepreciationFor, sameDepreciation, validateDepreciationInput } from '../lib/depreciationInput';
import { ListToolbar, TableCard, THead, Tr, Td, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { StatusBadge } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import BulkLabelSheet from '../components/ui/BulkLabelSheet';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today } from '../lib/format';
import { printGrn } from '../lib/documentPrint';
import { inventoryItemAsLabelAsset } from '../lib/inventory';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
import { PageKey } from '../components/layout/nav';
import { totalIncidentalCost } from '../lib/costAllocation';
import { matchInvoiceTax, matchInvoiceValue } from '../lib/grnControls';

// AUDIT fix B9 ("Rejected quantity has no follow-up"): the options offered for a rejected line.
const REJECTION_STATUS_OPTIONS: { value: RejectionStatus; label: string }[] = [
  { value: 'Pending', label: 'Pending — no action yet' },
  { value: 'ReturnedToVendor', label: 'Returned to vendor' },
  { value: 'DebitNoteRaised', label: 'Debit note raised' },
  { value: 'Resolved', label: 'Resolved (other)' },
];

const Grns: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
  const { state, currentUser, me, postGrn, updateGrnLineRejection, companyName, companyLogoUrl } = useAssetStore();
  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'grns');
  const showToast = useToast();
  const { grns, purchaseOrders, vendors, locations, assets, categories, employees } = state;

  const [selected, setSelected] = useState<Grn | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [lastCreatedAssetIds, setLastCreatedAssetIds] = useState<string[]>([]);
  const [showBulkLabel, setShowBulkLabel] = useState(false);

  const receivablePOs = purchaseOrders.filter(po => [DocStatus.Approved, DocStatus.PartiallyReceived].includes(po.status) && po.lines.some(l => l.receivedQty < l.quantity));
  const vendorName = (id: string) => vendors.find(v => v.id === id)?.name || '—';

  const categoryMap = Object.fromEntries(categories.map(c => [c.id, c.name]));
  const locationMap = Object.fromEntries(locations.map(l => [l.id, l.name]));
  // GRN receipts now go to Inventory (not the register); labels print from those inventory units.
  const lastCreatedAssets = state.inventoryItems.filter(i => lastCreatedAssetIds.includes(i.id)).map(inventoryItemAsLabelAsset);
  // AUDIT fix D2: GRNs accumulate one per receipt over a company's lifetime -- see lib/pagination.ts.
  const { pageItems: pagedGrns, ...pager } = usePagination(grns);

  return (
    <div>
      <ListToolbar title="Goods Receipt Notes (GRN)" count={grns.length}>
        {canEdit && (
          <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} disabled={receivablePOs.length === 0} onClick={() => setNewOpen(true)}>
            Record Receipt
          </PrimaryButton>
        )}
      </ListToolbar>

      {/* Bulk label print sheet — shown after successful GRN */}
      {showBulkLabel && lastCreatedAssets.length > 0 && (
        <BulkLabelSheet
          assets={lastCreatedAssets}
          companyName={companyName || 'Your Company'}
          companyLogoUrl={companyLogoUrl}
          categoryMap={categoryMap}
          locationMap={locationMap}
        />
      )}

      {grns.length === 0 ? <EmptyState icon="receipt" title="No goods received yet" /> : (
        <TableCard>
          <THead columns={['GRN No.', 'PO No.', 'Vendor', 'Received On', 'Invoice Value', 'Items to Inventory', '']} />
          <tbody>
            {pagedGrns.map(g => (
              <Tr key={g.id} onClick={() => setSelected(g)}>
                <Td className="font-mono text-xs">{g.grnNo}</Td>
                <Td className="font-mono text-xs">{g.poNo}</Td>
                <Td>{vendorName(g.vendorId)}</Td>
                <Td>{formatDate(g.receivedOn)}</Td>
                <Td className="font-medium">{formatCurrency(g.invoiceValue)}</Td>
                <Td>{g.createdAssetIds.length}</Td>
                <Td><button className="text-primary text-sm font-semibold">View</button></Td>
              </Tr>
            ))}
          </tbody>
        </TableCard>
      )}
      {grns.length > 0 && (
        <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      )}

      <Drawer isOpen={!!selected} onClose={() => setSelected(null)} title={selected?.grnNo || ''} subtitle={selected ? `Against ${selected.poNo}` : ''}>
        {selected && (
          <>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <StatusBadge status={selected.status} />
              <SecondaryButton
                icon={<Icon name="download" className="w-4 h-4" />}
                onClick={() => printGrn(
                  selected,
                  vendors.find(v => v.id === selected.vendorId),
                  companyName,
                  companyLogoUrl,
                  locations.find(l => l.id === selected.locationId)?.name || '—',
                  employees.find(e => e.id === selected.receivedById)?.name || '—',
                )}
              >
                Print / Download PDF
              </SecondaryButton>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-text-light">Vendor</dt><dd className="text-right font-medium">{vendorName(selected.vendorId)}</dd>
              <dt className="text-text-light">Received On</dt><dd className="text-right font-medium">{formatDate(selected.receivedOn)}</dd>
              <dt className="text-text-light">Invoice No.</dt><dd className="text-right font-medium">{selected.invoiceNo}</dd>
              <dt className="text-text-light">Invoice Value</dt><dd className="text-right font-medium">{formatCurrency(selected.invoiceValue)}</dd>
              {selected.invoiceTaxAmount != null && (
                <><dt className="text-text-light">Invoice Tax Amount</dt><dd className="text-right font-medium">{formatCurrency(selected.invoiceTaxAmount)}</dd></>
              )}
            </dl>
            {/* AUDIT fix B1: the incidental costs entered for this receipt, which got allocated
                across every line's accepted units when it was posted -- shown here so a reviewer
                can see WHY an asset's purchaseCost is more than its unit price, without having to
                open each asset individually. */}
            {selected.costComponents && totalIncidentalCost(selected.costComponents) > 0 && (
              <section>
                <h3 className="text-sm font-semibold mb-2">Incidental Costs (allocated across lines)</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm border border-border rounded-lg px-3 py-2">
                  <dt className="text-text-light">Freight</dt><dd className="text-right">{formatCurrency(selected.costComponents.freight)}</dd>
                  <dt className="text-text-light">Installation</dt><dd className="text-right">{formatCurrency(selected.costComponents.installation)}</dd>
                  <dt className="text-text-light">Duty</dt><dd className="text-right">{formatCurrency(selected.costComponents.duty)}</dd>
                  <dt className="text-text-light">Other</dt><dd className="text-right">{formatCurrency(selected.costComponents.other)}</dd>
                  <dt className="text-text-light">Non-creditable Tax</dt><dd className="text-right">{formatCurrency(selected.costComponents.ineligibleTax)}</dd>
                  <dt className="font-semibold">Total Capitalised</dt>
                  <dd className="text-right font-semibold">{formatCurrency(selected.invoiceValue + totalIncidentalCost(selected.costComponents))}</dd>
                </dl>
              </section>
            )}
            <section>
              <h3 className="text-sm font-semibold mb-2">Lines</h3>
              <div className="space-y-1.5">
                {selected.lines.map(l => (
                  <div key={l.id} className="border border-border rounded-lg px-3 py-2 text-sm">
                    <div className="flex justify-between"><span>{l.description}</span><span className="font-medium">{formatCurrency(l.unitPrice)} / unit</span></div>
                    <p className="text-xs text-text-light mt-1">Accepted {l.acceptedQty} · Rejected {l.rejectedQty} · Serials: {l.serialNumbers.join(', ') || '—'}</p>
                    {/* AUDIT fix B9 ("Rejected quantity has no follow-up (return to vendor, debit
                        note)"): a rejected line now carries its own small workflow instead of the
                        rejectedQty just sitting there forever. */}
                    {l.rejectedQty > 0 && (
                      <RejectedGoodsFollowUp
                        line={l}
                        canEdit={canEdit}
                        onUpdate={patch => {
                          const res = updateGrnLineRejection(selected.id, l.id, patch);
                          if (!res.ok) showToast(res.error || 'Could not record the follow-up.', 'error');
                          else showToast('Rejected-goods follow-up recorded.');
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
              {selected.inspectionRemarks && <p className="text-xs text-text-light italic mt-2">{selected.inspectionRemarks}</p>}
            </section>
            <section>
              <h3 className="text-sm font-semibold mb-2">Items Added to Inventory</h3>
              <p className="text-xs text-text-light mb-2">Units become assets when they are assigned to an employee or department.</p>
              <div className="flex flex-wrap gap-1.5">
                {selected.createdAssetIds.map(id => {
                  const item = state.inventoryItems.find(i => i.id === id);
                  const asset = item?.assetId ? assets.find(a => a.id === item.assetId) : assets.find(a => a.id === id);
                  const tag = item?.itemTag || asset?.assetTag;
                  return tag ? <button key={id} onClick={() => onNavigate(asset ? 'assets' : 'inventory')} className="text-xs font-mono bg-slate-100 hover:bg-slate-200 rounded px-2 py-1" title={asset ? 'Now an asset' : 'In inventory'}>{tag}{asset ? ' ✓' : ''}</button> : null;
                })}
              </div>
              {/* Reprint labels from drawer */}
              {selected.createdAssetIds.length > 0 && (
                <BulkLabelSheet
                  assets={selected.createdAssetIds.flatMap(id => {
                    const item = state.inventoryItems.find(i => i.id === id);
                    if (item) return [inventoryItemAsLabelAsset(item)];
                    const legacy = assets.find(a => a.id === id); // GRNs posted before Inventory existed
                    return legacy ? [legacy] : [];
                  })}
                  companyName={companyName || 'Your Company'}
                  companyLogoUrl={companyLogoUrl}
                  categoryMap={categoryMap}
                  locationMap={locationMap}
                />
              )}
            </section>
          </>
        )}
      </Drawer>

      <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="Record Goods Receipt" wide>
        <NewGrnForm
          purchaseOrders={receivablePOs}
          locations={locations}
          taxCodes={state.taxCodes}
          categories={categories}
          depreciationRateRules={state.depreciationRateRules}
          defaultReceivedById={me?.id || currentUser.id}
          onSubmit={async draft => {
            const res = await postGrn(draft);
            if (!res.ok) { showToast(res.error || 'Could not post GRN.', 'error'); return; }
            setLastCreatedAssetIds(res.createdAssetIds || []);
            showToast(`GRN posted. ${res.createdAssetIds?.length || 0} item(s) added to Inventory; assign them to make them assets.`);
            setNewOpen(false);
            setShowBulkLabel(true);
          }}
        />
      </Modal>
    </div>
  );
};

// AUDIT fix B9: a small inline workflow for a rejected line's follow-up -- shows the current
// status, and lets anyone with edit rights on this module record what happened (return to
// vendor, debit note, or otherwise resolved) along with a reference number/remarks.
const RejectedGoodsFollowUp: React.FC<{
  line: GrnLine;
  canEdit: boolean;
  onUpdate: (patch: { status: RejectionStatus; debitNoteNo?: string; remarks?: string }) => void;
}> = ({ line, canEdit, onUpdate }) => {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<RejectionStatus>(line.rejectionStatus || 'Pending');
  const [debitNoteNo, setDebitNoteNo] = useState(line.debitNoteNo || '');
  const [remarks, setRemarks] = useState(line.rejectionRemarks || '');
  const current = line.rejectionStatus || 'Pending';

  return (
    <div className="mt-2 border-t border-border pt-2">
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs font-semibold ${current === 'Pending' ? 'text-amber-600' : 'text-emerald-600'}`}>
          Rejected goods: {REJECTION_STATUS_OPTIONS.find(o => o.value === current)?.label || current}
          {line.debitNoteNo ? ` (${line.debitNoteNo})` : ''}
        </span>
        {canEdit && (
          <button className="text-primary text-xs font-semibold" onClick={() => setOpen(v => !v)}>
            {open ? 'Close' : current === 'Pending' ? 'Record follow-up' : 'Update'}
          </button>
        )}
      </div>
      {line.rejectionRemarks && !open && <p className="text-xs text-text-light mt-0.5">{line.rejectionRemarks}</p>}
      {open && (
        <div className="mt-2 space-y-2 bg-slate-50 rounded-lg p-2">
          <Field label="Status">
            <Select value={status} onChange={e => setStatus(e.target.value as RejectionStatus)}>
              {REJECTION_STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          {status === 'DebitNoteRaised' && (
            <Field label="Debit Note No."><Input value={debitNoteNo} onChange={e => setDebitNoteNo(e.target.value)} /></Field>
          )}
          <Field label="Remarks"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
          <div className="flex justify-end">
            <PrimaryButton onClick={() => { onUpdate({ status, debitNoteNo: debitNoteNo || undefined, remarks: remarks || undefined }); setOpen(false); }}>
              Save
            </PrimaryButton>
          </div>
        </div>
      )}
    </div>
  );
};

const NewGrnForm: React.FC<{
  purchaseOrders: PurchaseOrder[];
  locations: { id: string; name: string }[];
  /** AUDIT fix B2: used only to preview the auto-computed ITC-ineligible GST below -- postGrn
   *  recomputes this itself server-side from each line's own taxCodeId, this is display only. */
  taxCodes: { id: string; ratePercent: number; itcEligible: boolean }[];
  /** AUDIT fix B9: used only to show a "serial required" hint next to a category that needs
   *  one -- postGrn re-validates this itself server-side regardless of what the UI shows. */
  categories: AssetCategory[];
  depreciationRateRules: DepreciationRateRule[];
  defaultReceivedById: string;
  onSubmit: (draft: Omit<Grn, 'id' | 'grnNo' | 'status' | 'createdAssetIds'>) => void;
}> = ({ purchaseOrders, locations, taxCodes, categories, depreciationRateRules, defaultReceivedById, onSubmit }) => {
  const [poId, setPoId] = useState(purchaseOrders[0]?.id || '');
  const po = purchaseOrders.find(p => p.id === poId);
  const [locationId, setLocationId] = useState(po?.deliverToLocationId || locations[0]?.id || '');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today());
  const [remarks, setRemarks] = useState('');
  const [lineState, setLineState] = useState<Record<string, { acceptedQty: number; rejectedQty: number; serials: string }>>({});
  // AUDIT fix B9 ("No three-way match: invoice value is auto-summed ... instead of entered and
  // compared"): these two are now typed in off the vendor's actual invoice, not computed by the
  // app -- postGrn matches them against the PO-implied figures below and refuses to post outside
  // tolerance (see lib/grnControls.ts).
  const [invoiceValueInput, setInvoiceValueInput] = useState('');
  const [invoiceTaxInput, setInvoiceTaxInput] = useState('');
  // AUDIT fix B1: incidental costs apply to the shipment as a whole, not any one line, so they're
  // entered once here and allocated across every accepted line's units by postGrn when posted.
  const [costComponents, setCostComponents] = useState<CostComponents>(emptyCostComponents());
  const setCost = (key: keyof CostComponents, value: number) => setCostComponents(prev => ({ ...prev, [key]: value }));

  const pending = po?.lines.filter(l => l.receivedQty < l.quantity) || [];

  // Depreciation per GRN line (applies to every asset that line creates). Untouched = category default.
  const [depState, setDepState] = useState<Record<string, DepreciationInput>>({});
  const categoryOf = (categoryId: string) => categories.find(c => c.id === categoryId);
  const depDefaultFor = (categoryId: string): DepreciationInput => {
    const d = defaultDepreciationFor(categoryOf(categoryId), depreciationRateRules);
    return { method: d.method, usefulLifeYears: d.usefulLifeYears, salvageValuePct: d.salvageValuePct };
  };
  const depFor = (lineId: string, categoryId: string): DepreciationInput => depState[lineId] || depDefaultFor(categoryId);
  const getLine = (id: string) => lineState[id] || { acceptedQty: 0, rejectedQty: 0, serials: '' };
  const setLine = (id: string, patch: Partial<{ acceptedQty: number; rejectedQty: number; serials: string }>) =>
    setLineState(prev => ({ ...prev, [id]: { ...getLine(id), ...patch } }));

  const depInvalid = pending.some(l => getLine(l.id).acceptedQty > 0 && !!validateDepreciationInput(depFor(l.id, l.categoryId)));
  const acceptedLines = pending.map(l => ({ ...l, acceptedQty: getLine(l.id).acceptedQty }));
  const invoiceValue = Number(invoiceValueInput) || 0;
  const invoiceMatch = matchInvoiceValue(invoiceValue, acceptedLines);
  const hasTaxCodes = pending.some(l => l.taxCodeId);
  const invoiceTax = invoiceTaxInput === '' ? undefined : Number(invoiceTaxInput) || 0;
  const taxMatch = invoiceTax != null ? matchInvoiceTax(invoiceTax, acceptedLines) : null;
  // AUDIT fix B2: preview of the ITC-ineligible GST postGrn will add automatically on top of the
  // manually-entered Non-creditable Tax box below -- purely informational, so the person posting
  // this GRN isn't surprised that the final capitalised value is higher than what they typed.
  const autoIneligibleTaxPreview = pending.reduce((sum, line) => {
    const ls = getLine(line.id);
    if (ls.acceptedQty <= 0 || !line.taxCodeId) return sum;
    const code = taxCodes.find(t => t.id === line.taxCodeId);
    if (!code || code.itcEligible) return sum;
    return sum + (line.unitPrice * ls.acceptedQty * code.ratePercent) / 100;
  }, 0);
  const incidentalTotal = costComponents.freight + costComponents.installation + costComponents.duty + costComponents.other + costComponents.ineligibleTax + autoIneligibleTaxPreview;
  const capitalisedValue = invoiceValue + incidentalTotal;
  // AUDIT fix B9: a required-serial category with fewer serials entered than accepted units
  // blocks submission here too, so the error surfaces before the "Post GRN" round trip rather
  // than only after postGrn's own server-side check rejects it.
  const missingRequiredSerial = pending.some(l => {
    const ls = getLine(l.id);
    if (ls.acceptedQty <= 0) return false;
    const category = categories.find(c => c.id === l.categoryId);
    if (!category?.requiresSerialNumber) return false;
    return ls.serials.split(',').map(s => s.trim()).filter(Boolean).length < ls.acceptedQty;
  });
  const canSubmit = !!po && !!invoiceNo && !!invoiceValueInput && invoiceMatch.withinTolerance
    && (!taxMatch || taxMatch.withinTolerance) && !missingRequiredSerial
    && !depInvalid
    && pending.some(l => getLine(l.id).acceptedQty > 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Purchase Order" required>
          <Select value={poId} onChange={e => {
            const nextPo = purchaseOrders.find(p => p.id === e.target.value);
            setPoId(e.target.value);
            setLineState({});
            setDepState({});
            // Previously left showing whichever PO's delivery location was selected first, since
            // nothing re-synced it when the PO changed. Only auto-fill it if the user hasn't
            // already overridden it, so a deliberate manual choice still isn't clobbered.
            if (nextPo && locationId === po?.deliverToLocationId) setLocationId(nextPo.deliverToLocationId || locations[0]?.id || '');
          }}>
            {purchaseOrders.length === 0 && <option value="">No POs pending receipt</option>}
            {purchaseOrders.map(p => <option key={p.id} value={p.id}>{p.poNo}</option>)}
          </Select>
        </Field>
        <Field label="Received At"><Select value={locationId} onChange={e => setLocationId(e.target.value)}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <Field label="Invoice No." required><Input value={invoiceNo} onChange={e => setInvoiceNo(e.target.value)} /></Field>
        <Field label="Invoice Date" required><Input type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} /></Field>
      </div>

      {po && (
        <div className="grid grid-cols-2 gap-4">
          {/* AUDIT fix B9 ("No three-way match"): the invoice value is now a real entered figure,
              matched against what the PO's unit price times accepted quantity implies it should
              be -- not auto-summed by the app. */}
          <Field
            label="Invoice (Goods) Value"
            required
            hint={!invoiceMatch.withinTolerance && invoiceValueInput !== ''
              ? `Expected ${formatCurrency(invoiceMatch.expected)} from the PO's accepted quantities (difference ${formatCurrency(invoiceMatch.difference)}).`
              : `Expected ${formatCurrency(invoiceMatch.expected)}.`}
          >
            <Input
              type="number"
              min={0}
              value={invoiceValueInput}
              onChange={e => setInvoiceValueInput(e.target.value)}
              className={invoiceValueInput !== '' && !invoiceMatch.withinTolerance ? 'border-red-500' : undefined}
            />
          </Field>
          {hasTaxCodes && (
            <Field
              label="Invoice Tax Amount"
              hint={taxMatch && !taxMatch.withinTolerance
                ? `Expected ${formatCurrency(taxMatch.expected)} from the PO's tax codes (difference ${formatCurrency(taxMatch.difference)}).`
                : 'Matched against the PO lines\' tax codes, if entered.'}
            >
              <Input
                type="number"
                min={0}
                value={invoiceTaxInput}
                onChange={e => setInvoiceTaxInput(e.target.value)}
                className={taxMatch && !taxMatch.withinTolerance ? 'border-red-500' : undefined}
              />
            </Field>
          )}
        </div>
      )}
      {invoiceValueInput !== '' && !invoiceMatch.withinTolerance && (
        <p className="text-xs text-red-600">
          Invoice value doesn't match the PO-priced goods value within tolerance. Check the entered amount or the accepted quantities.
        </p>
      )}
      {taxMatch && !taxMatch.withinTolerance && (
        <p className="text-xs text-red-600">
          Invoice tax amount doesn't match the PO tax codes' expected amount within tolerance.
        </p>
      )}

      {po && (
        <div>
          <p className="text-sm font-medium mb-2">Lines Pending Receipt</p>
          <div className="space-y-2">
            {pending.map(line => {
              const remaining = line.quantity - line.receivedQty;
              const ls = getLine(line.id);
              // AUDIT fix B9 ("app invents <assetTag>-SN even if the category requires serial
              // numbers"): surface the requirement in the UI itself, not just as a postGrn error.
              const category = categories.find(c => c.id === line.categoryId);
              const requiresSerial = !!category?.requiresSerialNumber;
              const providedSerials = ls.serials.split(',').map(s => s.trim()).filter(Boolean).length;
              const serialShort = requiresSerial && ls.acceptedQty > 0 && providedSerials < ls.acceptedQty;
              return (
                <div key={line.id} className="border border-border rounded-lg p-3">
                  <p className="text-sm font-medium">{line.description}</p>
                  <p className="text-xs text-text-light mb-2">Ordered {line.quantity} · Already received {line.receivedQty} · Remaining {remaining}</p>
                  <div className="grid grid-cols-3 gap-2">
                    <Field label="Accepted Qty"><Input type="number" min={0} max={remaining} value={ls.acceptedQty} onChange={e => setLine(line.id, { acceptedQty: Math.min(Number(e.target.value), remaining) })} /></Field>
                    <Field label="Rejected Qty"><Input type="number" min={0} value={ls.rejectedQty} onChange={e => setLine(line.id, { rejectedQty: Number(e.target.value) })} /></Field>
                    <Field
                      label={requiresSerial ? 'Serial Numbers (required)' : 'Serial Numbers'}
                      required={requiresSerial}
                      hint={serialShort
                        ? `This category requires one per accepted unit -- ${providedSerials} of ${ls.acceptedQty} entered.`
                        : 'Comma-separated, one per accepted unit'}
                    >
                      <Input
                        value={ls.serials}
                        onChange={e => setLine(line.id, { serials: e.target.value })}
                        className={serialShort ? 'border-red-500' : undefined}
                      />
                    </Field>
                  </div>
                  {ls.acceptedQty > 0 && (
                    <DepreciationFields compact value={depFor(line.id, line.categoryId)} category={categoryOf(line.categoryId)} rules={depreciationRateRules}
                      onChange={next => setDepState(prev => ({ ...prev, [line.id]: next }))} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {po && (
        <div>
          {/* AUDIT fix B1: freight, installation, duty and non-creditable tax are entered once for
              the whole receipt and allocated across every accepted line's units below -- they're
              real costs of getting these assets onto the register, not just the unit price. */}
          <p className="text-sm font-medium mb-2">Incidental Costs <span className="font-normal text-text-light">(applied to this whole receipt)</span></p>
          <div className="grid grid-cols-5 gap-2">
            <Field label="Freight"><Input type="number" min={0} value={costComponents.freight} onChange={e => setCost('freight', Number(e.target.value))} /></Field>
            <Field label="Installation"><Input type="number" min={0} value={costComponents.installation} onChange={e => setCost('installation', Number(e.target.value))} /></Field>
            <Field label="Duty"><Input type="number" min={0} value={costComponents.duty} onChange={e => setCost('duty', Number(e.target.value))} /></Field>
            <Field label="Other"><Input type="number" min={0} value={costComponents.other} onChange={e => setCost('other', Number(e.target.value))} /></Field>
            <Field label="Non-creditable Tax" hint="GST/duty not claimable as ITC"><Input type="number" min={0} value={costComponents.ineligibleTax} onChange={e => setCost('ineligibleTax', Number(e.target.value))} /></Field>
          </div>
          {autoIneligibleTaxPreview > 0 && (
            <p className="text-xs text-text-light mt-1">
              + {formatCurrency(autoIneligibleTaxPreview)} non-creditable GST detected automatically from the PO's tax codes (added on top of the amount above, not instead of it).
            </p>
          )}
        </div>
      )}

      <Field label="Inspection Remarks"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>

      <div className="flex justify-between items-center pt-2 border-t border-border">
        <div className="text-sm">
          <p>Invoice (Goods) Value: <span className="font-medium">{formatCurrency(invoiceValue)}</span></p>
          {incidentalTotal > 0 && (
            <p className="font-semibold">Total Capitalised Value: {formatCurrency(capitalisedValue)}</p>
          )}
        </div>
        <PrimaryButton
          disabled={!canSubmit}
          onClick={() => {
            if (!po) return;
            const lines: GrnLine[] = pending.filter(l => getLine(l.id).acceptedQty > 0).map(l => {
              const ls = getLine(l.id);
              return {
                id: l.id, poLineId: l.id, categoryId: l.categoryId, variantId: l.variantId, description: l.description,
                orderedQty: l.quantity, receivedQty: ls.acceptedQty + ls.rejectedQty, acceptedQty: ls.acceptedQty, rejectedQty: ls.rejectedQty,
                unitPrice: l.unitPrice,
                // AUDIT fix B2: carry the PO line's tax code/rate onto the GRN line so postGrn
                // can work out the ITC-ineligible portion (if any) and fold it into AUDIT fix
                // B1's ineligibleTax cost component automatically.
                taxCodeId: l.taxCodeId, taxPercent: l.taxPercent,
                // Only recorded when the user changed it; otherwise postGrn uses the category default.
                depreciation: depState[l.id] && !sameDepreciation(depState[l.id], depDefaultFor(l.categoryId)) ? depState[l.id] : undefined,
                serialNumbers: ls.serials.split(',').map(s => s.trim()).filter(Boolean),
              };
            });
            // AUDIT fix B9: invoiceValue/invoiceTaxAmount are now the vendor's entered figures
            // (already checked above against the PO-implied amounts), not auto-summed here.
            onSubmit({ poId: po.id, poNo: po.poNo, vendorId: po.vendorId, receivedOn: today(), receivedById: defaultReceivedById, locationId, departmentId: po.departmentId, invoiceNo, invoiceDate, invoiceValue, invoiceTaxAmount: invoiceTax, lines, inspectionRemarks: remarks || undefined, costComponents });
          }}
        >
          Post GRN &amp; Create Assets
        </PrimaryButton>
      </div>
    </div>
  );
};

export default Grns;
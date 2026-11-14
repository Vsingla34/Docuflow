import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { ConsumableItem, ConsumableTxnType } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { Pill } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
import { canManageConsumables, describeConsumableTxn, isLowStock, stockValue } from '../lib/consumables';

// A small, closed, UI-only set -- see types.ts's ConsumableItem.category comment for why this
// isn't an enum (same reasoning as InsuranceClaimIncidentType).
export const CONSUMABLE_CATEGORIES = ['IT Consumables', 'Stationery', 'Pantry & Housekeeping', 'Safety & PPE', 'Other'];

const TXN_TYPES: ConsumableTxnType[] = [ConsumableTxnType.Received, ConsumableTxnType.Issued, ConsumableTxnType.Adjusted, ConsumableTxnType.WrittenOff];

// AUDIT fix C9 ("consumables and low-value items"): a lightweight stock register, not another
// Fixed Asset Register -- see lib/consumables.ts's header for the full writeup and disclosed
// scope. No DOA approval chain (same reasoning as Insurance Claims): there's no internal sign-off
// to model here, just a running quantity ledger.
const Consumables: React.FC = () => {
    const { state, currentUser, createConsumableItem, updateConsumableItem, recordConsumableTxn } = useAssetStore();
    const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'consumables') && canManageConsumables(currentUser.role);
    const showToast = useToast();
    const { consumables, locations, departments, employees } = state;

    const [categoryFilter, setCategoryFilter] = useState('all');
    const [lowStockOnly, setLowStockOnly] = useState(false);
    const [selected, setSelected] = useState<ConsumableItem | null>(null);
    const [newOpen, setNewOpen] = useState(false);
    const [editOpen, setEditOpen] = useState(false);

    const filtered = consumables
        .filter(c => categoryFilter === 'all' || c.category === categoryFilter)
        .filter(c => !lowStockOnly || isLowStock(c));
    // AUDIT fix D2: see lib/pagination.ts.
    const { pageItems: pagedItems, ...pager } = usePagination(filtered, { resetKey: `${categoryFilter}|${lowStockOnly}` });
    const selectedLive = selected ? consumables.find(c => c.id === selected.id) || selected : null;
    const nameOf = (id: string | undefined, list: { id: string; name: string }[]) => list.find(x => x.id === id)?.name || '—';

    return (
        <div>
            <ListToolbar title="Consumables & Low-Value Items" count={filtered.length}>
                <FilterSelect
                    value={categoryFilter}
                    onChange={setCategoryFilter}
                    options={[{ value: 'all', label: 'All categories' }, ...CONSUMABLE_CATEGORIES.map(c => ({ value: c, label: c }))]}
                />
                <label className="flex items-center gap-1.5 text-sm text-text-light px-1">
                    <input type="checkbox" checked={lowStockOnly} onChange={e => setLowStockOnly(e.target.checked)} />
                    Low stock only
                </label>
                {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Item</PrimaryButton>}
            </ListToolbar>

            {filtered.length === 0 ? (
                <EmptyState icon="box" title="No consumable items" message="Items below a category's capitalisation threshold -- stationery, cables, small tools -- can be tracked here by quantity instead of going into the Fixed Asset Register." />
            ) : (
                <TableCard>
                    <THead columns={['Item Code', 'Name', 'Category', 'Unit', 'Qty on Hand', 'Unit Cost', 'Stock Value', '']} />
                    <tbody>
                        {pagedItems.map(c => (
                            <Tr key={c.id} onClick={() => setSelected(c)}>
                                <Td className="font-mono text-xs">{c.itemCode}</Td>
                                <Td>{c.name}</Td>
                                <Td>{c.category}</Td>
                                <Td>{c.unit}</Td>
                                <Td>
                                    {c.quantityOnHand}
                                    {isLowStock(c) && <Pill label="Low Stock" tone="amber" className="ml-2" />}
                                </Td>
                                <Td>{formatCurrency(c.unitCost)}</Td>
                                <Td>{formatCurrency(stockValue(c))}</Td>
                                <Td><button className="text-primary text-sm font-semibold">View</button></Td>
                            </Tr>
                        ))}
                    </tbody>
                </TableCard>
            )}
            {filtered.length > 0 && (
                <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
            )}

            <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.itemCode || ''} subtitle={selectedLive?.name || ''}>
                {selectedLive && (
                    <>
                        <div className="flex flex-wrap gap-2">
                            <Pill label={selectedLive.category} tone="indigo" />
                            {isLowStock(selectedLive) && <Pill label="Low Stock" tone="amber" />}
                        </div>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                            <dt className="text-text-light">Quantity on Hand</dt><dd className="text-right font-medium">{selectedLive.quantityOnHand} {selectedLive.unit}</dd>
                            <dt className="text-text-light">Unit Cost</dt><dd className="text-right font-medium">{formatCurrency(selectedLive.unitCost)}</dd>
                            <dt className="text-text-light">Stock Value</dt><dd className="text-right font-medium">{formatCurrency(stockValue(selectedLive))}</dd>
                            {selectedLive.reorderLevel != null && <><dt className="text-text-light">Reorder Level</dt><dd className="text-right font-medium">{selectedLive.reorderLevel}</dd></>}
                            <dt className="text-text-light">Location</dt><dd className="text-right font-medium">{nameOf(selectedLive.locationId, locations)}</dd>
                            {selectedLive.departmentId && <><dt className="text-text-light">Department</dt><dd className="text-right font-medium">{nameOf(selectedLive.departmentId, departments)}</dd></>}
                            {selectedLive.remarks && <><dt className="text-text-light">Remarks</dt><dd className="text-right font-medium">{selectedLive.remarks}</dd></>}
                        </dl>

                        {canEdit && (
                            <div className="flex justify-end">
                                <SecondaryButton icon={<Icon name="pencil" className="w-4 h-4" />} onClick={() => setEditOpen(true)}>Edit Item</SecondaryButton>
                            </div>
                        )}

                        {canEdit && (
                            <section>
                                <h3 className="text-sm font-semibold mb-2">Record Stock Movement</h3>
                                <TxnForm
                                    item={selectedLive}
                                    employees={employees}
                                    onSubmit={(type, quantity, details) => {
                                        const res = recordConsumableTxn(selectedLive.id, type, quantity, details);
                                        if (!res.ok) { showToast(res.error || 'Could not record the movement.', 'error'); return; }
                                        showToast(`${type} recorded.`);
                                    }}
                                />
                            </section>
                        )}

                        <section>
                            <h3 className="text-sm font-semibold mb-2">Transaction History</h3>
                            {selectedLive.transactions.length === 0 ? (
                                <p className="text-sm text-text-light">No movements recorded yet.</p>
                            ) : (
                                <ul className="space-y-2">
                                    {selectedLive.transactions.map(t => (
                                        <li key={t.id} className="text-sm border border-border rounded-lg p-2.5">
                                            <div className="flex justify-between">
                                                <span className="font-medium">{t.type}</span>
                                                <span className="text-text-light text-xs">{formatDate(t.date)} · {t.actor}</span>
                                            </div>
                                            <p className="text-text-light mt-0.5">{describeConsumableTxn(t)}</p>
                                            {t.issuedToId && <p className="text-text-light text-xs mt-0.5">Issued to: {nameOf(t.issuedToId, employees)}</p>}
                                            {t.refNo && <p className="text-text-light text-xs mt-0.5">Ref: {t.refNo}</p>}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>
                    </>
                )}
            </Drawer>

            {selectedLive && (
                <Modal isOpen={editOpen} onClose={() => setEditOpen(false)} title={`Edit ${selectedLive.itemCode}`}>
                    <EditItemForm
                        item={selectedLive}
                        locations={locations}
                        departments={departments}
                        onSubmit={patch => {
                            const res = updateConsumableItem(selectedLive.id, patch);
                            if (!res.ok) { showToast(res.error || 'Could not update the item.', 'error'); return; }
                            showToast('Item updated.');
                            setEditOpen(false);
                        }}
                    />
                </Modal>
            )}

            <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Consumable Item" wide>
                <NewItemForm
                    locations={locations}
                    departments={departments}
                    onSubmit={async draft => {
                        const res = await createConsumableItem(draft);
                        if (!res.ok) { showToast(res.error || 'Could not add the item.', 'error'); return; }
                        showToast('Consumable item added.');
                        setNewOpen(false);
                    }}
                />
            </Modal>
        </div>
    );
};

const TxnForm: React.FC<{
    item: ConsumableItem;
    employees: { id: string; name: string }[];
    onSubmit: (type: ConsumableTxnType, quantity: number, details: { issuedToId?: string; reason?: string; refNo?: string }) => void;
}> = ({ item, employees, onSubmit }) => {
    const [type, setType] = useState<ConsumableTxnType>(ConsumableTxnType.Received);
    const [quantity, setQuantity] = useState('');
    const [issuedToId, setIssuedToId] = useState('');
    const [reason, setReason] = useState('');
    const [refNo, setRefNo] = useState('');

    const needsReason = type === ConsumableTxnType.Adjusted || type === ConsumableTxnType.WrittenOff;
    const qtyLabel = type === ConsumableTxnType.Adjusted ? 'Adjustment (+/-)' : 'Quantity';

    return (
        <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
                <Field label="Movement Type">
                    <Select value={type} onChange={e => setType(e.target.value as ConsumableTxnType)}>
                        {TXN_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </Select>
                </Field>
                <Field label={qtyLabel} required><Input type="number" value={quantity} onChange={e => setQuantity(e.target.value)} /></Field>
            </div>
            {type === ConsumableTxnType.Issued && (
                <Field label="Issued To" hint="Optional">
                    <Select value={issuedToId} onChange={e => setIssuedToId(e.target.value)}>
                        <option value="">Not specified</option>
                        {employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                    </Select>
                </Field>
            )}
            {type === ConsumableTxnType.Received && (
                <Field label="Reference No." hint="Optional, e.g. a GRN/invoice number">
                    <Input value={refNo} onChange={e => setRefNo(e.target.value)} />
                </Field>
            )}
            {needsReason && (
                <Field label="Reason" required><TextArea rows={2} value={reason} onChange={e => setReason(e.target.value)} /></Field>
            )}
            <div className="flex justify-end">
                <PrimaryButton
                    disabled={!quantity || (needsReason && !reason.trim())}
                    onClick={() => {
                        onSubmit(type, Number(quantity), {
                            issuedToId: type === ConsumableTxnType.Issued ? (issuedToId || undefined) : undefined,
                            reason: needsReason ? reason : undefined,
                            refNo: type === ConsumableTxnType.Received ? (refNo || undefined) : undefined,
                        });
                        setQuantity(''); setReason(''); setRefNo(''); setIssuedToId('');
                    }}
                >
                    Record Movement
                </PrimaryButton>
            </div>
            <p className="text-xs text-text-light">{item.quantityOnHand} {item.unit} currently on hand.</p>
        </div>
    );
};

const EditItemForm: React.FC<{
    item: ConsumableItem;
    locations: { id: string; name: string }[];
    departments: { id: string; name: string }[];
    onSubmit: (patch: { name?: string; category?: string; unit?: string; locationId?: string; departmentId?: string; unitCost?: number; reorderLevel?: number; remarks?: string }) => void;
}> = ({ item, locations, departments, onSubmit }) => {
    const [name, setName] = useState(item.name);
    const [category, setCategory] = useState(item.category);
    const [unit, setUnit] = useState(item.unit);
    const [locationId, setLocationId] = useState(item.locationId);
    const [departmentId, setDepartmentId] = useState(item.departmentId || '');
    const [unitCost, setUnitCost] = useState(item.unitCost);
    const [reorderLevel, setReorderLevel] = useState(item.reorderLevel ?? 0);
    const [remarks, setRemarks] = useState(item.remarks || '');

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
                <Field label="Item Name" required><Input value={name} onChange={e => setName(e.target.value)} /></Field>
                <Field label="Category">
                    <Select value={category} onChange={e => setCategory(e.target.value)}>
                        {CONSUMABLE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                    </Select>
                </Field>
                <Field label="Unit" required><Input value={unit} onChange={e => setUnit(e.target.value)} /></Field>
                <Field label="Unit Cost (₹)" required><Input type="number" value={unitCost} onChange={e => setUnitCost(Number(e.target.value))} /></Field>
                <Field label="Location" required>
                    <Select value={locationId} onChange={e => setLocationId(e.target.value)}>
                        {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </Select>
                </Field>
                <Field label="Department" hint="Optional">
                    <Select value={departmentId} onChange={e => setDepartmentId(e.target.value)}>
                        <option value="">Not specified</option>
                        {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </Select>
                </Field>
                <Field label="Reorder Level" hint="Optional -- flags Low Stock at or below this">
                    <Input type="number" value={reorderLevel} onChange={e => setReorderLevel(Number(e.target.value))} />
                </Field>
            </div>
            <Field label="Remarks"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
            <div className="flex justify-end">
                <PrimaryButton
                    disabled={!name.trim() || !unit.trim()}
                    onClick={() => onSubmit({
                        name, category, unit, locationId,
                        departmentId: departmentId || undefined,
                        unitCost, reorderLevel: reorderLevel || undefined,
                        remarks: remarks || undefined,
                    })}
                >
                    Save Changes
                </PrimaryButton>
            </div>
        </div>
    );
};

const NewItemForm: React.FC<{
    locations: { id: string; name: string }[];
    departments: { id: string; name: string }[];
    onSubmit: (draft: { name: string; category: string; unit: string; locationId: string; departmentId?: string; unitCost: number; reorderLevel?: number; remarks?: string }) => void;
}> = ({ locations, departments, onSubmit }) => {
    const [name, setName] = useState('');
    const [category, setCategory] = useState(CONSUMABLE_CATEGORIES[0]);
    const [unit, setUnit] = useState('Nos');
    const [locationId, setLocationId] = useState(locations[0]?.id || '');
    const [departmentId, setDepartmentId] = useState('');
    const [unitCost, setUnitCost] = useState(0);
    const [reorderLevel, setReorderLevel] = useState(0);
    const [remarks, setRemarks] = useState('');

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
                <Field label="Item Name" required><Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. USB Keyboard" /></Field>
                <Field label="Category">
                    <Select value={category} onChange={e => setCategory(e.target.value)}>
                        {CONSUMABLE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                    </Select>
                </Field>
                <Field label="Unit" required hint="e.g. Nos, Box, Ltr, Pack"><Input value={unit} onChange={e => setUnit(e.target.value)} /></Field>
                <Field label="Unit Cost (₹)" required><Input type="number" value={unitCost} onChange={e => setUnitCost(Number(e.target.value))} /></Field>
                <Field label="Location" required>
                    <Select value={locationId} onChange={e => setLocationId(e.target.value)}>
                        <option value="">Select Location</option>
                        {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </Select>
                </Field>
                <Field label="Department" hint="Optional">
                    <Select value={departmentId} onChange={e => setDepartmentId(e.target.value)}>
                        <option value="">Not specified</option>
                        {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </Select>
                </Field>
                <Field label="Reorder Level" hint="Optional -- flags Low Stock at or below this">
                    <Input type="number" value={reorderLevel} onChange={e => setReorderLevel(Number(e.target.value))} />
                </Field>
            </div>
            <Field label="Remarks" hint="Optional"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
            <div className="flex justify-end">
                <PrimaryButton
                    disabled={!name.trim() || !unit.trim() || !locationId}
                    onClick={() => onSubmit({
                        name, category, unit, locationId,
                        departmentId: departmentId || undefined,
                        unitCost, reorderLevel: reorderLevel || undefined,
                        remarks: remarks || undefined,
                    })}
                >
                    Add Item
                </PrimaryButton>
            </div>
        </div>
    );
};

export default Consumables;
import React, { useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { InventoryItem, InventoryStatus } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { Modal } from '../components/ui/Overlay';
import { Field, Input, Select, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import ErrorNotice from '../components/ui/ErrorNotice';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
import { PageKey } from '../components/layout/nav';
import { canMoveToInventory, isInInventory, resolveAssignmentDepartment, validateAssignment } from '../lib/inventory';

type Tab = 'stock' | 'assigned';

// Goods received on a GRN wait here. Assigning a unit to an employee or a department turns it into
// an asset (it appears in the Asset Register, capitalised and depreciating from the assignment
// date). The asset tag was already issued at GRN time and does not change.
const Inventory: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
  const { state, currentUser, assignInventoryItem, moveAssetsToInventory } = useAssetStore();
  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'grns');
  const showToast = useToast();
  const { assets, categories, locations, departments, employees, vendors } = state;
  const inventoryItems = state.inventoryItems ?? [];

  const [tab, setTab] = useState<Tab>('stock');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [assigning, setAssigning] = useState<InventoryItem | null>(null);
  const [confirmMove, setConfirmMove] = useState(false);
  const movedIds = useMemo(() => new Set(inventoryItems.map(i => i.legacyAssetId).filter(Boolean) as string[]), [inventoryItems]);
  const movable = useMemo(() => assets.filter(a => canMoveToInventory(a, movedIds)), [assets, movedIds]);

  const stock = useMemo(() => inventoryItems.filter(i => isInInventory(i, assets)), [inventoryItems, assets]);
  const assigned = useMemo(() => inventoryItems.filter(i => !isInInventory(i, assets)), [inventoryItems, assets]);
  const list = tab === 'stock' ? stock : assigned;

  const nameOf = (id: string | undefined, arr: { id: string; name: string }[]) => arr.find(x => x.id === id)?.name || '—';
  const q = search.trim().toLowerCase();
  const filtered = list
    .filter(i => categoryFilter === 'all' || i.categoryId === categoryFilter)
    .filter(i => !q || `${i.itemTag} ${i.name} ${i.serialNumber} ${i.grnNo} ${i.poNo || ''}`.toLowerCase().includes(q));
  const { pageItems, ...pager } = usePagination(filtered, { resetKey: `${tab}|${search}|${categoryFilter}` });
  const stockValue = stock.reduce((sum, i) => sum + i.purchaseCost, 0);

  return (
    <div>
      <ListToolbar title="Inventory" count={filtered.length}>
        <Input placeholder="Search tag, name, serial, GRN…" value={search} onChange={e => setSearch(e.target.value)} className="w-64" />
        <FilterSelect value={categoryFilter} onChange={setCategoryFilter} options={[{ value: 'all', label: 'All categories' }, ...categories.map(c => ({ value: c.id, label: c.name }))]} />
      </ListToolbar>

      <p className="text-sm text-text-light mb-3 max-w-3xl">
        Goods received on a GRN wait here. Assign a unit to an employee or a department to make it an asset:
        it moves to the Asset Register and depreciation starts from the assignment date.
      </p>

      {canEdit && movable.length > 0 && (
        <div className="mb-4 flex items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm text-amber-900">
            <b>{movable.length}</b> unassigned asset{movable.length === 1 ? ' is' : 's are'} still in the Asset Register with status "In Store". They belong here until they are assigned.
          </p>
          <PrimaryButton onClick={() => setConfirmMove(true)}>Move to Inventory</PrimaryButton>
        </div>
      )}

      <div className="flex items-center gap-2 mb-4">
        {([['stock', `In Inventory (${stock.length})`], ['assigned', `Assigned (${assigned.length})`]] as [Tab, string][]).map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium border ${tab === key ? 'bg-primary text-white border-primary' : 'bg-white text-text-light border-border hover:bg-slate-50'}`}>
            {label}
          </button>
        ))}
        {tab === 'stock' && stock.length > 0 && <span className="text-sm text-text-light ml-2">Stock value: <b className="text-text-main">{formatCurrency(stockValue)}</b></span>}
      </div>

      {filtered.length === 0 ? (
        <TableCard><tbody><tr><td>
          <EmptyState icon="box" title={tab === 'stock' ? 'Nothing waiting in inventory' : 'No assigned items yet'}
            message={tab === 'stock' ? 'Items appear here when a Goods Receipt (GRN) is posted.' : 'Items you assign from inventory are listed here with who received them.'} />
        </td></tr></tbody></TableCard>
      ) : (
        <TableCard>
          <THead columns={tab === 'stock'
            ? ['Tag', 'Item', 'Category', 'Serial', 'GRN', 'Received', 'Cost', '']
            : ['Tag', 'Item', 'Assigned To', 'Department', 'Assigned On', 'Cost', '']} />
          <tbody>
            {pageItems.map(i => tab === 'stock' ? (
              <Tr key={i.id}>
                <Td className="font-mono text-xs">{i.itemTag}</Td>
                <Td className="font-medium">{i.name}</Td>
                <Td>{nameOf(i.categoryId, categories)}</Td>
                <Td className="text-xs">{i.serialNumber}</Td>
                <Td className="font-mono text-xs">{i.grnNo}</Td>
                <Td>{formatDate(i.receivedOn)}</Td>
                <Td className="font-medium">{formatCurrency(i.purchaseCost)}</Td>
                <Td>{canEdit && <button className="text-primary text-sm font-semibold" onClick={() => setAssigning(i)}>Assign</button>}</Td>
              </Tr>
            ) : (
              <Tr key={i.id}>
                <Td className="font-mono text-xs">{i.itemTag}</Td>
                <Td className="font-medium">{i.name}</Td>
                <Td>{i.assignedToEmployeeId ? nameOf(i.assignedToEmployeeId, employees) : '—'}</Td>
                <Td>{nameOf(i.assignedToDepartmentId || assets.find(a => a.id === i.assetId)?.departmentId, departments)}</Td>
                <Td>{i.assignedOn ? formatDate(i.assignedOn) : '—'}</Td>
                <Td>{formatCurrency(i.purchaseCost)}</Td>
                <Td><button className="text-primary text-sm font-semibold" onClick={() => onNavigate('assets')}>View asset</button></Td>
              </Tr>
            ))}
          </tbody>
        </TableCard>
      )}
      {filtered.length > 0 && (
        <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      )}

      <Modal isOpen={confirmMove} onClose={() => setConfirmMove(false)} title="Move unassigned assets to Inventory">
        <div className="space-y-3 text-sm">
          <p>This moves <b>{movable.length}</b> asset{movable.length === 1 ? '' : 's'} (status "In Store", nobody assigned, not leased) out of the Asset Register and into Inventory.</p>
          <ul className="list-disc pl-5 text-text-light space-y-1">
            <li>Nothing is deleted. Each asset is archived with its full history and tag.</li>
            <li>Depreciation stops while it sits in Inventory.</li>
            <li>When you assign one, the original asset comes back to the register with the same tag, and depreciation starts from the assignment date.</li>
          </ul>
          <div className="flex justify-end gap-3 pt-2">
            <SecondaryButton onClick={() => setConfirmMove(false)}>Cancel</SecondaryButton>
            <PrimaryButton onClick={() => {
              const res = moveAssetsToInventory();
              setConfirmMove(false);
              if (res.ok) showToast(`${res.moved} asset${res.moved === 1 ? '' : 's'} moved to Inventory.`);
              else showToast(res.error || 'Could not move the assets.', 'error');
            }}>Move {movable.length} to Inventory</PrimaryButton>
          </div>
        </div>
      </Modal>

      <Modal isOpen={!!assigning} onClose={() => setAssigning(null)} title="Assign & Capitalise">
        {assigning && (
          <AssignForm
            item={assigning}
            employees={employees}
            departments={departments}
            locations={locations}
            vendorName={nameOf(assigning.vendorId, vendors)}
            onSubmit={async input => {
              const res = await assignInventoryItem(assigning.id, input);
              if (res.ok) {
                showToast(`${assigning.itemTag} is now an asset and appears in the Asset Register.`);
                setAssigning(null);
              }
              return res;
            }}
          />
        )}
      </Modal>
    </div>
  );
};

const AssignForm: React.FC<{
  item: InventoryItem;
  employees: { id: string; name: string; code: string; departmentId: string }[];
  departments: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  vendorName: string;
  onSubmit: (input: { employeeId?: string; departmentId?: string; locationId: string; assignedOn: string }) => Promise<{ ok: boolean; error?: string }>;
}> = ({ item, employees, departments, locations, vendorName, onSubmit }) => {
  const [employeeId, setEmployeeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [locationId, setLocationId] = useState(item.locationId);
  const [assignedOn, setAssignedOn] = useState(today() < item.receivedOn ? item.receivedOn : today());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const input = { employeeId: employeeId || undefined, departmentId: departmentId || undefined, locationId, assignedOn };
  const problem = validateAssignment(item, input, employees, today());
  const bookedTo = resolveAssignmentDepartment(item, input, employees);

  const submit = async () => {
    setError(null);
    setSaving(true);
    const res = await onSubmit(input);
    setSaving(false);
    if (!res.ok) setError(res.error || 'Could not assign this item.');
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-slate-50 border border-border p-3 text-sm">
        <p className="font-medium">{item.name} <span className="font-mono text-xs text-text-light">({item.itemTag})</span></p>
        <p className="text-text-light text-xs mt-0.5">{formatCurrency(item.purchaseCost)} · {item.grnNo} · received {formatDate(item.receivedOn)}{vendorName !== '—' ? ` · ${vendorName}` : ''}</p>
      </div>
      <Field label="Assign to employee" hint="Choose an employee, a department, or both.">
        <Select value={employeeId} onChange={e => setEmployeeId(e.target.value)}>
          <option value="">— none —</option>
          {employees.map(e => <option key={e.id} value={e.id}>{e.name} ({e.code})</option>)}
        </Select>
      </Field>
      <Field label="Assign to department">
        <Select value={departmentId} onChange={e => setDepartmentId(e.target.value)}>
          <option value="">— none —</option>
          {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Location of use">
          <Select value={locationId} onChange={e => setLocationId(e.target.value)}>
            {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="Put to use on" hint="Depreciation starts from this date.">
          <Input type="date" value={assignedOn} min={item.receivedOn} max={today()} onChange={e => setAssignedOn(e.target.value)} />
        </Field>
      </div>
      {(employeeId || departmentId) && (
        <p className="text-xs text-text-light">Booked to department: <b>{departments.find(d => d.id === bookedTo)?.name || '—'}</b></p>
      )}
      {!error && problem && (employeeId || departmentId) && <p className="text-xs text-red-600">{problem}</p>}
      <ErrorNotice message={error} onClose={() => setError(null)} />
      <div className="flex justify-end gap-3 pt-2">
        <PrimaryButton icon={<Icon name="check" className="w-4 h-4" />} disabled={saving || !!problem} onClick={submit}>
          {saving ? 'Saving…' : 'Assign & make asset'}
        </PrimaryButton>
      </div>
    </div>
  );
};

export default Inventory;
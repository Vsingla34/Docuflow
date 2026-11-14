import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAssetStore } from '../store/AssetStore';
import { AssetCategory, DepreciationInput, DepreciationRateRule, Project, ProjectStatus, ProjectEntry, PurchaseOrder } from '../types';
import DepreciationFields from '../components/ui/DepreciationFields';
import { defaultDepreciationFor, sameDepreciation, validateDepreciationInput } from '../lib/depreciationInput';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { StatusBadge, Pill } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today, uid } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { PAGE_PATHS } from '../components/layout/nav';
// AUDIT fix B8 ("CWIP is thin ... Entries are manual only (no link to PO, GRN or invoices)"):
// an expenditure entry can now be sourced from an existing Purchase Order instead of typed in
// by hand, and shows that PO's document number against the entry, deep-linking to it.
import {
  buildEntryFromPo, isPoAlreadyLinked, isPoLinkable, AssetAllocation,
  projectAgeDays, projectAgeingBucket, ProjectAgeingBucket,
} from '../lib/projects';

const Projects: React.FC = () => {
  const { state, currentUser, createProject, addProjectEntry, completeProject } = useAssetStore();
  const showToast = useToast();
  const navigate = useNavigate();
  const { projects = [], locations = [], categories = [], departments = [], employees = [], assets = [], purchaseOrders = [], vendors = [] } = state;

  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<Project | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [entryOpen, setEntryOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);

  const customRole = currentUser.customRoleId ? state.customRoles?.find(r => r.id === currentUser.customRoleId) : null;
  const canEdit = customRole ? customRole.permissions.projects?.edit : true; // Default true as Projects is an OPS restricted page normally

  const filtered = statusFilter === 'all' ? projects : projects.filter(p => p.status === statusFilter);
  // AUDIT fix D2: see lib/pagination.ts.
  const { pageItems: pagedProjects, ...pager } = usePagination(filtered, { resetKey: statusFilter });
  const selectedLive = selected ? projects.find(p => p.id === selected.id) || selected : null;

  const getManagerName = (id: string) => employees.find(e => e.id === id)?.name || id;
  const getLocationName = (id: string) => locations.find(l => l.id === id)?.name || id;

  // AUDIT fix B8 ("CWIP ageing report"): how long each still-open (Draft/In Progress) project
  // has been sitting uncapitalised, bucketed the way an ageing report reads everywhere else in
  // this app (a count per band, not a list of raw day counts).
  const openProjects = projects.filter(p => p.status === ProjectStatus.Draft || p.status === ProjectStatus.InProgress);
  const AGEING_BUCKETS: ProjectAgeingBucket[] = ['0-30', '31-60', '61-90', '90+'];
  const ageingCounts = AGEING_BUCKETS.reduce((acc, bucket) => {
    acc[bucket] = openProjects.filter(p => projectAgeingBucket(projectAgeDays(p)) === bucket).length;
    return acc;
  }, {} as Record<ProjectAgeingBucket, number>);

  return (
    <div>
      <ListToolbar title="Projects (CWIP)" count={filtered.length}>
        <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(ProjectStatus).map(s => ({ value: s, label: s }))]} />
        {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Project</PrimaryButton>}
      </ListToolbar>

      {openProjects.length > 0 && (
        <div className="grid grid-cols-4 gap-3 mb-4">
          {AGEING_BUCKETS.map(bucket => (
            <div key={bucket} className={`rounded-lg border p-3 ${bucket === '90+' && ageingCounts[bucket] > 0 ? 'border-red-200 bg-red-50' : 'border-border bg-white'}`}>
              <p className="text-xs text-text-light">{bucket === '90+' ? '90+ days open' : `${bucket} days open`}</p>
              <p className={`text-xl font-semibold ${bucket === '90+' && ageingCounts[bucket] > 0 ? 'text-red-600' : 'text-text-main'}`}>{ageingCounts[bucket]}</p>
            </div>
          ))}
        </div>
      )}

      {filtered.length === 0 ? <EmptyState icon="hammer" title="No projects found" /> : (
        <TableCard>
          <THead columns={['Project No.', 'Title', 'Location', 'Age', 'Budget', 'Spent', 'Progress', 'Status', '']} />
          <tbody>
            {pagedProjects.map(p => {
              const pct = p.budget > 0 ? Math.min(100, Math.round((p.totalSpent / p.budget) * 100)) : 0;
              const isOpen = p.status === ProjectStatus.Draft || p.status === ProjectStatus.InProgress;
              const ageDays = projectAgeDays(p);
              return (
                <Tr key={p.id} onClick={() => setSelected(p)}>
                  <Td className="font-mono text-xs">{p.projectNo}</Td>
                  <Td className="font-semibold">{p.title}</Td>
                  <Td>{getLocationName(p.locationId)}</Td>
                  <Td>
                    {isOpen ? (
                      <Pill label={`${ageDays}d`} tone={projectAgeingBucket(ageDays) === '90+' ? 'red' : projectAgeingBucket(ageDays) === '61-90' ? 'amber' : 'gray'} />
                    ) : <span className="text-text-light text-xs">—</span>}
                  </Td>
                  <Td>{formatCurrency(p.budget)}</Td>
                  <Td>{formatCurrency(p.totalSpent)}</Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 bg-slate-200 h-2 rounded-full overflow-hidden">
                        <div className={`h-full ${pct > 100 ? 'bg-red-500' : 'bg-primary'}`} style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                      <span className="text-xs text-text-light w-8 text-right">{pct}%</span>
                    </div>
                  </Td>
                  <Td><StatusBadge status={p.status as any} /></Td>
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

      <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.title || ''} subtitle={selectedLive?.projectNo}>
        {selectedLive && (
          <>
            <StatusBadge status={selectedLive.status as any} />
            <p className="text-sm text-text-light mt-2">{selectedLive.description}</p>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm mt-4">
              <dt className="text-text-light">Manager</dt><dd className="text-right font-medium">{getManagerName(selectedLive.managerId)}</dd>
              <dt className="text-text-light">Location</dt><dd className="text-right font-medium">{getLocationName(selectedLive.locationId)}</dd>
              <dt className="text-text-light">Start Date</dt><dd className="text-right font-medium">{formatDate(selectedLive.startDate)}</dd>
              {selectedLive.endDate && <><dt className="text-text-light">Target End Date</dt><dd className="text-right font-medium">{formatDate(selectedLive.endDate)}</dd></>}
              <dt className="text-text-light">Budget</dt><dd className="text-right font-medium text-emerald-600">{formatCurrency(selectedLive.budget)}</dd>
              <dt className="text-text-light">Total Spent</dt><dd className={`text-right font-medium ${selectedLive.totalSpent > selectedLive.budget ? 'text-red-600' : 'text-primary'}`}>{formatCurrency(selectedLive.totalSpent)}</dd>
            </dl>

            <section className="mt-6">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold">Expenditure Entries</h3>
                {canEdit && (selectedLive.status === ProjectStatus.Draft || selectedLive.status === ProjectStatus.InProgress) && (
                  <button className="text-xs text-primary font-medium hover:underline flex items-center gap-1" onClick={() => setEntryOpen(true)}>
                    <Icon name="plus" className="w-3 h-3" /> Add Entry
                  </button>
                )}
              </div>
              {selectedLive.entries.length === 0 ? (
                <p className="text-sm text-text-light italic">No expenses recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {selectedLive.entries.map(e => (
                    <div key={e.id} className="border border-border rounded-lg p-3 text-sm flex justify-between items-center bg-slate-50">
                      <div>
                        <p className="font-medium flex items-center gap-2">
                          {e.description}
                          {/* AUDIT fix B8: the PO (series) this entry was sourced from, shown
                             on the entry itself instead of leaving it an untraceable manual
                             figure -- clicking it deep-links straight to that PO's own drawer
                             on the Purchase Orders page (see PurchaseOrders.tsx's `?po=`
                             handling), the same pattern Asset Tag Lookup already uses for
                             `?asset=`. */}
                          {e.poId && e.poNo && (
                            <button
                              type="button"
                              onClick={ev => { ev.stopPropagation(); navigate(`${PAGE_PATHS.purchaseOrders}?po=${encodeURIComponent(e.poId!)}`); }}
                              className="hover:underline"
                              title={`Open ${e.poNo}`}
                            >
                              <Pill label={e.poNo} tone="blue" />
                            </button>
                          )}
                        </p>
                        <p className="text-xs text-text-light">{formatDate(e.date)} · by {e.recordedBy}</p>
                      </div>
                      <span className="font-semibold">{formatCurrency(e.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {canEdit && (selectedLive.status === ProjectStatus.Draft || selectedLive.status === ProjectStatus.InProgress) && (
              <div className="mt-8 pt-4 border-t border-border flex justify-end gap-3">
                <PrimaryButton icon={<Icon name="check" className="w-4 h-4" />} onClick={() => setCompleteOpen(true)}>Complete & Capitalise</PrimaryButton>
              </div>
            )}

            {selectedLive.status === ProjectStatus.Completed && (selectedLive.resultAssetIds?.length || selectedLive.resultAssetId) && (
              <div className="mt-6 p-4 bg-emerald-50 border border-emerald-100 rounded-lg text-sm text-emerald-800">
                <p className="font-semibold mb-1 flex items-center gap-2"><Icon name="checkCircle" className="w-4 h-4" /> Capitalised to Asset Register</p>
                {/* AUDIT fix B8 ("split into multiple assets"): a project completed before this
                   fix only ever has resultAssetId -- fall back to treating that as a one-item list. */}
                {(selectedLive.resultAssetIds || (selectedLive.resultAssetId ? [selectedLive.resultAssetId] : [])).map(id => (
                  <p key={id}>Asset Tag: <span className="font-mono font-medium">{assets.find(a => a.id === id)?.assetTag}</span></p>
                ))}
                <p>Capitalised On: <span className="font-medium">{formatDate(selectedLive.completedOn || '')}</span></p>
              </div>
            )}
          </>
        )}
      </Drawer>

      <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Project (CWIP)">
        <NewProjectForm
          locations={locations}
          employees={employees}
          onSubmit={async draft => {
            try {
              await createProject(draft);
              showToast('Project created.', 'success');
              setNewOpen(false);
            } catch (e) {
              showToast(e instanceof Error ? e.message : 'Could not create project.', 'error');
            }
          }}
        />
      </Modal>

      {selectedLive && (
        <Modal isOpen={entryOpen} onClose={() => setEntryOpen(false)} title="Add Expenditure">
          <ProjectEntryForm
            purchaseOrders={purchaseOrders.filter(po => isPoLinkable(po) && !isPoAlreadyLinked(selectedLive, po.id))}
            vendors={vendors}
            onSubmit={(entry) => {
              const res = addProjectEntry(selectedLive.id, entry);
              if (!res.ok) {
                // AUDIT fix B8 ("addProjectEntry has no budget overspend check"): a plain
                // failure stays a failure, but an overBudget one offers an explicit override
                // instead of just blocking outright -- the project's budget is a planning
                // figure the manager set, not an approval limit someone else enforces.
                if (res.overBudget && window.confirm(`${res.error} Record it anyway?`)) {
                  const forced = addProjectEntry(selectedLive.id, entry, { force: true });
                  if (!forced.ok) { showToast(forced.error || 'Could not add entry.', 'error'); return; }
                  showToast('Expense added (over budget).', 'success');
                  setEntryOpen(false);
                  return;
                }
                showToast(res.error || 'Could not add entry.', 'error');
                return;
              }
              showToast('Expense added.', 'success');
              setEntryOpen(false);
            }}
          />
        </Modal>
      )}

      {selectedLive && (
        <Modal isOpen={completeOpen} onClose={() => setCompleteOpen(false)} title="Complete & Capitalise">
          <CompleteProjectForm
            categories={categories}
            depreciationRateRules={state.depreciationRateRules}
            departments={departments}
            locations={locations}
            defaultLocationId={selectedLive.locationId}
            startDate={selectedLive.startDate}
            totalCost={selectedLive.totalSpent}
            onSubmit={async (allocations, capitalizationDate) => {
              try {
                const res = await completeProject(selectedLive.id, allocations, capitalizationDate);
                if (!res.ok) { showToast(res.error || 'Could not capitalise project.', 'error'); return; }
                showToast(res.ids && res.ids.length > 1 ? `Project capitalised as ${res.ids.length} new assets.` : 'Project capitalised as new Asset.', 'success');
                setCompleteOpen(false);
              } catch (e) {
                showToast(e instanceof Error ? e.message : 'Could not capitalise project.', 'error');
              }
            }}
          />
        </Modal>
      )}
    </div>
  );
};

const NewProjectForm: React.FC<{
  locations: { id: string; name: string }[];
  employees: { id: string; name: string }[];
  onSubmit: (draft: Omit<Project, 'id' | 'projectNo' | 'status' | 'totalSpent' | 'entries' | 'createdOn'>) => void;
}> = ({ locations, employees, onSubmit }) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [budget, setBudget] = useState(0);
  const [managerId, setManagerId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState('');

  return (
    <div className="space-y-4">
      <Field label="Project Title" required><Input value={title} onChange={e => setTitle(e.target.value)} /></Field>
      <Field label="Description"><TextArea rows={2} value={description} onChange={e => setDescription(e.target.value)} /></Field>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Budget" required><Input type="number" value={budget} onChange={e => setBudget(Number(e.target.value))} min={0} /></Field>
        <Field label="Manager" required>
          <Select value={managerId} onChange={e => setManagerId(e.target.value)}>
            <option value="">Select Manager</option>
            {employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        </Field>
      </div>

      <Field label="Location" required>
        <Select value={locationId} onChange={e => setLocationId(e.target.value)}>
          <option value="">Select Location</option>
          {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Start Date" required><Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} /></Field>
        <Field label="Target End Date"><Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} /></Field>
      </div>

      <div className="flex justify-end pt-4">
        <PrimaryButton
          disabled={!title || !budget || !managerId || !locationId || !startDate}
          onClick={() => onSubmit({ title, description, budget, managerId, locationId, startDate, endDate: endDate || undefined })}
        >
          Create Project
        </PrimaryButton>
      </div>
    </div>
  );
};

const ProjectEntryForm: React.FC<{
  // AUDIT fix B8: the list of Purchase Orders eligible to be linked -- already filtered by the
  // caller to ones that have actually been placed (not Draft/Pending/Rejected/Cancelled) and
  // aren't already linked to another entry on this project.
  purchaseOrders: PurchaseOrder[];
  vendors: { id: string; name: string }[];
  onSubmit: (entry: Omit<ProjectEntry, 'id' | 'recordedBy'>) => void;
}> = ({ purchaseOrders, vendors, onSubmit }) => {
  const [source, setSource] = useState<'Manual' | 'PurchaseOrder'>('Manual');
  const [poId, setPoId] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(today());

  const vendorName = (id: string) => vendors.find(v => v.id === id)?.name;

  const applyPo = (id: string) => {
    setPoId(id);
    const po = purchaseOrders.find(p => p.id === id);
    if (!po) return;
    const built = buildEntryFromPo(po, vendorName(po.vendorId));
    setDescription(built.description);
    setAmount(built.amount);
    setDate(built.date);
  };

  const selectedPo = purchaseOrders.find(p => p.id === poId);

  return (
    <div className="space-y-4">
      <Field label="Source" required>
        <Select
          value={source}
          onChange={e => {
            const next = e.target.value as 'Manual' | 'PurchaseOrder';
            setSource(next);
            if (next === 'Manual') { setPoId(''); setDescription(''); setAmount(0); setDate(today()); }
          }}
        >
          <option value="Manual">Manual Expense</option>
          <option value="PurchaseOrder">From Purchase Order</option>
        </Select>
      </Field>

      {source === 'PurchaseOrder' && (
        <Field label="Purchase Order" required>
          {purchaseOrders.length === 0 ? (
            <p className="text-sm text-text-light italic">No eligible Purchase Order available to link -- it must be Approved or further along, and not already linked to another entry on this project.</p>
          ) : (
            <Select value={poId} onChange={e => applyPo(e.target.value)}>
              <option value="">Select Purchase Order</option>
              {purchaseOrders.map(po => (
                <option key={po.id} value={po.id}>{po.poNo} · {vendorName(po.vendorId) || po.vendorId} · {formatCurrency(po.grandTotal)}</option>
              ))}
            </Select>
          )}
        </Field>
      )}

      <Field label="Date" required><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="Description / Particulars" required><Input value={description} onChange={e => setDescription(e.target.value)} placeholder="e.g. Cabin woodwork" /></Field>
      <Field label="Amount Spent" required><Input type="number" value={amount} onChange={e => setAmount(Number(e.target.value))} min={0} /></Field>
      <div className="flex justify-end pt-4">
        <PrimaryButton
          disabled={!description || amount <= 0 || !date || (source === 'PurchaseOrder' && !selectedPo)}
          onClick={() => onSubmit(
            source === 'PurchaseOrder' && selectedPo
              ? { description, amount, date, source: 'PurchaseOrder', poId: selectedPo.id, poNo: selectedPo.poNo }
              : { description, amount, date, source: 'Manual' },
          )}
        >
          Record Expense
        </PrimaryButton>
      </div>
    </div>
  );
};

// AUDIT fix B8 ("split into multiple assets" / "Capitalisation date is forced to today"): one
// row per asset the project capitalises into (at least one, defaulting to one that pre-fills the
// whole amount so the common single-asset case needs no extra clicks), each with its own
// category/department/location and a share of the total that must add up to exactly totalCost,
// plus a capitalisation date input instead of an implicit "today".
interface AllocationRow extends AssetAllocation { key: string; depEdited?: boolean }

const CompleteProjectForm: React.FC<{
  categories: AssetCategory[];
  depreciationRateRules: DepreciationRateRule[];
  departments: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  defaultLocationId: string;
  startDate: string;
  totalCost: number;
  onSubmit: (allocations: AssetAllocation[], capitalizationDate: string) => void;
}> = ({ categories, depreciationRateRules, departments, locations, defaultLocationId, startDate, totalCost, onSubmit }) => {
  const [rows, setRows] = useState<AllocationRow[]>([
    { key: uid('alloc'), categoryId: '', locationId: defaultLocationId, departmentId: '', amount: totalCost },
  ]);
  const [capitalizationDate, setCapitalizationDate] = useState(today());

  const updateRow = (key: string, patch: Partial<AllocationRow>) => setRows(prev => prev.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => setRows(prev => [...prev, { key: uid('alloc'), categoryId: '', locationId: defaultLocationId, departmentId: '', amount: 0 }]);
  const removeRow = (key: string) => setRows(prev => (prev.length > 1 ? prev.filter(r => r.key !== key) : prev));

  const allocatedTotal = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const remaining = totalCost - allocatedTotal;
  const sumMatches = Math.abs(remaining) < 0.01;
  const depFor = (r: AllocationRow): DepreciationInput => {
    if (r.depreciation) return r.depreciation;
    const d = defaultDepreciationFor(categories.find(c => c.id === r.categoryId), depreciationRateRules);
    return { method: d.method, usefulLifeYears: d.usefulLifeYears, salvageValuePct: d.salvageValuePct };
  };
  const allRowsComplete = rows.every(r => r.categoryId && r.locationId && r.departmentId && r.amount > 0 && !validateDepreciationInput(depFor(r)));
  const dateValid = capitalizationDate >= startDate && capitalizationDate <= today();

  return (
    <div className="space-y-4">
      <div className="p-3 bg-slate-50 border border-border rounded-lg text-sm mb-4 flex justify-between items-center">
        <div>
          <p className="text-text-light mb-1">Total Capitalised Value</p>
          <p className="text-lg font-semibold">{formatCurrency(totalCost)}</p>
        </div>
        {!sumMatches && (
          <p className="text-xs text-red-600 font-medium">
            {remaining > 0 ? `${formatCurrency(remaining)} left to allocate` : `${formatCurrency(-remaining)} over-allocated`}
          </p>
        )}
      </div>

      <Field label="Capitalisation Date" required hint={`Must be on or after the project's start date (${formatDate(startDate)}) and not in the future.`}>
        <Input type="date" value={capitalizationDate} min={startDate} max={today()} onChange={e => setCapitalizationDate(e.target.value)} />
      </Field>

      <div className="space-y-3">
        {rows.map((row, i) => (
          <div key={row.key} className="border border-border rounded-lg p-3 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-text-light">{rows.length > 1 ? `Asset ${i + 1}` : 'Asset'}</p>
              {rows.length > 1 && (
                <button type="button" onClick={() => removeRow(row.key)} className="text-xs text-red-600 hover:underline">Remove</button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Asset Category" required>
                <Select value={row.categoryId} onChange={e => updateRow(row.key, { categoryId: e.target.value, depreciation: undefined })}>
                  <option value="">Select Category</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <Field label="Amount" required>
                <Input type="number" min={0} value={row.amount} onChange={e => updateRow(row.key, { amount: Number(e.target.value) })} />
              </Field>
              <Field label="Department" required>
                <Select value={row.departmentId} onChange={e => updateRow(row.key, { departmentId: e.target.value })}>
                  <option value="">Select Department</option>
                  {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              </Field>
              <Field label="Asset Location" required>
                <Select value={row.locationId} onChange={e => updateRow(row.key, { locationId: e.target.value })}>
                  <option value="">Select Location</option>
                  {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </Select>
              </Field>
            </div>
            {row.categoryId && (
              <DepreciationFields compact value={depFor(row)} category={categories.find(c => c.id === row.categoryId)} rules={depreciationRateRules}
                onChange={next => updateRow(row.key, { depreciation: next })} />
            )}
          </div>
        ))}
      </div>

      <button type="button" onClick={addRow} className="text-sm text-primary font-medium hover:underline flex items-center gap-1">
        <Icon name="plus" className="w-3.5 h-3.5" /> Split into another asset
      </button>

      <div className="flex justify-end pt-4">
        <PrimaryButton
          disabled={!allRowsComplete || !sumMatches || !dateValid}
          onClick={() => onSubmit(rows.map(({ key, depEdited: _e, ...rest }) => {
            const cat = categories.find(c => c.id === rest.categoryId);
            const d = defaultDepreciationFor(cat, depreciationRateRules);
            const same = !rest.depreciation || sameDepreciation(rest.depreciation, { method: d.method, usefulLifeYears: d.usefulLifeYears, salvageValuePct: d.salvageValuePct });
            return { ...rest, depreciation: same ? undefined : rest.depreciation };
          }), capitalizationDate)}
        >
          {rows.length > 1 ? `Capitalise ${rows.length} Assets` : 'Capitalise Asset'}
        </PrimaryButton>
      </div>
    </div>
  );
};

export default Projects;
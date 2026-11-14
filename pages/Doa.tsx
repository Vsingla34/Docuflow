import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { ApprovalDocType, ApproverType, CustomRole, DoaDelegation, DoaRule, Employee, UserRole } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, Checkbox, PrimaryButton, SecondaryButton, LinkButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today, uid } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';

const emptyRule = (): DoaRule => ({
  id: '', docType: ApprovalDocType.Requisition, level: 1, approverTitle: '', approverRole: UserRole.MANAGEMENT,
  // AUDIT fix A3: Role is the default -- a brand-new rule behaves exactly like every rule did
  // before this fix until someone deliberately narrows it.
  approverType: ApproverType.Role,
  minAmount: 0, maxAmount: null, categoryIds: [], locationIds: [], active: true, effectiveFrom: today(),
});

/** AUDIT fix A3: one line describing exactly who a rule resolves to, for the matrix table --
 *  this is what makes "any Management user can approve any department's requisition" visible
 *  and checkable at a glance, instead of hidden behind a role name that two very different
 *  approver titles both happen to share. */
const describeApprover = (rule: DoaRule, employees: Employee[], customRoles: CustomRole[]): string => {
  switch (rule.approverType) {
    case ApproverType.NamedUser:
      return employees.find(e => e.id === rule.approverUserId)?.name || 'Named user (not set)';
    case ApproverType.CustomRole:
      return customRoles.find(c => c.id === rule.approverCustomRoleId)?.name || 'Custom role (not set)';
    case ApproverType.RequesterManager:
      return "Requester's manager";
    case ApproverType.DepartmentHead:
      return 'Department head';
    case ApproverType.Role:
    default:
      return rule.approverRole;
  }
};

const Doa: React.FC = () => {
  const { state, currentUser, saveDoaRule, toggleDoaRule, saveDelegation, toggleDelegation } = useAssetStore();
  const showToast = useToast();
  const { doaRules, delegations, employees, categories, locations } = state;
  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'doa');
  // Phase 1.4: the authority matrix itself (who approves what, up to what amount) is Admin-only,
  // enforced in the database too (supabase/43_phase1_hardening.sql). Delegations stay open to
  // every approver, since delegating your own authority is part of the job.
  const canEditRules = canEdit && (currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.SUPERADMIN);

  const [tab, setTab] = useState<'matrix' | 'delegations'>('matrix');
  const [ruleModal, setRuleModal] = useState<DoaRule | null>(null);
  const [delModal, setDelModal] = useState<DoaDelegation | null>(null);

  const grouped = Object.values(ApprovalDocType).map(docType => ({ docType, rules: doaRules.filter(r => r.docType === docType).sort((a, b) => a.level - b.level) }));
  const empName = (id: string) => employees.find(e => e.id === id)?.name || '—';

  return (
    <div>
      <div className="flex gap-1 mb-5 bg-slate-200/60 p-1 rounded-lg w-fit">
        {(['matrix', 'delegations'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)} className={`px-4 py-1.5 text-sm font-semibold rounded-md capitalize transition-colors ${tab === t ? 'bg-white shadow-sm text-primary' : 'text-text-light'}`}>
            {t === 'matrix' ? 'Authority Matrix' : 'Delegations'}
          </button>
        ))}
      </div>

      {tab === 'matrix' ? (
        <>
          <ListToolbar title="Delegation of Authority Matrix" count={doaRules.length}>
            {canEditRules && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setRuleModal(emptyRule())}>New Rule</PrimaryButton>}
          </ListToolbar>
          <div className="space-y-6">
            {grouped.filter(g => g.rules.length > 0).map(g => (
              <div key={g.docType} className="bg-card rounded-xl shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-border bg-slate-50 font-semibold text-sm">{g.docType}</div>
                <table className="w-full text-left text-sm">
                  <THead columns={['Level', 'Title', 'Resolves To', 'Value Band', 'Scope', 'Active', '']} />
                  <tbody>
                    {g.rules.map(r => (
                      <Tr key={r.id}>
                        <Td>L{r.level}</Td>
                        <Td className="font-medium">{r.approverTitle}</Td>
                        {/* AUDIT fix A3: shows exactly who this rule resolves to -- a named
                            person, a custom role, the requester's manager, or a department head
                            -- not just a UserRole that several very different titles could all
                            map to. */}
                        <Td>{describeApprover(r, employees, state.customRoles || [])}</Td>
                        <Td>{formatCurrency(r.minAmount)} {r.maxAmount ? `– ${formatCurrency(r.maxAmount)}` : 'and above'}</Td>
                        <Td>
                          {r.categoryIds.length === 0 && r.locationIds.length === 0 ? <span className="text-text-light">All</span> : (
                            <div className="flex flex-wrap gap-1">
                              {r.categoryIds.map(id => <Pill key={id} label={categories.find(c => c.id === id)?.name || id} tone="blue" />)}
                              {r.locationIds.map(id => <Pill key={id} label={locations.find(l => l.id === id)?.name || id} tone="purple" />)}
                            </div>
                          )}
                        </Td>
                        <Td>
                          {canEditRules ? (
                            <button onClick={() => toggleDoaRule(r.id, !r.active)}>
                              <Pill label={r.active ? 'Active' : 'Inactive'} tone={r.active ? 'green' : 'gray'} />
                            </button>
                          ) : (
                            <Pill label={r.active ? 'Active' : 'Inactive'} tone={r.active ? 'green' : 'gray'} />
                          )}
                        </Td>
                        <Td>{canEditRules && <LinkButton onClick={() => setRuleModal(r)}>Edit</LinkButton>}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <ListToolbar title="Temporary Delegations" count={delegations.length}>
            {canEdit && (
              <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setDelModal({ id: '', fromEmployeeId: employees[0]?.id || '', toEmployeeId: employees[1]?.id || '', docTypes: [], fromDate: today(), toDate: today(), reason: '', active: true })}>
                New Delegation
              </PrimaryButton>
            )}
          </ListToolbar>
          {delegations.length === 0 ? <EmptyState icon="users" title="No delegations configured" /> : (
            <TableCard>
              <THead columns={['From', 'To', 'Document Types', 'Period', 'Reason', 'Active', '']} />
              <tbody>
                {delegations.map(d => (
                  <Tr key={d.id}>
                    <Td className="font-medium">{empName(d.fromEmployeeId)}</Td>
                    <Td className="font-medium">{empName(d.toEmployeeId)}</Td>
                    <Td><div className="flex flex-wrap gap-1">{d.docTypes.map(t => <Pill key={t} label={t} tone="blue" />)}</div></Td>
                    <Td>{formatDate(d.fromDate)} – {formatDate(d.toDate)}</Td>
                    <Td className="max-w-xs truncate">{d.reason}</Td>
                    <Td><button onClick={() => toggleDelegation(d.id, !d.active)}><Pill label={d.active ? 'Active' : 'Inactive'} tone={d.active ? 'green' : 'gray'} /></button></Td>
                    <Td><LinkButton onClick={() => setDelModal(d)}>Edit</LinkButton></Td>
                  </Tr>
                ))}
              </tbody>
            </TableCard>
          )}
        </>
      )}

      {ruleModal && (
        <RuleModal
          rule={ruleModal}
          categories={categories}
          locations={locations}
          employees={employees}
          customRoles={state.customRoles}
          onClose={() => setRuleModal(null)}
          onSave={rule => { saveDoaRule(rule); showToast('DOA rule saved.'); setRuleModal(null); }}
        />
      )}
      {delModal && (
        <DelegationModal
          delegation={delModal}
          employees={employees}
          onClose={() => setDelModal(null)}
          onSave={d => { saveDelegation(d); showToast('Delegation saved.'); setDelModal(null); }}
        />
      )}
    </div>
  );
};

const RuleModal: React.FC<{
  rule: DoaRule;
  categories: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  employees: Employee[];
  customRoles: CustomRole[];
  onClose: () => void;
  onSave: (r: DoaRule) => void;
}> = ({ rule, categories, locations, employees, customRoles, onClose, onSave }) => {
  const [form, setForm] = useState(rule);
  const toggleCat = (id: string) => setForm(f => ({ ...f, categoryIds: f.categoryIds.includes(id) ? f.categoryIds.filter(x => x !== id) : [...f.categoryIds, id] }));
  const toggleLoc = (id: string) => setForm(f => ({ ...f, locationIds: f.locationIds.includes(id) ? f.locationIds.filter(x => x !== id) : [...f.locationIds, id] }));
  // AUDIT fix A3: approverType defaults to Role for a rule saved before this fix existed.
  const approverType = form.approverType || ApproverType.Role;

  return (
    <Modal isOpen onClose={onClose} title={rule.id ? 'Edit DOA Rule' : 'New DOA Rule'} wide>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Document Type"><Select value={form.docType} onChange={e => setForm({ ...form, docType: e.target.value as ApprovalDocType })}>{Object.values(ApprovalDocType).map(t => <option key={t} value={t}>{t}</option>)}</Select></Field>
        <Field label="Level"><Input type="number" min={1} value={form.level} onChange={e => setForm({ ...form, level: Number(e.target.value) })} /></Field>
        <Field label="Approver Title" required><Input value={form.approverTitle} onChange={e => setForm({ ...form, approverTitle: e.target.value })} placeholder="e.g. Department Manager" /></Field>
        <Field label="Approver Role"><Select value={form.approverRole} onChange={e => setForm({ ...form, approverRole: e.target.value as UserRole })}><option value={UserRole.ADMIN}>Admin</option><option value={UserRole.MANAGEMENT}>Management</option></Select></Field>
        <Field label="Min Amount (₹)"><Input type="number" min={0} value={form.minAmount} onChange={e => setForm({ ...form, minAmount: Number(e.target.value) })} /></Field>
        <Field label="Max Amount (₹)" hint="Leave blank for 'and above'"><Input type="number" min={0} value={form.maxAmount ?? ''} onChange={e => setForm({ ...form, maxAmount: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <Field label="Effective From"><Input type="date" value={form.effectiveFrom} onChange={e => setForm({ ...form, effectiveFrom: e.target.value })} /></Field>
        <Field label="Active"><div className="pt-2"><Checkbox label="Rule is active" checked={form.active} onChange={v => setForm({ ...form, active: v })} /></div></Field>
      </div>

      <div className="border-t border-border pt-4 mt-4">
        {/* AUDIT fix A3 ("Fix: approver types: named user, custom role, requester's manager,
            department head. Resolve to named approvers at submission"): Role keeps today's
            exact behaviour (anyone with Approver Role above) -- this only narrows a step when
            that's genuinely what the rule should mean, e.g. a CFO-level step should name the
            CFO, not just "Management". */}
        <Field label="Resolves To" hint="Role: anyone holding the role above. Everything else narrows the step to one specific person, resolved when the document is submitted.">
          <Select value={approverType} onChange={e => setForm({ ...form, approverType: e.target.value as ApproverType, approverUserId: undefined, approverCustomRoleId: undefined })}>
            {Object.values(ApproverType).map(t => <option key={t} value={t}>{t}</option>)}
          </Select>
        </Field>
        {approverType === ApproverType.NamedUser && (
          <Field label="Named User" required className="mt-3">
            <Select value={form.approverUserId || ''} onChange={e => setForm({ ...form, approverUserId: e.target.value })}>
              <option value="">Select an employee…</option>
              {employees.map(e => <option key={e.id} value={e.id}>{e.name} ({e.designation})</option>)}
            </Select>
          </Field>
        )}
        {approverType === ApproverType.CustomRole && (
          <Field label="Custom Role" required className="mt-3">
            <Select value={form.approverCustomRoleId || ''} onChange={e => setForm({ ...form, approverCustomRoleId: e.target.value })}>
              <option value="">Select a custom role…</option>
              {customRoles.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        )}
        {approverType === ApproverType.RequesterManager && (
          <p className="text-xs text-text-light mt-2">
            Resolved from the requester's own Employee record (Reports To) when the document is submitted.
            If a requester has no manager on file, this falls back to Approver Role above.
          </p>
        )}
        {approverType === ApproverType.DepartmentHead && (
          <p className="text-xs text-text-light mt-2">
            Resolved from the document's department (Department → Head) when it's submitted.
            If the department has no head configured, this falls back to Approver Role above.
          </p>
        )}
      </div>
      <Field label="Scope to Categories (optional — empty = all)" className="mt-4">
        <div className="border border-border rounded-lg max-h-32 overflow-y-auto p-2 flex flex-wrap gap-1.5">
          {categories.map(c => (
            <button key={c.id} onClick={() => toggleCat(c.id)} type="button">
              <Pill label={c.name} tone={form.categoryIds.includes(c.id) ? 'blue' : 'gray'} />
            </button>
          ))}
        </div>
      </Field>
      <Field label="Scope to Locations (optional — empty = all)" className="mt-4">
        <div className="border border-border rounded-lg max-h-32 overflow-y-auto p-2 flex flex-wrap gap-1.5">
          {locations.map(l => (
            <button key={l.id} onClick={() => toggleLoc(l.id)} type="button">
              <Pill label={l.name} tone={form.locationIds.includes(l.id) ? 'purple' : 'gray'} />
            </button>
          ))}
        </div>
      </Field>
      <Field label="Notes" className="mt-4"><TextArea rows={2} value={form.notes || ''} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
      <div className="flex justify-end gap-3 pt-5">
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton
          disabled={!form.approverTitle
            || (approverType === ApproverType.NamedUser && !form.approverUserId)
            || (approverType === ApproverType.CustomRole && !form.approverCustomRoleId)}
          onClick={() => onSave({ ...form, id: form.id || uid('doa') })}
        >
          Save Rule
        </PrimaryButton>
      </div>
    </Modal>
  );
};

const DelegationModal: React.FC<{ delegation: DoaDelegation; employees: { id: string; name: string }[]; onClose: () => void; onSave: (d: DoaDelegation) => void }> = ({ delegation, employees, onClose, onSave }) => {
  const [form, setForm] = useState(delegation);
  const toggleType = (t: ApprovalDocType) => setForm(f => ({ ...f, docTypes: f.docTypes.includes(t) ? f.docTypes.filter(x => x !== t) : [...f.docTypes, t] }));

  return (
    <Modal isOpen onClose={onClose} title={delegation.id ? 'Edit Delegation' : 'New Delegation'} wide>
      <div className="grid grid-cols-2 gap-4">
        <Field label="From (delegating authority)"><Select value={form.fromEmployeeId} onChange={e => setForm({ ...form, fromEmployeeId: e.target.value })}>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
        <Field label="To (acting approver)"><Select value={form.toEmployeeId} onChange={e => setForm({ ...form, toEmployeeId: e.target.value })}>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
        <Field label="From Date"><Input type="date" value={form.fromDate} onChange={e => setForm({ ...form, fromDate: e.target.value })} /></Field>
        <Field label="To Date"><Input type="date" value={form.toDate} onChange={e => setForm({ ...form, toDate: e.target.value })} /></Field>
      </div>
      <Field label="Document Types Covered" className="mt-4">
        <div className="flex flex-wrap gap-1.5">
          {Object.values(ApprovalDocType).map(t => (
            <button key={t} onClick={() => toggleType(t)} type="button"><Pill label={t} tone={form.docTypes.includes(t) ? 'blue' : 'gray'} /></button>
          ))}
        </div>
      </Field>
      <Field label="Reason" className="mt-4"><TextArea rows={2} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></Field>
      <div className="flex justify-end gap-3 pt-5">
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton disabled={form.docTypes.length === 0 || !form.reason} onClick={() => onSave({ ...form, id: form.id || uid('del') })}>Save Delegation</PrimaryButton>
      </div>
    </Modal>
  );
};

export default Doa;
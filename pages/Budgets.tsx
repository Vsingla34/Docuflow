import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { Budget } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import { TwoStepDeleteButton } from '../components/ui/TwoStepDeleteButton';
import Icon from '../components/icons/Icon';
import { formatCurrency, fiscalYear, today } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
import { budgetSpend, budgetUtilizationPct, canManageBudgets, remainingBudget, validateBudgetDraft } from '../lib/budgets';

// AUDIT fix C9 ("capex budget check at requisition", the eighth of C9's remaining capabilities):
// the page this finding's own lib/budgets.ts header describes as missing -- see that file for
// the full writeup (how spend is computed, why it's advisory, scope cuts). Admin/Management/
// Superadmin set a department/category/fiscal-year allocation here; Requisitions reads them to
// warn (never block) a requester whose request would exceed one.
const Budgets: React.FC = () => {
    const { state, currentUser, currentCompany, saveBudget, deleteBudget } = useAssetStore();
    const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'budgets') && canManageBudgets(currentUser.role);
    const showToast = useToast();
    const { budgets, departments, categories } = state;
    const currentFy = fiscalYear(today(), currentCompany?.fiscalYearStartMonth);

    const [fyFilter, setFyFilter] = useState('all');
    const [newOpen, setNewOpen] = useState(false);
    const [editing, setEditing] = useState<Budget | null>(null);

    const fiscalYears = Array.from(new Set(budgets.map(b => b.fiscalYear))).sort().reverse();
    const filtered = fyFilter === 'all' ? budgets : budgets.filter(b => b.fiscalYear === fyFilter);
    const nameOf = (id: string | undefined, list: { id: string; name: string }[]) => (id ? list.find(x => x.id === id)?.name || '—' : 'All');

    return (
        <div>
            <ListToolbar title="Capex Budgets" count={filtered.length}>
                <FilterSelect
                    value={fyFilter}
                    onChange={setFyFilter}
                    options={[{ value: 'all', label: 'All fiscal years' }, ...fiscalYears.map(fy => ({ value: fy, label: `FY ${fy}` }))]}
                />
                {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Allocation</PrimaryButton>}
            </ListToolbar>

            {filtered.length === 0 ? (
                <EmptyState
                    icon="receipt"
                    title="No capex budgets set"
                    message={`Set a per-department and/or per-category allocation for a fiscal year (e.g. FY ${currentFy}) -- Requisitions will warn whenever a new request would push spend past it.`}
                />
            ) : (
                <TableCard>
                    <THead columns={['Fiscal Year', 'Department', 'Category', 'Allocation', 'Spent', 'Remaining', '']} />
                    <tbody>
                        {filtered.map(b => {
                            const spent = budgetSpend(b, state, currentCompany?.fiscalYearStartMonth);
                            const remaining = remainingBudget(b, spent);
                            const pct = budgetUtilizationPct(b, spent);
                            return (
                                <Tr key={b.id}>
                                    <Td className="font-mono text-xs">FY {b.fiscalYear}</Td>
                                    <Td>{nameOf(b.departmentId, departments)}</Td>
                                    <Td>{nameOf(b.categoryId, categories)}</Td>
                                    <Td>{formatCurrency(b.amount)}</Td>
                                    <Td>
                                        {formatCurrency(spent)}
                                        {pct >= 100 && <Pill label="Over Budget" tone="red" className="ml-2" />}
                                        {pct >= 80 && pct < 100 && <Pill label="Near Limit" tone="amber" className="ml-2" />}
                                    </Td>
                                    <Td className={remaining < 0 ? 'text-red-600 font-medium' : ''}>{formatCurrency(remaining)}</Td>
                                    <Td>
                                        {canEdit && (
                                            <div className="flex gap-2 justify-end">
                                                <button className="text-primary text-sm font-semibold" onClick={() => setEditing(b)}>Edit</button>
                                                <TwoStepDeleteButton label="Delete" confirmLabel="Confirm delete?" onConfirm={() => { deleteBudget(b.id); showToast('Budget allocation removed.'); }} />
                                            </div>
                                        )}
                                    </Td>
                                </Tr>
                            );
                        })}
                    </tbody>
                </TableCard>
            )}

            <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Capex Budget">
                <BudgetForm
                    departments={departments}
                    categories={categories}
                    defaultFiscalYear={currentFy}
                    onSubmit={draft => {
                        const validation = validateBudgetDraft(draft);
                        if (!validation.ok) { showToast(validation.error, 'error'); return; }
                        saveBudget(draft);
                        showToast('Budget allocation saved.');
                        setNewOpen(false);
                    }}
                />
            </Modal>

            {editing && (
                <Modal isOpen={!!editing} onClose={() => setEditing(null)} title={`Edit FY ${editing.fiscalYear} Budget`}>
                    <BudgetForm
                        departments={departments}
                        categories={categories}
                        defaultFiscalYear={editing.fiscalYear}
                        initial={editing}
                        onSubmit={draft => {
                            const validation = validateBudgetDraft(draft);
                            if (!validation.ok) { showToast(validation.error, 'error'); return; }
                            saveBudget({ ...draft, id: editing.id });
                            showToast('Budget allocation updated.');
                            setEditing(null);
                        }}
                    />
                </Modal>
            )}
        </div>
    );
};

const BudgetForm: React.FC<{
    departments: { id: string; name: string }[];
    categories: { id: string; name: string }[];
    defaultFiscalYear: string;
    initial?: Budget;
    onSubmit: (draft: Omit<Budget, 'id' | 'createdOn'>) => void;
}> = ({ departments, categories, defaultFiscalYear, initial, onSubmit }) => {
    const [fiscalYearValue, setFiscalYearValue] = useState(initial?.fiscalYear || defaultFiscalYear);
    const [departmentId, setDepartmentId] = useState(initial?.departmentId || '');
    const [categoryId, setCategoryId] = useState(initial?.categoryId || '');
    const [amount, setAmount] = useState(initial?.amount ?? 0);
    const [notes, setNotes] = useState(initial?.notes || '');

    const scopeError = !departmentId && !categoryId ? 'Set a department, a category, or both -- leaving everything blank would budget the entire company as one line.' : '';

    return (
        <div className="space-y-4">
            <Field label="Fiscal Year" required hint='e.g. "2026-27"'>
                <Input value={fiscalYearValue} onChange={e => setFiscalYearValue(e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
                <Field label="Department" hint="Optional -- blank covers every department">
                    <Select value={departmentId} onChange={e => setDepartmentId(e.target.value)}>
                        <option value="">All departments</option>
                        {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </Select>
                </Field>
                <Field label="Category" hint="Optional -- blank covers every category">
                    <Select value={categoryId} onChange={e => setCategoryId(e.target.value)}>
                        <option value="">All categories</option>
                        {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                </Field>
            </div>
            {scopeError && <p className="text-xs text-red-600">{scopeError}</p>}
            <Field label="Allocation (₹)" required><Input type="number" value={amount} onChange={e => setAmount(Number(e.target.value))} /></Field>
            <Field label="Notes" hint="Optional"><TextArea rows={2} value={notes} onChange={e => setNotes(e.target.value)} /></Field>
            <div className="flex justify-end">
                <PrimaryButton
                    disabled={!fiscalYearValue.trim() || !(amount > 0) || !!scopeError}
                    onClick={() => onSubmit({
                        fiscalYear: fiscalYearValue.trim(),
                        departmentId: departmentId || undefined,
                        categoryId: categoryId || undefined,
                        amount,
                        notes: notes || undefined,
                    })}
                >
                    Save Allocation
                </PrimaryButton>
            </div>
        </div>
    );
};

export default Budgets;
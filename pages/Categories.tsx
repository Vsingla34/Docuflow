import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { AssetCategory, AssetVariant, DepreciationMethod } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, Checkbox, PrimaryButton, SecondaryButton, LinkButton } from '../components/ui/FormControls';
import { CodeField } from '../components/ui/CodeField';
import { EmptyState } from '../components/ui/EmptyState';
import Icon from '../components/icons/Icon';
import { formatCurrency, uid } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';

const emptyCategory = (): AssetCategory => ({
  id: '', code: '', name: '', description: '', depreciationMethod: DepreciationMethod.SLM, usefulLifeYears: 5,
  salvageValuePct: 5, capitalizationThreshold: 5000, requiresAmc: false, requiresSerialNumber: true, trackComponents: false, active: true,
});

const emptyVariant = (categoryId: string): AssetVariant => ({
  id: '', categoryId, code: '', name: '', manufacturer: '', modelNumber: '', specifications: [], standardCost: 0, warrantyMonths: 12, uom: 'Nos', active: true,
});

const Categories: React.FC = () => {
  const { state, currentUser, saveCategory, saveVariant, deleteCategory } = useAssetStore();
  const { categories, variants, assets } = state;
  const showToast = useToast();

  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'categories');

  const [tab, setTab] = useState<'categories' | 'variants'>('categories');
  const [catModal, setCatModal] = useState<AssetCategory | null>(null);
  const [varModal, setVarModal] = useState<AssetVariant | null>(null);

  const assetCount = (categoryId: string) => assets.filter(a => a.categoryId === categoryId).length;

  const handleDeleteCategory = async (cat: AssetCategory) => {
    if (!window.confirm(`Are you sure you want to delete category "${cat.name}"? Its variants will be deleted too.`)) return;
    const res = await deleteCategory(cat.id);
    if (res.ok) showToast(`${cat.name} deleted.`);
    else showToast(res.error || 'Failed to delete category.', 'error');
  };

  return (
    <div>
      <div className="flex gap-1 mb-5 bg-slate-200/60 p-1 rounded-lg w-fit">
        {(['categories', 'variants'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)} className={`px-4 py-1.5 text-sm font-semibold rounded-md capitalize transition-colors ${tab === t ? 'bg-white shadow-sm text-primary' : 'text-text-light'}`}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'categories' ? (
        <>
          <ListToolbar title="Categories" count={categories.length}>
            {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setCatModal(emptyCategory())}>New Category</PrimaryButton>}
          </ListToolbar>
          <TableCard>
            <THead columns={['Code', 'Name', 'Parent', 'Depreciation', 'Useful Life', 'Assets', 'Flags', '']} />
            <tbody>
              {categories.map(cat => (
                <Tr key={cat.id}>
                  <Td className="font-mono text-xs">{cat.code}</Td>
                  <Td className="font-medium">{cat.name}</Td>
                  <Td className="text-text-light">{categories.find(c => c.id === cat.parentId)?.name || '—'}</Td>
                  <Td>{cat.depreciationMethod}</Td>
                  <Td>{cat.usefulLifeYears} yrs</Td>
                  <Td>{assetCount(cat.id)}</Td>
                  <Td>
                    <div className="flex gap-1 flex-wrap">
                      {cat.requiresAmc && <Pill label="AMC" tone="green" />}
                      {cat.requiresSerialNumber && <Pill label="Serial" tone="blue" />}
                      {cat.trackComponents && <Pill label="Components" tone="purple" />}
                      {/* AUDIT fix B11: at a glance, whether this category's depreciation charge
                         will actually appear in the journal export (both accounts set), or get
                         left out of it. */}
                      {cat.glDepreciationExpenseAccount && cat.glAccumulatedDepreciationAccount
                        ? <Pill label="GL Mapped" tone="teal" />
                        : <Pill label="GL Unmapped" tone="amber" />}
                      {!cat.active && <Pill label="Inactive" tone="gray" />}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex gap-3">
                      <LinkButton onClick={() => setCatModal(cat)}>Edit</LinkButton>
                      <button onClick={() => handleDeleteCategory(cat)} className="text-red-500 hover:text-red-700 font-medium text-sm">Delete</button>
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableCard>
        </>
      ) : (
        <>
          <ListToolbar title="Variants" count={variants.length}>
            {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setVarModal(emptyVariant(categories[0]?.id || ''))}>New Variant</PrimaryButton>}
          </ListToolbar>
          {variants.length === 0 ? <EmptyState title="No variants yet" /> : (
            <TableCard>
              <THead columns={['Code', 'Name', 'Category', 'Manufacturer', 'Standard Cost', 'Warranty', '']} />
              <tbody>
                {variants.map(v => (
                  <Tr key={v.id}>
                    <Td className="font-mono text-xs">{v.code}</Td>
                    <Td className="font-medium">{v.name}</Td>
                    <Td>{categories.find(c => c.id === v.categoryId)?.name || '—'}</Td>
                    <Td>{v.manufacturer}</Td>
                    <Td>{formatCurrency(v.standardCost)}</Td>
                    <Td>{v.warrantyMonths} mo</Td>
                    <Td><LinkButton onClick={() => setVarModal(v)}>Edit</LinkButton></Td>
                  </Tr>
                ))}
              </tbody>
            </TableCard>
          )}
        </>
      )}

      {catModal && (
        <CategoryModal
          category={catModal}
          categories={categories}
          numberingRule={state.numberingRules.category}
          onClose={() => setCatModal(null)}
          onSave={cat => { saveCategory(cat); showToast('Category saved.'); setCatModal(null); }}
        />
      )}
      {varModal && (
        <VariantModal
          variant={varModal}
          categories={categories}
          onClose={() => setVarModal(null)}
          onSave={v => { saveVariant(v); showToast('Variant saved.'); setVarModal(null); }}
        />
      )}
    </div>
  );
};

const CategoryModal: React.FC<{ category: AssetCategory; categories: AssetCategory[]; numberingRule?: import('../types').NumberingRule; onClose: () => void; onSave: (c: AssetCategory) => void }> = ({ category, categories, numberingRule, onClose, onSave }) => {
  const [form, setForm] = useState(category);
  return (
    <Modal isOpen onClose={onClose} title={category.id ? 'Edit Category' : 'New Category'} wide>
      <div className="grid grid-cols-2 gap-4">
        <CodeField value={form.code} onChange={v => setForm({ ...form, code: v })} rule={numberingRule} isNew={!category.id} placeholder="e.g. ITL" />
        <Field label="Name" required><Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Parent Category" className="col-span-2">
          <Select value={form.parentId || ''} onChange={e => setForm({ ...form, parentId: e.target.value || undefined })}>
            <option value="">None (top-level)</option>
            {categories.filter(c => c.id !== form.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Description" className="col-span-2"><TextArea rows={2} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></Field>
        <Field label="Depreciation Method">
          <Select value={form.depreciationMethod} onChange={e => setForm({ ...form, depreciationMethod: e.target.value as DepreciationMethod })}>
            {Object.values(DepreciationMethod).map(m => <option key={m} value={m}>{m}</option>)}
          </Select>
        </Field>
        <Field label="Useful Life (years)"><Input type="number" min={1} value={form.usefulLifeYears} onChange={e => setForm({ ...form, usefulLifeYears: Number(e.target.value) })} /></Field>
        <Field label="Salvage Value (%)"><Input type="number" min={0} max={100} value={form.salvageValuePct} onChange={e => setForm({ ...form, salvageValuePct: Number(e.target.value) })} /></Field>
        <Field label="Capitalisation Threshold (₹)"><Input type="number" min={0} value={form.capitalizationThreshold} onChange={e => setForm({ ...form, capitalizationThreshold: Number(e.target.value) })} /></Field>
        <div className="col-span-2 flex flex-wrap gap-4 pt-1">
          <Checkbox label="Requires AMC tracking" checked={form.requiresAmc} onChange={v => setForm({ ...form, requiresAmc: v })} />
          <Checkbox label="Requires serial number" checked={form.requiresSerialNumber} onChange={v => setForm({ ...form, requiresSerialNumber: v })} />
          <Checkbox label="Tracks components" checked={form.trackComponents} onChange={v => setForm({ ...form, trackComponents: v })} />
          <Checkbox label="Active" checked={form.active} onChange={v => setForm({ ...form, active: v })} />
        </div>

        {/* AUDIT fix B11 ("No GL account mapping per category"): these three codes are what the
           Depreciation Run's journal export (Reports → Depreciation Run) posts this category's
           charge against -- a category left blank here simply doesn't appear in that export. */}
        <div className="col-span-2 pt-3 border-t border-border mt-2">
          <p className="text-xs font-semibold text-text-light mb-2">GL Account Mapping (for the Depreciation Run's journal export)</p>
          <div className="grid grid-cols-3 gap-4">
            <Field label="Asset Account" hint="Reserved for a future capitalisation/disposal export">
              <Input value={form.glAssetAccount || ''} onChange={e => setForm({ ...form, glAssetAccount: e.target.value || undefined })} placeholder="e.g. 1410" />
            </Field>
            <Field label="Depreciation Expense Account">
              <Input value={form.glDepreciationExpenseAccount || ''} onChange={e => setForm({ ...form, glDepreciationExpenseAccount: e.target.value || undefined })} placeholder="e.g. 5010" />
            </Field>
            <Field label="Accumulated Depreciation Account">
              <Input value={form.glAccumulatedDepreciationAccount || ''} onChange={e => setForm({ ...form, glAccumulatedDepreciationAccount: e.target.value || undefined })} placeholder="e.g. 1510" />
            </Field>
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-3 pt-5">
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton disabled={!form.code || !form.name} onClick={() => onSave({ ...form, id: form.id || uid('cat') })}>Save Category</PrimaryButton>
      </div>
    </Modal>
  );
};

const VariantModal: React.FC<{ variant: AssetVariant; categories: AssetCategory[]; onClose: () => void; onSave: (v: AssetVariant) => void }> = ({ variant, categories, onClose, onSave }) => {
  const [form, setForm] = useState(variant);
  return (
    <Modal isOpen onClose={onClose} title={variant.id ? 'Edit Variant' : 'New Variant'} wide>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Category" required className="col-span-2">
          <Select value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}>
            {categories.filter(c => !categories.some(x => x.parentId === c.id)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Code" required><Input value={form.code} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} /></Field>
        <Field label="Name" required><Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Manufacturer"><Input value={form.manufacturer} onChange={e => setForm({ ...form, manufacturer: e.target.value })} /></Field>
        <Field label="Model Number"><Input value={form.modelNumber} onChange={e => setForm({ ...form, modelNumber: e.target.value })} /></Field>
        <Field label="Standard Cost (₹)"><Input type="number" min={0} value={form.standardCost} onChange={e => setForm({ ...form, standardCost: Number(e.target.value) })} /></Field>
        <Field label="Warranty (months)"><Input type="number" min={0} value={form.warrantyMonths} onChange={e => setForm({ ...form, warrantyMonths: Number(e.target.value) })} /></Field>
      </div>
      <div className="flex justify-end gap-3 pt-5">
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton disabled={!form.code || !form.name || !form.categoryId} onClick={() => onSave({ ...form, id: form.id || uid('var') })}>Save Variant</PrimaryButton>
      </div>
    </Modal>
  );
};

export default Categories;
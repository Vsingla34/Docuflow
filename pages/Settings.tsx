import React, { useEffect, useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { DepreciationMethod, DepreciationRateRule, DepreciationRateType, NumberingRule, NumberingRules, TaxCode } from '../types';
import { NUMBERING_ENTITY_KINDS, NUMBERING_ENTITY_LABELS, applyNumberingRule } from '../lib/numbering';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { Modal } from '../components/ui/Overlay';
import { Field, Input, Select, Checkbox, PrimaryButton, SecondaryButton, LinkButton } from '../components/ui/FormControls';
import Icon from '../components/icons/Icon';
import { DEFAULT_FISCAL_YEAR_START_MONTH, fiscalYear, today, uid } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { parseWhatsappNumbers, formatWhatsappNumbers } from '../lib/notificationSettings';

/**
 * Settings page: admin/Superadmin-only configuration that other pages read from, rather than
 * a workflow of its own. Two sections, per the brief that created this page:
 *
 *  1. Numbering / Prefix-Suffix — a free-text prefix/suffix (and optional zero-pad width) per
 *     ID type (Asset Tag, Employee, Category, Location, Department, Vendor). Creation forms
 *     elsewhere in the app (Masters, Categories, Employees, Asset Register) read these rules
 *     via lib/numbering.ts's applyNumberingRule so the admin only types the distinguishing
 *     part of the code and the configured wrapper is applied automatically.
 *
 *  2. Depreciation Rate Master — one row per category, editable inline or bulk-loaded from an
 *     uploaded .xlsx. When present, a row here overrides whatever method/useful-life/salvage
 *     value is stored on each individual asset of that category, so the Reports page's
 *     depreciation calculation can be re-priced for a whole category with a single update
 *     instead of re-saving every asset by hand (see lib/depreciation.ts's `overrides` param).
 */
const Settings: React.FC = () => {
  // AUDIT fix D8: new 'fiscalYear' tab, same pattern as every other admin-configured setting
  // on this page.
  const [tab, setTab] = useState<'numbering' | 'depreciation' | 'taxCodes' | 'alerts' | 'fiscalYear'>('numbering');
  return (
    <div>
      <div className="flex gap-1 mb-5 bg-slate-200/60 p-1 rounded-lg w-fit">
        <button onClick={() => setTab('numbering')} className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${tab === 'numbering' ? 'bg-white shadow-sm text-primary' : 'text-text-light'}`}>Numbering & Prefix/Suffix</button>
        <button onClick={() => setTab('depreciation')} className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${tab === 'depreciation' ? 'bg-white shadow-sm text-primary' : 'text-text-light'}`}>Depreciation Rate Master</button>
        <button onClick={() => setTab('taxCodes')} className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${tab === 'taxCodes' ? 'bg-white shadow-sm text-primary' : 'text-text-light'}`}>Tax Code Master</button>
        <button onClick={() => setTab('alerts')} className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${tab === 'alerts' ? 'bg-white shadow-sm text-primary' : 'text-text-light'}`}>Alerts & Notifications</button>
        <button onClick={() => setTab('fiscalYear')} className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${tab === 'fiscalYear' ? 'bg-white shadow-sm text-primary' : 'text-text-light'}`}>Fiscal Year</button>
      </div>
      {tab === 'numbering' && <NumberingSection />}
      {tab === 'depreciation' && <DepreciationRateSection />}
      {tab === 'taxCodes' && <TaxCodeSection />}
      {tab === 'alerts' && <NotificationSettingsSection />}
      {tab === 'fiscalYear' && <FiscalYearSection />}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Numbering / Prefix-Suffix section
// ---------------------------------------------------------------------------

const NumberingSection: React.FC = () => {
  const { state, saveNumberingRules } = useAssetStore();
  const showToast = useToast();
  const [draft, setDraft] = useState<NumberingRules>(state.numberingRules);
  const [saving, setSaving] = useState(false);
  const [sample, setSample] = useState<Record<string, string>>({ assetTag: '7', employee: '12', category: 'ITL', location: 'HO', department: 'IT', vendor: '21' });

  // state.numberingRules loads asynchronously after this page mounts (it comes from the
  // database fetch, which hasn't resolved yet on first render), so the useState initial value
  // above only ever captures whatever was loaded *before* this component existed -- on a fresh
  // page load that's still the all-blank default. Re-sync whenever the loaded rules change (on
  // load, and after this component's own save -- both just set `draft` back to the same value,
  // so this never clobbers an in-progress edit the user hasn't saved yet).
  useEffect(() => { setDraft(state.numberingRules); }, [state.numberingRules]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(state.numberingRules);

  const updateRule = (kind: keyof NumberingRules, patch: Partial<NumberingRule>) => {
    setDraft(prev => ({ ...prev, [kind]: { ...prev[kind], ...patch } }));
  };

  const handleSave = async () => {
    setSaving(true);
    const res = await saveNumberingRules(draft);
    setSaving(false);
    if (res.ok) showToast('Numbering rules saved. New records will use the updated prefix/suffix.');
    else showToast(res.error || 'Could not save the numbering rules — they only exist on this screen until it does.', 'error');
  };

  return (
    <div>
      <ListToolbar title="Numbering & Prefix/Suffix" count={NUMBERING_ENTITY_KINDS.length}>
        <SecondaryButton disabled={!dirty || saving} onClick={() => setDraft(state.numberingRules)}>Discard changes</SecondaryButton>
        <PrimaryButton disabled={!dirty || saving} icon={<Icon name="check" className="w-4 h-4" />} onClick={handleSave}>
          {saving ? 'Saving…' : 'Save Numbering Rules'}
        </PrimaryButton>
      </ListToolbar>
      <p className="text-sm text-text-light mb-4 max-w-3xl">
        Set a prefix and/or suffix for each ID type below. Once saved, the matching "New …" form elsewhere in
        the app only asks for the distinguishing name or number — the configured prefix/suffix is applied
        automatically. Leaving Asset Tag blank on the Asset Register's "Add Asset" form (or on a GRN receipt, or
        a completed CWIP project) auto-fills it from one running company-wide sequence, wrapped in the prefix
        and suffix below — e.g. prefix "AST-", pad 4 digits → AST-0001, AST-0002, and so on. The only three
        columns that actually get saved are Prefix, Pad Digits and Suffix — "Try a value" is just a scratch box
        for the Preview column and is never stored, so it's normal for it to reset on its own.
      </p>
      <TableCard>
        <THead columns={['ID Type', 'Prefix', 'Try a value (preview only)', 'Pad Digits', 'Suffix', 'Preview']} />
        <tbody>
          {NUMBERING_ENTITY_KINDS.map(kind => {
            const rule = draft[kind];
            return (
              <Tr key={kind}>
                <Td className="font-medium">{NUMBERING_ENTITY_LABELS[kind]}</Td>
                <Td><Input className="w-28" value={rule.prefix} onChange={e => updateRule(kind, { prefix: e.target.value.toUpperCase() })} placeholder="e.g. EMP-" /></Td>
                <Td><Input className="w-24 italic" value={sample[kind] || ''} onChange={e => setSample(prev => ({ ...prev, [kind]: e.target.value }))} placeholder="try a value" /></Td>
                <Td>
                  <Select className="w-24" value={rule.padDigits} onChange={e => updateRule(kind, { padDigits: Number(e.target.value) })}>
                    {[0, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n === 0 ? 'None' : n}</option>)}
                  </Select>
                </Td>
                <Td><Input className="w-28" value={rule.suffix} onChange={e => updateRule(kind, { suffix: e.target.value.toUpperCase() })} placeholder="e.g. -HQ" /></Td>
                <Td className="font-mono text-xs text-primary font-semibold">{applyNumberingRule(rule, sample[kind] || '') || '—'}</Td>
              </Tr>
            );
          })}
        </tbody>
      </TableCard>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Depreciation Rate Master section
// ---------------------------------------------------------------------------

const DEP_METHODS = Object.values(DepreciationMethod);

const RATE_TYPE_LABELS: Record<DepreciationRateType, string> = {
  [DepreciationRateType.CompaniesAct]: 'Companies Act',
  [DepreciationRateType.IncomeTax]: 'Income Tax',
};

/** Short note shown under each tab so it's clear which figure each basis actually feeds. */
const RATE_TYPE_HINTS: Record<DepreciationRateType, string> = {
  [DepreciationRateType.CompaniesAct]: 'Drives the Net Book Value shown everywhere in the app — Asset Register, Dashboard, Disposals, and the main Reports figures.',
  [DepreciationRateType.IncomeTax]: 'Kept separately for the Reports page\'s Income Tax Net Book Value column. Uses the same Straight Line / Written Down Value calculation as Companies Act — not the Income Tax Act\'s own block-of-assets rules (rate slabs, the 180-day half-year rule, block additions/deletions).',
};

const DepreciationRateSection: React.FC = () => {
  const { state, saveDepreciationRateRule, deleteDepreciationRateRule } = useAssetStore();
  const showToast = useToast();
  const [rateType, setRateType] = useState<DepreciationRateType>(DepreciationRateType.CompaniesAct);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadSummary, setUploadSummary] = useState<string | null>(null);

  // AUDIT fix B5: a category + basis can now have several historical rows (one per effective
  // date), so "the" override is no longer a plain find() — it's whichever row was actually in
  // force today, i.e. the latest effectiveFrom that is not in the future (or has none at all, a
  // row saved before this fix, treated as always-effective). This mirrors
  // lib/depreciation.ts's findDepreciationOverride, just evaluated at "today" for display.
  const latestOverride = (categoryId: string, rt: DepreciationRateType) => {
    const today = new Date().toISOString().slice(0, 10);
    const candidates = state.depreciationRateRules.filter(
      r => r.categoryId === categoryId && r.rateType === rt && (!r.effectiveFrom || r.effectiveFrom <= today),
    );
    if (candidates.length === 0) return undefined;
    return candidates.reduce((latest, row) => ((row.effectiveFrom || '') > (latest.effectiveFrom || '') ? row : latest));
  };

  // One row per category, for whichever basis tab is active: the override actually in force
  // today for THAT basis if one exists, otherwise the category's own defaults (shown as a
  // starting point — saving it turns it into a real override row). Companies Act and Income Tax
  // are independent rows, so switching tabs is a different slice of state.depreciationRateRules,
  // not a different view of the same one.
  const rows = useMemo(() => state.categories.map(cat => {
    const override = latestOverride(cat.id, rateType);
    return {
      category: cat,
      override,
      method: override?.method ?? cat.depreciationMethod,
      usefulLifeYears: override?.usefulLifeYears ?? cat.usefulLifeYears,
      salvageValuePct: override?.salvageValuePct ?? cat.salvageValuePct,
      wdvRatePercent: override?.wdvRatePercent,
    };
  }), [state.categories, state.depreciationRateRules, rateType]);

  // Keyed by `${categoryId}:${rateType}` so an unsaved edit on one tab never leaks into the
  // other when switching between Companies Act and Income Tax.
  const [edits, setEdits] = useState<Record<string, { method: DepreciationMethod; usefulLifeYears: number; salvageValuePct: number; wdvRatePercent?: number }>>({});
  const editKey = (categoryId: string) => `${categoryId}:${rateType}`;

  const valueFor = (categoryId: string) => edits[editKey(categoryId)] || rows.find(r => r.category.id === categoryId)!;

  const updateEdit = (categoryId: string, patch: Partial<{ method: DepreciationMethod; usefulLifeYears: number; salvageValuePct: number; wdvRatePercent?: number }>) => {
    const base = valueFor(categoryId);
    setEdits(prev => ({ ...prev, [editKey(categoryId)]: { method: base.method, usefulLifeYears: base.usefulLifeYears, salvageValuePct: base.salvageValuePct, wdvRatePercent: base.wdvRatePercent, ...patch } }));
  };

  const handleSaveRow = async (categoryId: string) => {
    const v = valueFor(categoryId);
    const today = new Date().toISOString().slice(0, 10);
    // AUDIT fix B5: only reuse an existing row's id — updating it in place — when that row's
    // effective date is today (fixing an edit made earlier the same day). Any other case (no
    // override yet, or the override in force is from an earlier date) saves as a brand-new row
    // effective today, leaving every earlier dated row exactly as it was — that's what keeps a
    // closed period's figures from being re-priced by a later rate change.
    const todaysRow = state.depreciationRateRules.find(r => r.categoryId === categoryId && r.rateType === rateType && r.effectiveFrom === today);
    setSavingId(categoryId);
    const res = await saveDepreciationRateRule({
      id: todaysRow?.id, categoryId, rateType, effectiveFrom: today,
      method: v.method, usefulLifeYears: v.usefulLifeYears, salvageValuePct: v.salvageValuePct, wdvRatePercent: v.wdvRatePercent,
    });
    setSavingId(null);
    if (res.ok) {
      showToast(`${RATE_TYPE_LABELS[rateType]} depreciation rate saved, effective ${today}.`);
      setEdits(prev => { const next = { ...prev }; delete next[editKey(categoryId)]; return next; });
    } else showToast(res.error || 'Could not save the depreciation rate.', 'error');
  };

  const handleClearOverride = async (categoryId: string) => {
    const existing = latestOverride(categoryId, rateType);
    if (!existing) return;
    if (!window.confirm(`Remove the ${RATE_TYPE_LABELS[rateType]} override currently in force (effective ${existing.effectiveFrom || 'always'})? Earlier historical rows, if any, are kept. The category will fall back to each asset's own stored depreciation fields for this basis once no override remains in force.`)) return;
    const res = await deleteDepreciationRateRule(existing.id);
    if (res.ok) showToast('Override removed.');
    else showToast(res.error || 'Could not remove the override.', 'error');
  };

  // --- Excel upload: bulk-apply rates (for the active basis) by matching Category Code --------
  const handleFile = async (file: File) => {
    setUploading(true);
    setUploadSummary(null);
    try {
      const ExcelJS = (await import('exceljs')).default;
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const sheet = workbook.worksheets[0];
      if (!sheet) throw new Error('The workbook has no worksheet.');

      const headerRow = sheet.getRow(1).values as any[];
      const colIndex = (name: string) => headerRow.findIndex(h => String(h || '').trim().toLowerCase() === name.toLowerCase());
      const codeCol = colIndex('Category Code');
      const methodCol = colIndex('Depreciation Method');
      const lifeCol = colIndex('Useful Life (Years)');
      const salvageCol = colIndex('Salvage Value (%)');
      if (codeCol < 1) throw new Error('Could not find a "Category Code" column. Use the downloaded template.');

      let applied = 0;
      const skipped: string[] = [];
      for (let r = 2; r <= sheet.rowCount; r += 1) {
        const row = sheet.getRow(r);
        const codeRaw = row.getCell(codeCol).value;
        const code = String(codeRaw ?? '').trim();
        if (!code) continue;
        const category = state.categories.find(c => c.code.toLowerCase() === code.toLowerCase());
        if (!category) { skipped.push(code); continue; }

        const methodRaw = methodCol > 0 ? String(row.getCell(methodCol).value ?? '').trim() : '';
        const method = DEP_METHODS.find(m => m.toLowerCase() === methodRaw.toLowerCase())
          || DEP_METHODS.find(m => methodRaw && m.toLowerCase().startsWith(methodRaw.toLowerCase()))
          || category.depreciationMethod;
        const lifeRaw = lifeCol > 0 ? Number(row.getCell(lifeCol).value) : NaN;
        const salvageRaw = salvageCol > 0 ? Number(row.getCell(salvageCol).value) : NaN;
        const usefulLifeYears = Number.isFinite(lifeRaw) && lifeRaw > 0 ? lifeRaw : category.usefulLifeYears;
        const salvageValuePct = Number.isFinite(salvageRaw) ? salvageRaw : category.salvageValuePct;

        const today = new Date().toISOString().slice(0, 10);
        const todaysRow = state.depreciationRateRules.find(r2 => r2.categoryId === category.id && r2.rateType === rateType && r2.effectiveFrom === today);
        // eslint-disable-next-line no-await-in-loop
        const res = await saveDepreciationRateRule({ id: todaysRow?.id, categoryId: category.id, rateType, effectiveFrom: today, method, usefulLifeYears, salvageValuePct });
        if (res.ok) applied += 1;
        else skipped.push(code);
      }

      setUploadSummary(
        `Applied ${applied} ${RATE_TYPE_LABELS[rateType]} rate${applied === 1 ? '' : 's'}.` +
        (skipped.length ? ` Skipped ${skipped.length} row(s) with an unrecognised category code: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? '…' : ''}.` : ''),
      );
      showToast(`${RATE_TYPE_LABELS[rateType]} depreciation rates updated from ${file.name}.`);
    } catch (err: any) {
      console.error('Failed to parse depreciation rate workbook', err);
      showToast(err?.message || 'Could not read that file. Make sure it is a .xlsx workbook.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const downloadTemplate = async () => {
    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(`${RATE_TYPE_LABELS[rateType]} Depreciation Rates`);
    sheet.addRow(['Category Code', 'Depreciation Method', 'Useful Life (Years)', 'Salvage Value (%)']);
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) {
      sheet.addRow([row.category.code, row.method, row.usefulLifeYears, row.salvageValuePct]);
    }
    sheet.columns.forEach(c => { c.width = 24; });
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `depreciation_rate_template_${rateType === DepreciationRateType.IncomeTax ? 'income_tax' : 'companies_act'}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="flex gap-1 mb-3 bg-slate-200/60 p-1 rounded-lg w-fit">
        {Object.values(DepreciationRateType).map(rt => (
          <button
            key={rt}
            onClick={() => setRateType(rt)}
            className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${rateType === rt ? 'bg-white shadow-sm text-primary' : 'text-text-light'}`}
          >
            {RATE_TYPE_LABELS[rt]}
          </button>
        ))}
      </div>
      <p className="text-xs text-text-light mb-4 max-w-3xl">{RATE_TYPE_HINTS[rateType]}</p>
      <ListToolbar title={`${RATE_TYPE_LABELS[rateType]} Rates`} count={state.categories.length}>
        <SecondaryButton icon={<Icon name="download" className="w-4 h-4" />} onClick={downloadTemplate}>Download Template</SecondaryButton>
        <input
          type="file"
          accept=".xlsx"
          disabled={uploading}
          onChange={e => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.target.value = ''; }}
          className="block text-sm text-slate-500
            file:mr-2 file:py-2 file:px-4
            file:rounded-lg file:border-0
            file:text-sm file:font-semibold
            file:bg-indigo-50 file:text-primary
            hover:file:bg-indigo-100 cursor-pointer border border-border rounded-lg disabled:opacity-50"
        />
        {uploading && <span className="text-xs text-text-light">Uploading…</span>}
      </ListToolbar>
      <p className="text-sm text-text-light mb-2 max-w-3xl">
        A rate set here overrides whatever method, useful life and salvage value is stored on each individual
        asset of that category, for the {RATE_TYPE_LABELS[rateType]} basis only. Edit a row inline and save it,
        or upload a .xlsx workbook with columns "Category Code", "Depreciation Method", "Useful Life (Years)"
        and "Salvage Value (%)" (download the template above to get the exact format, pre-filled with this
        tab's current rates). Companies Act and Income Tax rates are saved separately — switch tabs to manage
        the other one.
      </p>
      {uploadSummary && (
        <div className="mb-4 text-sm bg-blue-50 border border-blue-100 text-blue-700 rounded-lg px-3 py-2">{uploadSummary}</div>
      )}
      <TableCard>
        <THead columns={['Category', 'Method', 'Useful Life (Yrs)', 'Salvage Value (%)', 'Statutory WDV Rate (%)', 'Status', '']} />
        <tbody>
          {rows.map(({ category, override }) => {
            const v = valueFor(category.id);
            const isEdited = !!edits[editKey(category.id)];
            return (
              <Tr key={category.id}>
                <Td className="font-medium">{category.name} <span className="text-xs text-text-light font-mono">({category.code})</span></Td>
                <Td>
                  <Select className="w-44" value={v.method} onChange={e => updateEdit(category.id, { method: e.target.value as DepreciationMethod })}>
                    {DEP_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                  </Select>
                </Td>
                <Td><Input type="number" min={1} className="w-20" value={v.usefulLifeYears} onChange={e => updateEdit(category.id, { usefulLifeYears: Number(e.target.value) })} /></Td>
                <Td><Input type="number" min={0} max={100} step={0.5} className="w-20" value={v.salvageValuePct} onChange={e => updateEdit(category.id, { salvageValuePct: Number(e.target.value) })} /></Td>
                <Td>
                  {v.method === DepreciationMethod.WDV ? (
                    <Input
                      type="number" min={0} max={100} step={0.5} className="w-20"
                      placeholder="derived"
                      value={v.wdvRatePercent ?? ''}
                      onChange={e => updateEdit(category.id, { wdvRatePercent: e.target.value === '' ? undefined : Number(e.target.value) })}
                    />
                  ) : <span className="text-xs text-text-light">—</span>}
                </Td>
                <Td>
                  {override
                    ? <span className="text-xs font-semibold text-primary">Override active{override.effectiveFrom ? ` (from ${override.effectiveFrom})` : ''}</span>
                    : <span className="text-xs text-text-light">Using category default</span>}
                </Td>
                <Td>
                  <div className="flex gap-3 items-center">
                    <button
                      disabled={!isEdited || savingId === category.id}
                      onClick={() => handleSaveRow(category.id)}
                      className="text-primary hover:text-primary-dark font-medium text-sm disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {savingId === category.id ? 'Saving…' : 'Save'}
                    </button>
                    {override && (
                      <button onClick={() => handleClearOverride(category.id)} className="text-red-500 hover:text-red-700 font-medium text-sm">Clear</button>
                    )}
                  </div>
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </TableCard>
      <p className="text-xs text-text-light mt-2 max-w-3xl">
        Saving a row never overwrites an earlier rate: it creates a new entry effective today, so reports for past
        dates keep using whatever rate actually applied back then. A "Statutory WDV Rate" fixes the WDV rate used
        directly (e.g. Schedule II's rates) instead of one derived from cost, salvage value and useful life — leave
        it blank to keep the derived rate.
      </p>
      {state.categories.length === 0 && (
        <p className="text-sm text-text-light mt-4">No categories yet — create one under Categories & Variants first.</p>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Tax Code Master section -- AUDIT fix B2
// ---------------------------------------------------------------------------

const emptyTaxCode = (): TaxCode => ({ id: '', code: '', description: '', hsnSac: '', ratePercent: 18, itcEligible: true, isDefault: false, active: true });

/**
 * GST tax code master: replaces the hard-coded flat 18% rate that used to live directly in
 * convertRequisitionToPo. Each row is an HSN/SAC-coded rate with whether its tax is claimable as
 * an Input Tax Credit -- the ineligible portion of an ineligible code flows automatically into
 * AUDIT fix B1's ineligibleTax cost component when a GRN carrying that code is posted (see
 * store/AssetStore.tsx's postGrn). Exactly one row should be marked "Default" at a time --
 * convertRequisitionToPo uses it when converting a Requisition into a PO, since that conversion
 * has no per-line form step of its own to ask which code applies.
 */
const TaxCodeSection: React.FC = () => {
  const { state, saveTaxCode, toggleTaxCode } = useAssetStore();
  const showToast = useToast();
  const [modal, setModal] = useState<TaxCode | null>(null);
  const { taxCodes } = state;

  return (
    <div>
      <ListToolbar title="Tax Code Master" count={taxCodes.length}>
        <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setModal(emptyTaxCode())}>New Tax Code</PrimaryButton>
      </ListToolbar>
      <p className="text-sm text-text-light mb-4 max-w-3xl">
        Every Purchase Order line picks its GST rate from one of these rows instead of a fixed 18%. "ITC Eligible"
        controls whether that tax is a recoverable receivable or gets capitalised into the acquired asset's cost
        when goods against it are received (see the GRN's Incidental Costs section). Exactly one row should be
        marked Default — convertRequisitionToPo uses it automatically when a Requisition is converted straight
        into a PO, since that step has no per-line form of its own.
      </p>
      {taxCodes.length === 0 ? (
        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 max-w-3xl">
          No tax codes configured yet. Until at least one exists, Purchase Order lines fall back to a free-typed
          rate and Requisition→PO conversion applies 0% rather than guessing a rate nobody configured.
        </p>
      ) : (
        <TableCard>
          <THead columns={['Code', 'Description', 'HSN/SAC', 'Rate', 'ITC', 'Default', 'Active', '']} />
          <tbody>
            {taxCodes.map(t => (
              <Tr key={t.id}>
                <Td className="font-mono text-xs font-semibold">{t.code}</Td>
                <Td>{t.description}</Td>
                <Td className="font-mono text-xs">{t.hsnSac || '—'}</Td>
                <Td>{t.ratePercent}%</Td>
                <Td><Pill label={t.itcEligible ? 'Eligible' : 'Ineligible → asset cost'} tone={t.itcEligible ? 'green' : 'amber'} /></Td>
                <Td>{t.isDefault && <Pill label="Default" tone="blue" />}</Td>
                <Td><button onClick={() => toggleTaxCode(t.id, !t.active)}><Pill label={t.active ? 'Active' : 'Inactive'} tone={t.active ? 'green' : 'gray'} /></button></Td>
                <Td><LinkButton onClick={() => setModal(t)}>Edit</LinkButton></Td>
              </Tr>
            ))}
          </tbody>
        </TableCard>
      )}

      {modal && (
        <TaxCodeModal
          code={modal}
          onClose={() => setModal(null)}
          onSave={code => { saveTaxCode(code); showToast('Tax code saved.'); setModal(null); }}
        />
      )}
    </div>
  );
};

const TaxCodeModal: React.FC<{ code: TaxCode; onClose: () => void; onSave: (c: TaxCode) => void }> = ({ code, onClose, onSave }) => {
  const [form, setForm] = useState(code);
  return (
    <Modal isOpen onClose={onClose} title={code.id ? 'Edit Tax Code' : 'New Tax Code'}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Code" required><Input value={form.code} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="e.g. GST18-STD" /></Field>
        <Field label="HSN/SAC"><Input value={form.hsnSac} onChange={e => setForm({ ...form, hsnSac: e.target.value })} /></Field>
        <Field label="Description" className="col-span-2"><Input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></Field>
        <Field label="Rate (%)" required><Input type="number" min={0} max={28} step={0.5} value={form.ratePercent} onChange={e => setForm({ ...form, ratePercent: Number(e.target.value) })} /></Field>
        <Field label="Active"><div className="pt-2"><Checkbox label="Code is active" checked={form.active} onChange={v => setForm({ ...form, active: v })} /></div></Field>
        <div className="col-span-2">
          <Checkbox
            label="Input Tax Credit eligible"
            checked={form.itcEligible}
            onChange={v => setForm({ ...form, itcEligible: v })}
          />
          <p className="text-xs text-text-light mt-1 ml-6">
            Uncheck for tax blocked under Section 17(5) (e.g. motor vehicles) or any other rate your company treats
            as non-creditable — its amount is capitalised into the asset's cost on receipt instead of being a
            recoverable receivable.
          </p>
        </div>
        <div className="col-span-2">
          <Checkbox
            label="Default — use this rate when converting a Requisition straight into a PO"
            checked={form.isDefault}
            onChange={v => setForm({ ...form, isDefault: v })}
          />
          <p className="text-xs text-text-light mt-1 ml-6">Only one tax code should be the default — saving this one as Default clears it from any other.</p>
        </div>
      </div>
      <div className="flex justify-end gap-3 pt-5">
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton disabled={!form.code || !form.description} onClick={() => onSave({ ...form, id: form.id || uid('tax') })}>Save Tax Code</PrimaryButton>
      </div>
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// Alerts & Notifications section -- AUDIT fix C8
// ---------------------------------------------------------------------------

/**
 * Lets Admin/Management/Superadmin opt the company into the email/WhatsApp expiry-alert digest
 * (warranty, insurance and AMC renewal -- the three categories supabase/31_notification_alerts.sql's
 * get_due_alerts() covers; gate-pass-overdue and SLA-breach stay in-app-only, a disclosed scope
 * cut -- see that migration's own header for why). Both channels are off by default, and turning
 * one on here only enables the Supabase scheduled job to *attempt* sending through it -- whether
 * anything actually sends also depends on the RESEND_API_KEY/RESEND_FROM_EMAIL or
 * WHATSAPP_TOKEN/WHATSAPP_PHONE_NUMBER_ID secrets being configured for this project, which this
 * page has no way to check, so the note below says so plainly rather than implying a toggle alone
 * is enough.
 */
const NotificationSettingsSection: React.FC = () => {
  const { currentCompany, saveNotificationSettings } = useAssetStore();
  const showToast = useToast();
  const [emailEnabled, setEmailEnabled] = useState(!!currentCompany?.alertEmailEnabled);
  const [whatsappEnabled, setWhatsappEnabled] = useState(!!currentCompany?.alertWhatsappEnabled);
  const [numbersText, setNumbersText] = useState(formatWhatsappNumbers(currentCompany?.alertWhatsappNumbers));
  const [saving, setSaving] = useState(false);

  // Re-sync from the loaded company record (it arrives asynchronously after this page mounts,
  // same reasoning as NumberingSection's state.numberingRules sync above) -- but only while the
  // user hasn't started editing, so a save-in-flight or an unsaved edit is never clobbered.
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) return;
    setEmailEnabled(!!currentCompany?.alertEmailEnabled);
    setWhatsappEnabled(!!currentCompany?.alertWhatsappEnabled);
    setNumbersText(formatWhatsappNumbers(currentCompany?.alertWhatsappNumbers));
  }, [currentCompany?.alertEmailEnabled, currentCompany?.alertWhatsappEnabled, currentCompany?.alertWhatsappNumbers, touched]);

  const { numbers: parsedNumbers, invalid: invalidNumbers } = useMemo(() => parseWhatsappNumbers(numbersText), [numbersText]);

  const handleSave = async () => {
    if (whatsappEnabled && parsedNumbers.length === 0) {
      showToast('Add at least one WhatsApp number, or turn WhatsApp alerts off.', 'error');
      return;
    }
    setSaving(true);
    const res = await saveNotificationSettings({ emailEnabled, whatsappEnabled, whatsappNumbers: parsedNumbers });
    setSaving(false);
    if (res.ok) { showToast('Notification settings saved.'); setTouched(false); }
    else showToast(res.error || 'Could not save notification settings.', 'error');
  };

  return (
    <div className="max-w-2xl">
      <ListToolbar title="Alerts & Notifications">
        <PrimaryButton disabled={saving} icon={<Icon name="check" className="w-4 h-4" />} onClick={handleSave}>
          {saving ? 'Saving…' : 'Save Notification Settings'}
        </PrimaryButton>
      </ListToolbar>
      <p className="text-sm text-text-light mb-4 max-w-3xl">
        Warranty expiry, insurance expiry and AMC renewal alerts already show up in the in-app bell icon for
        everyone who has the app open. Turning on a channel below additionally emails or WhatsApps a daily digest
        of those same alerts to this company's Admin/Management/Superadmin users (and, for WhatsApp, to the
        numbers listed below) — useful for anyone who doesn't have the app open that day. Gate-pass-overdue and
        service-ticket SLA-breach alerts are deliberately not included in this digest; they stay in-app only.
      </p>
      <div className="bg-amber-50 border border-amber-100 text-amber-800 text-xs rounded-lg px-3 py-2 mb-5 max-w-3xl">
        Turning a channel on here only tells the scheduled job to attempt sending through it. Whether anything
        actually arrives also depends on this Supabase project having an email provider (Resend) and/or a
        WhatsApp Business API connection configured as Edge Function secrets — ask whoever set up this project's
        backend if you're not sure that's been done.
      </div>

      <div className="space-y-5 bg-white border border-border rounded-xl p-5">
        <div>
          <Checkbox label="Email alerts" checked={emailEnabled} onChange={v => { setTouched(true); setEmailEnabled(v); }} />
          <p className="text-xs text-text-light mt-1 ml-6">Sent to every Admin/Management/Superadmin user of this company.</p>
        </div>
        <div>
          <Checkbox label="WhatsApp alerts" checked={whatsappEnabled} onChange={v => { setTouched(true); setWhatsappEnabled(v); }} />
          <p className="text-xs text-text-light mt-1 ml-6">Sent to the numbers below.</p>
        </div>
        <Field label="WhatsApp numbers (one per line, with country code — e.g. +919876543210)">
          <textarea
            className="w-full border border-border rounded-lg px-3 py-2 text-sm font-mono min-h-[96px]"
            value={numbersText}
            onChange={e => { setTouched(true); setNumbersText(e.target.value); }}
            placeholder={'+919876543210\n+14155552671'}
          />
        </Field>
        {invalidNumbers.length > 0 && (
          <p className="text-xs text-red-600">
            Not recognised as a phone number (needs a leading "+" and country code) — won't be saved: {invalidNumbers.join(', ')}
          </p>
        )}
        {parsedNumbers.length > 0 && (
          <p className="text-xs text-text-light">Will save {parsedNumbers.length} number{parsedNumbers.length === 1 ? '' : 's'}: {parsedNumbers.join(', ')}</p>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Fiscal Year section -- AUDIT fix D8
// ---------------------------------------------------------------------------

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Lets Admin/Management/Superadmin set which calendar month this company's financial year
 * starts on (AUDIT fix D8 -- previously hardcoded to April everywhere, see lib/format.ts's
 * fiscalYear() and lib/depreciationRun.ts's yearlyPeriod()). Defaults to April so a company
 * that never opens this tab keeps exactly the labels/periods it already has.
 *
 * Deliberately does NOT retroactively relabel anything already posted -- a locked depreciation
 * period (run_depreciation_period) keeps the period_start/period_end it was posted with; this
 * setting only changes what a NEW period run, or a NEW document number, computes going forward.
 * The preview below makes that "effective from now, not backdated" framing explicit rather than
 * implying a change here rewrites history.
 */
const FiscalYearSection: React.FC = () => {
  const { currentCompany, saveFiscalYearSettings } = useAssetStore();
  const showToast = useToast();
  const [startMonth, setStartMonth] = useState(currentCompany?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  // Same "don't clobber an unsaved edit" re-sync pattern as NotificationSettingsSection above --
  // currentCompany.fiscalYearStartMonth arrives asynchronously after this page mounts.
  useEffect(() => {
    if (touched) return;
    setStartMonth(currentCompany?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH);
  }, [currentCompany?.fiscalYearStartMonth, touched]);

  const currentFyPreview = useMemo(() => fiscalYear(today(), startMonth), [startMonth]);
  const savedStartMonth = currentCompany?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH;
  const dirty = startMonth !== savedStartMonth;

  const handleSave = async () => {
    setSaving(true);
    const res = await saveFiscalYearSettings(startMonth);
    setSaving(false);
    if (res.ok) { showToast('Fiscal year setting saved.'); setTouched(false); }
    else showToast(res.error || 'Could not save the fiscal year setting.', 'error');
  };

  return (
    <div className="max-w-2xl">
      <ListToolbar title="Fiscal Year">
        <PrimaryButton disabled={saving || !dirty} icon={<Icon name="check" className="w-4 h-4" />} onClick={handleSave}>
          {saving ? 'Saving…' : 'Save Fiscal Year Setting'}
        </PrimaryButton>
      </ListToolbar>
      <p className="text-sm text-text-light mb-4 max-w-3xl">
        Every document number (PO/2026-27/0042), Budget and Depreciation Run in this app is tagged with a
        financial year computed from this setting. It defaults to April — India's financial year — but can be
        changed to a calendar year (January) or any other month a company reports on.
      </p>
      <div className="bg-amber-50 border border-amber-100 text-amber-800 text-xs rounded-lg px-3 py-2 mb-5 max-w-3xl">
        Changing this only affects document numbers and depreciation periods created AFTER the change — it never
        relabels anything already saved, and a depreciation period that has already been run and locked keeps
        the start/end dates it was posted with.
      </div>

      <div className="space-y-5 bg-white border border-border rounded-xl p-5">
        <Field label="Financial year starts in">
          <Select
            value={startMonth}
            onChange={e => { setTouched(true); setStartMonth(Number(e.target.value)); }}
          >
            {MONTH_NAMES.map((name, i) => (
              <option key={name} value={i + 1}>{name}</option>
            ))}
          </Select>
        </Field>
        <p className="text-sm text-text-main">
          With this setting, today's financial year would be labelled <span className="font-semibold">{currentFyPreview}</span>.
        </p>
      </div>
    </div>
  );
};

export default Settings;
import React, { useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { Asset, DepreciationPeriodType, DepreciationRateType, UserRole } from '../types';
import { Field, Select, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import Icon from '../components/icons/Icon';
import { useToast } from '../components/ui/Toast';
import { downloadCsv, CsvColumn } from '../lib/csvExport';
// Type-only import: exceljs (lib/xlsxExport.ts's one real dependency) is a large library and
// this app doesn't code-split routes, so pulling it in at the top level would add it to every
// page's initial bundle, not just Reports. downloadFormattedXlsx itself is loaded dynamically
// inside the two handlers below instead, so it — and exceljs with it — is only fetched the
// moment someone actually clicks "Download Excel (Formatted)".
import type { XlsxColumn } from '../lib/xlsxExport';
import { computeDepreciation } from '../lib/depreciation';
import { buildFarRollForward, FarRow, sumFarRows } from '../lib/far';
import { buildDepreciationJournal } from '../lib/glJournal';
import { fiscalYear, formatCurrency, sum, today } from '../lib/format';
import { TableCard, THead, Tr, Td } from '../components/ui/Table';

/** "2025-26" -> { start: '2025-04-01', end: '2026-03-31' } (Indian financial year, Apr–Mar). */
const fyRange = (fy: string) => {
  const startYear = parseInt(fy.slice(0, 4), 10);
  return { start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` };
};

const dayBefore = (date: string) => {
  const d = new Date(date);
  d.setDate(d.getDate() - 1);
  return d.toISOString().split('T')[0];
};

const fyLabel = (startYear: number) => `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;

interface DepRow {
  asset: Asset;
  category: string;
  openingNbv: number;
  charge: number;
  accumulated: number;
  closingNbv: number;
  /** Same closing-date calculation, run against the Income Tax basis of the Depreciation Rate
   *  Master instead of Companies Act (see Settings → Depreciation Rate Master). Still the same
   *  SLM/WDV engine, not actual Income Tax Act block-of-assets rules. */
  closingNbvIncomeTax: number;
}

// ---------------------------------------------------------------------------
// Depreciation Run -- AUDIT fix B5 ("Depreciation is computed live, never posted")
//
// Everywhere else in the app (Dashboard, Asset Register, Disposals, Asset Lookup, and the
// Depreciation Report above) net book value stays a LIVE estimate -- now correctly disposal-
// aware and rate-effective-dated (see lib/depreciation.ts), but still recomputed fresh every
// time, same as before this fix. This section is deliberately the one place that's different:
// it's where a period gets POSTED -- turned from an estimate into an immutable, locked ledger
// entry via the run_depreciation_period RPC (supabase/23_depreciation_run.sql) -- and where
// that locked history can be reviewed afterwards. Running a period doesn't change what the rest
// of the app shows; it creates a permanent, separate record of what depreciation was actually
// charged for accounting purposes.
// ---------------------------------------------------------------------------

const DepreciationRunSection: React.FC = () => {
  const { state, currentUser, currentCompany, runDepreciationPeriod } = useAssetStore();
  const showToast = useToast();
  const canRun = [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(currentUser.role);

  // AUDIT fix D8: this page's own "what FY are we in" default must agree with the company's
  // configured fiscal calendar, not assume April -- same reasoning as runDepreciationPeriod's
  // own call to yearlyPeriod in AssetStore.tsx.
  const currentFy = fiscalYear(undefined, currentCompany?.fiscalYearStartMonth);
  const [runRateType, setRunRateType] = useState<DepreciationRateType>(DepreciationRateType.CompaniesAct);
  const [runPeriodType, setRunPeriodType] = useState<DepreciationPeriodType>('Yearly');
  const [runFy, setRunFy] = useState(currentFy);
  const now = new Date();
  const [runYear, setRunYear] = useState(now.getFullYear());
  const [runMonth, setRunMonth] = useState(now.getMonth() + 1);
  const [running, setRunning] = useState(false);

  const history = useMemo(
    () => [...state.depreciationPeriods].sort((a, b) => (a.periodKey < b.periodKey ? 1 : -1)),
    [state.depreciationPeriods],
  );

  const alreadyRun = (periodKey: string) => state.depreciationPeriods.some(
    p => p.rateType === runRateType && p.periodKey === periodKey,
  );
  const targetPeriodKey = runPeriodType === 'Yearly' ? runFy : `${runYear}-${String(runMonth).padStart(2, '0')}`;
  const alreadyLocked = alreadyRun(targetPeriodKey);

  const handleRun = async () => {
    if (!window.confirm(
      `Post and lock ${runPeriodType === 'Yearly' ? `FY ${runFy}` : targetPeriodKey} (${runRateType})? ` +
      'This writes a permanent ledger entry for every asset charged in this period. It cannot be edited or ' +
      're-run from the app afterwards.',
    )) return;
    setRunning(true);
    const res = await runDepreciationPeriod(
      runPeriodType === 'Yearly' ? { type: 'Yearly', financialYear: runFy } : { type: 'Monthly', year: runYear, month: runMonth },
      runRateType,
    );
    setRunning(false);
    if (res.ok) showToast(`Depreciation period ${targetPeriodKey} posted and locked.`);
    else showToast(res.error || 'Could not run this depreciation period.', 'error');
  };

  return (
    <section className="bg-card rounded-xl shadow-sm p-5 mt-5">
      <div className="flex items-center gap-3 mb-3">
        <div className="w-10 h-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center"><Icon name="shield" /></div>
        <div>
          <h3 className="font-semibold text-text-main">Depreciation Run</h3>
          <p className="text-xs text-text-light">Post a period's depreciation as a permanent, locked ledger entry</p>
        </div>
      </div>
      <p className="text-sm text-text-light mb-4 max-w-3xl">
        Running a period charges every eligible asset's depreciation for exactly that period and writes it to a
        ledger nothing in the app can edit, unlock or re-run afterward — a period that has already been run is
        rejected by the database itself, not just by this screen. Everything above stays a live estimate either
        way; this is the authoritative record for periods actually closed.
      </p>
      {!canRun && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 mb-4">
          Only Admin, Management or Superadmin can post a depreciation period.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <Field label="Basis" className="w-40">
          <Select value={runRateType} onChange={e => setRunRateType(e.target.value as DepreciationRateType)}>
            <option value={DepreciationRateType.CompaniesAct}>Companies Act</option>
            <option value={DepreciationRateType.IncomeTax}>Income Tax</option>
          </Select>
        </Field>
        <Field label="Frequency" className="w-36">
          <Select value={runPeriodType} onChange={e => setRunPeriodType(e.target.value as DepreciationPeriodType)}>
            <option value="Yearly">Yearly</option>
            <option value="Monthly">Monthly</option>
          </Select>
        </Field>
        {runPeriodType === 'Yearly' ? (
          <Field label="Financial Year" className="w-40">
            <Select value={runFy} onChange={e => setRunFy(e.target.value)}>
              {[0, 1, 2].map(back => {
                const y = now.getFullYear() - back;
                const label = `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
                return <option key={label} value={label}>FY {label}</option>;
              })}
            </Select>
          </Field>
        ) : (
          <>
            <Field label="Year" className="w-28">
              <Select value={runYear} onChange={e => setRunYear(Number(e.target.value))}>
                {[0, 1, 2].map(back => { const y = now.getFullYear() - back; return <option key={y} value={y}>{y}</option>; })}
              </Select>
            </Field>
            <Field label="Month" className="w-36">
              <Select value={runMonth} onChange={e => setRunMonth(Number(e.target.value))}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                  <option key={m} value={m}>{new Date(2000, m - 1, 1).toLocaleString('en-US', { month: 'long' })}</option>
                ))}
              </Select>
            </Field>
          </>
        )}
        <PrimaryButton
          icon={<Icon name="shield" className="w-4 h-4" />}
          onClick={handleRun}
          disabled={!canRun || running || alreadyLocked}
        >
          {running ? 'Posting…' : alreadyLocked ? 'Already locked' : 'Run & Lock Period'}
        </PrimaryButton>
      </div>
      {alreadyLocked && (
        <p className="text-xs text-text-light mb-4">
          {targetPeriodKey} ({runRateType}) has already been run and locked — see the history below.
        </p>
      )}

      <h4 className="text-sm font-semibold text-text-main mb-2">Locked periods</h4>
      {history.length === 0 ? (
        <p className="text-sm text-text-light">No depreciation period has been run yet.</p>
      ) : (
        <TableCard>
          <THead columns={['Period', 'Basis', 'Frequency', 'Range', 'Locked At', '']} />
          <tbody>
            {history.map(p => (
              <Tr key={p.id}>
                <Td className="font-medium">{p.periodKey}</Td>
                <Td>{p.rateType}</Td>
                <Td>{p.periodType}</Td>
                <Td>{p.periodStart} to {p.periodEnd}</Td>
                <Td>{new Date(p.lockedAt).toLocaleString()}</Td>
                <Td><JournalExportButton period={p} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableCard>
      )}
    </section>
  );
};

// AUDIT fix B11 ("journal export per period"): turns one locked depreciation period into a
// double-entry CSV journal (see lib/glJournal.ts for the exact Dr/Cr logic and its own disclosed
// scope cut -- depreciation only, not capitalisation/disposal entries) generic enough for Tally,
// Zoho or SAP to import as a voucher. A category with no GL mapping set (Categories → GL Account
// Mapping) is left out of the file and named in a warning instead of silently posting a blank
// account code.
const JOURNAL_COLUMNS: CsvColumn<ReturnType<typeof buildDepreciationJournal>['lines'][number]>[] = [
  { header: 'Date', value: l => l.date },
  { header: 'Account Code', value: l => l.accountCode },
  { header: 'Account Name', value: l => l.accountName },
  { header: 'Debit', value: l => l.debit.toFixed(2) },
  { header: 'Credit', value: l => l.credit.toFixed(2) },
  { header: 'Narration', value: l => l.narration },
];

const JournalExportButton: React.FC<{ period: import('../types').DepreciationPeriod }> = ({ period }) => {
  const { state } = useAssetStore();
  const showToast = useToast();

  const handleExport = () => {
    const ledgerEntries = state.depreciationLedger.filter(e => e.periodId === period.id);
    const { lines, unmappedCategories } = buildDepreciationJournal(period, ledgerEntries, state.assets, state.categories);
    if (lines.length === 0) {
      showToast(
        unmappedCategories.length > 0
          ? `No journal to export -- every category charged in ${period.periodKey} is missing its GL mapping (${unmappedCategories.join(', ')}). Set it in Categories first.`
          : `Nothing to export -- no asset was charged depreciation in ${period.periodKey}.`,
        'error',
      );
      return;
    }
    downloadCsv(`depreciation_journal_${period.periodKey}_${period.rateType}.csv`, lines, JOURNAL_COLUMNS);
    if (unmappedCategories.length > 0) {
      showToast(`Journal exported. Left out (no GL mapping): ${unmappedCategories.join(', ')}.`, 'error');
    } else {
      showToast('Journal exported.');
    }
  };

  return (
    <button type="button" onClick={handleExport} className="text-primary text-sm font-semibold hover:underline">
      Export Journal
    </button>
  );
};

const Reports: React.FC = () => {
  const { state, currentCompany } = useAssetStore();
  const showToast = useToast();

  // AUDIT fix D8: see the identical comment on DepreciationRunSection's currentFy above.
  const currentFy = fiscalYear(undefined, currentCompany?.fiscalYearStartMonth);
  const fyOptions = useMemo(() => {
    const years = state.assets
      .map(a => new Date(a.capitalizedOn || a.purchaseDate).getFullYear())
      .filter(y => !Number.isNaN(y));
    const first = Math.min(parseInt(currentFy.slice(0, 4), 10) - 2, ...(years.length ? years : [9999]));
    const last = parseInt(currentFy.slice(0, 4), 10);
    const list: string[] = [];
    for (let y = last; y >= first; y -= 1) list.push(fyLabel(y));
    return list;
  }, [state.assets, currentFy]);

  const [fy, setFy] = useState(currentFy);
  const { start, end } = fyRange(fy);

  const catName = (id: string) => state.categories.find(c => c.id === id)?.name || '';
  const deptName = (id?: string) => state.departments.find(d => d.id === id)?.name || '';
  const locName = (id?: string) => state.locations.find(l => l.id === id)?.name || '';
  const vendorName = (id?: string) => state.vendors.find(v => v.id === id)?.name || '';
  const custodianName = (id?: string) => state.employees.find(e => e.id === id)?.name || '';

  // Assets that already existed by the end of the selected financial year and have been assigned from Inventory (not still In Store).
  const assignedAssets = useMemo(
    () => state.assets.filter(a => a.status !== 'In Store'),
    [state.assets],
  );
  const inScope = useMemo(
    () => assignedAssets.filter(a => (a.capitalizedOn || a.purchaseDate) <= end),
    [assignedAssets, end],
  );

  const depRows: DepRow[] = useMemo(() => inScope.map(asset => {
    const opening = (asset.capitalizedOn || asset.purchaseDate) > dayBefore(start)
      ? null
      : computeDepreciation(asset, dayBefore(start), state.depreciationRateRules);
    const closing = computeDepreciation(asset, end, state.depreciationRateRules);
    const closingIncomeTax = computeDepreciation(asset, end, state.depreciationRateRules, DepreciationRateType.IncomeTax);
    const openingNbv = opening ? opening.netBookValue : asset.purchaseCost;
    const openingAcc = opening ? opening.accumulated : 0;
    return {
      asset,
      category: catName(asset.categoryId),
      openingNbv,
      charge: Math.max(0, closing.accumulated - openingAcc),
      accumulated: closing.accumulated,
      closingNbv: closing.netBookValue,
      closingNbvIncomeTax: closingIncomeTax.netBookValue,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [inScope, start, end, state.categories, state.depreciationRateRules]);

  const totals = {
    cost: sum(inScope, a => a.purchaseCost),
    opening: sum(depRows, r => r.openingNbv),
    charge: sum(depRows, r => r.charge),
    accumulated: sum(depRows, r => r.accumulated),
    closing: sum(depRows, r => r.closingNbv),
    closingIncomeTax: sum(depRows, r => r.closingNbvIncomeTax),
  };

  const companyTag = (currentCompany?.code || 'company').toString().replace(/\s+/g, '_');

  // AUDIT fix B7 ("No Fixed Asset Register roll-forward ... not opening gross block, additions,
  // deletions ... and closing, nor the matching accumulated-depreciation roll"): the depreciation
  // report above already shows NBV and the FY charge; this is the roll-forward the report asked
  // for alongside it -- per category, both legs (gross block and accumulated depreciation) walked
  // from opening through additions/deletions to closing. See lib/far.ts for the math and its
  // scope note on the Income Tax column (same SLM/WDV engine as Companies Act, not a real
  // block-of-assets module).
  const [farBasis, setFarBasis] = useState<DepreciationRateType>(DepreciationRateType.CompaniesAct);
  const farRows: FarRow[] = useMemo(
    () => buildFarRollForward(assignedAssets, state.categories, start, end, state.depreciationRateRules, farBasis),
    [assignedAssets, state.categories, start, end, state.depreciationRateRules, farBasis],
  );
  const farTotals = useMemo(() => sumFarRows(farRows), [farRows]);

  const registerColumns: CsvColumn<Asset>[] = [
    { header: 'Asset Tag', value: a => a.assetTag },
    { header: 'Name', value: a => a.name },
    { header: 'Category', value: a => catName(a.categoryId) },
    { header: 'Serial Number', value: a => a.serialNumber },
    { header: 'Status', value: a => a.status },
    { header: 'Condition', value: a => a.condition },
    { header: 'Department', value: a => deptName(a.departmentId) },
    { header: 'Location', value: a => locName(a.locationId) },
    { header: 'Custodian', value: a => custodianName(a.custodianId) },
    { header: 'Vendor', value: a => vendorName(a.vendorId) },
    { header: 'PO No', value: a => a.poNo },
    { header: 'Invoice No', value: a => a.invoiceNo },
    { header: 'Purchase Date', value: a => a.purchaseDate },
    { header: 'Capitalized On', value: a => a.capitalizedOn },
    { header: 'Purchase Cost', value: a => a.purchaseCost },
    { header: 'Depreciation Method', value: a => a.depreciationMethod },
    { header: 'Useful Life (Yrs)', value: a => a.usefulLifeYears },
    { header: `Net Book Value (as on ${end})`, value: a => Math.round(computeDepreciation(a, end, state.depreciationRateRules).netBookValue * 100) / 100 },
    { header: 'Warranty Expiry', value: a => a.warrantyExpiry },
  ];

  const depColumns: CsvColumn<DepRow>[] = [
    { header: 'Asset Tag', value: r => r.asset.assetTag },
    { header: 'Name', value: r => r.asset.name },
    { header: 'Category', value: r => r.category },
    { header: 'Method', value: r => r.asset.depreciationMethod },
    { header: 'Capitalized On', value: r => r.asset.capitalizedOn || r.asset.purchaseDate },
    { header: 'Useful Life (Yrs)', value: r => r.asset.usefulLifeYears },
    { header: 'Gross Cost', value: r => r.asset.purchaseCost },
    { header: `Opening NBV (${start})`, value: r => Math.round(r.openingNbv * 100) / 100 },
    { header: `Depreciation for FY ${fy}`, value: r => Math.round(r.charge * 100) / 100 },
    { header: 'Accumulated Depreciation', value: r => Math.round(r.accumulated * 100) / 100 },
    { header: `Closing NBV (${end})`, value: r => Math.round(r.closingNbv * 100) / 100 },
    { header: `Closing NBV — Income Tax (${end})`, value: r => Math.round(r.closingNbvIncomeTax * 100) / 100 },
  ];

  const downloadRegister = () => {
    downloadCsv(`asset_register_${companyTag}_FY${fy}_${today()}`, inScope, registerColumns);
    showToast(`Downloaded asset register — ${inScope.length} assets.`);
  };

  const downloadDepreciation = () => {
    downloadCsv(`depreciation_report_${companyTag}_FY${fy}_${today()}`, depRows, depColumns);
    showToast(`Downloaded depreciation report for FY ${fy}.`);
  };

  // Formatted (.xlsx) exports — the plain CSVs above are great for re-importing elsewhere, but
  // not what "a designed, formatted report" means: a title banner, a styled header row, proper
  // currency formatting, and a totals row, all in an actual Excel workbook. Built with exceljs
  // (lib/xlsxExport.ts) rather than the CSV helper, since CSV has no concept of styling at all.
  const companyDisplayName = currentCompany?.name || 'Your Company';
  const [exportingRegister, setExportingRegister] = useState(false);
  const [exportingDepreciation, setExportingDepreciation] = useState(false);

  const registerXlsxColumns: XlsxColumn<Asset>[] = [
    { header: 'Asset Tag', value: a => a.assetTag, width: 16 },
    { header: 'Name', value: a => a.name, width: 24 },
    { header: 'Category', value: a => catName(a.categoryId), width: 16 },
    { header: 'Serial Number', value: a => a.serialNumber, width: 18 },
    { header: 'Status', value: a => a.status, width: 12 },
    { header: 'Condition', value: a => a.condition, width: 12 },
    { header: 'Department', value: a => deptName(a.departmentId), width: 16 },
    { header: 'Location', value: a => locName(a.locationId), width: 16 },
    { header: 'Custodian', value: a => custodianName(a.custodianId), width: 18 },
    { header: 'Vendor', value: a => vendorName(a.vendorId), width: 18 },
    { header: 'PO No', value: a => a.poNo, width: 14 },
    { header: 'Invoice No', value: a => a.invoiceNo, width: 14 },
    { header: 'Purchase Date', value: a => a.purchaseDate, type: 'date', width: 14 },
    { header: 'Capitalized On', value: a => a.capitalizedOn, type: 'date', width: 14 },
    { header: 'Purchase Cost', value: a => a.purchaseCost, type: 'currency', width: 16 },
    { header: 'Depreciation Method', value: a => a.depreciationMethod, width: 16 },
    { header: 'Useful Life (Yrs)', value: a => a.usefulLifeYears, type: 'number', width: 14 },
    { header: `Net Book Value (as on ${end})`, value: a => Math.round(computeDepreciation(a, end, state.depreciationRateRules).netBookValue * 100) / 100, type: 'currency', width: 20 },
    { header: 'Warranty Expiry', value: a => a.warrantyExpiry, type: 'date', width: 14 },
  ];

  const depXlsxColumns: XlsxColumn<DepRow>[] = [
    { header: 'Asset Tag', value: r => r.asset.assetTag, width: 16 },
    { header: 'Name', value: r => r.asset.name, width: 24 },
    { header: 'Category', value: r => r.category, width: 16 },
    { header: 'Method', value: r => r.asset.depreciationMethod, width: 14 },
    { header: 'Capitalized On', value: r => r.asset.capitalizedOn || r.asset.purchaseDate, type: 'date', width: 14 },
    { header: 'Useful Life (Yrs)', value: r => r.asset.usefulLifeYears, type: 'number', width: 14 },
    { header: 'Gross Cost', value: r => r.asset.purchaseCost, type: 'currency', width: 16 },
    { header: `Opening NBV (${start})`, value: r => Math.round(r.openingNbv * 100) / 100, type: 'currency', width: 18 },
    { header: `Depreciation for FY ${fy}`, value: r => Math.round(r.charge * 100) / 100, type: 'currency', width: 18 },
    { header: 'Accumulated Depreciation', value: r => Math.round(r.accumulated * 100) / 100, type: 'currency', width: 20 },
    { header: `Closing NBV (${end})`, value: r => Math.round(r.closingNbv * 100) / 100, type: 'currency', width: 18 },
    { header: `Closing NBV — Income Tax (${end})`, value: r => Math.round(r.closingNbvIncomeTax * 100) / 100, type: 'currency', width: 22 },
  ];

  const downloadRegisterXlsx = async () => {
    setExportingRegister(true);
    try {
      const { downloadFormattedXlsx } = await import('../lib/xlsxExport');
      await downloadFormattedXlsx({
        filename: `asset_register_${companyTag}_FY${fy}_${today()}`,
        sheetName: 'Asset Register',
        reportTitle: 'Asset Register',
        companyName: companyDisplayName,
        subtitleLines: [`All assets capitalised up to ${end}`],
        columns: registerXlsxColumns,
        rows: inScope,
        totals: { columns: ['Purchase Cost', `Net Book Value (as on ${end})`] },
      });
      showToast(`Downloaded formatted asset register — ${inScope.length} assets.`);
    } catch (err: any) {
      showToast(err?.message || 'Could not generate the Excel file.', 'error');
    } finally {
      setExportingRegister(false);
    }
  };

  const downloadDepreciationXlsx = async () => {
    setExportingDepreciation(true);
    try {
      const { downloadFormattedXlsx } = await import('../lib/xlsxExport');
      await downloadFormattedXlsx({
        filename: `depreciation_report_${companyTag}_FY${fy}_${today()}`,
        sheetName: 'Depreciation',
        reportTitle: `Depreciation Report — FY ${fy}`,
        companyName: companyDisplayName,
        subtitleLines: [`Period: ${start} to ${end}`],
        columns: depXlsxColumns,
        rows: depRows,
        totals: { columns: ['Gross Cost', `Opening NBV (${start})`, `Depreciation for FY ${fy}`, 'Accumulated Depreciation', `Closing NBV (${end})`, `Closing NBV — Income Tax (${end})`] },
      });
      showToast(`Downloaded formatted depreciation report for FY ${fy}.`);
    } catch (err: any) {
      showToast(err?.message || 'Could not generate the Excel file.', 'error');
    } finally {
      setExportingDepreciation(false);
    }
  };

  // AUDIT fix B7: the FAR roll-forward's own CSV/Excel exports, same pattern as the two reports
  // above.
  const [exportingFar, setExportingFar] = useState(false);

  const farColumns: CsvColumn<FarRow>[] = [
    { header: 'Category', value: r => r.categoryName },
    { header: 'Asset Count', value: r => r.assetCount },
    { header: `Opening Gross Block (${start})`, value: r => Math.round(r.openingGrossBlock * 100) / 100 },
    { header: 'Additions', value: r => Math.round(r.additions * 100) / 100 },
    { header: 'Deletions', value: r => Math.round(r.deletions * 100) / 100 },
    { header: `Closing Gross Block (${end})`, value: r => Math.round(r.closingGrossBlock * 100) / 100 },
    { header: `Opening Accumulated Depreciation (${start})`, value: r => Math.round(r.openingAccumulatedDepreciation * 100) / 100 },
    { header: `Depreciation for FY ${fy}`, value: r => Math.round(r.depreciationForYear * 100) / 100 },
    { header: 'Accumulated Depreciation on Deletions', value: r => Math.round(r.accumulatedDepreciationOnDeletions * 100) / 100 },
    { header: `Closing Accumulated Depreciation (${end})`, value: r => Math.round(r.closingAccumulatedDepreciation * 100) / 100 },
    { header: `Opening NBV (${start})`, value: r => Math.round(r.openingNetBookValue * 100) / 100 },
    { header: `Closing NBV (${end})`, value: r => Math.round(r.closingNetBookValue * 100) / 100 },
  ];

  const farXlsxColumns: XlsxColumn<FarRow>[] = [
    { header: 'Category', value: r => r.categoryName, width: 20 },
    { header: 'Asset Count', value: r => r.assetCount, type: 'number', width: 12 },
    { header: `Opening Gross Block (${start})`, value: r => Math.round(r.openingGrossBlock * 100) / 100, type: 'currency', width: 20 },
    { header: 'Additions', value: r => Math.round(r.additions * 100) / 100, type: 'currency', width: 16 },
    { header: 'Deletions', value: r => Math.round(r.deletions * 100) / 100, type: 'currency', width: 16 },
    { header: `Closing Gross Block (${end})`, value: r => Math.round(r.closingGrossBlock * 100) / 100, type: 'currency', width: 20 },
    { header: `Opening Accumulated Depreciation (${start})`, value: r => Math.round(r.openingAccumulatedDepreciation * 100) / 100, type: 'currency', width: 24 },
    { header: `Depreciation for FY ${fy}`, value: r => Math.round(r.depreciationForYear * 100) / 100, type: 'currency', width: 20 },
    { header: 'Accumulated Depreciation on Deletions', value: r => Math.round(r.accumulatedDepreciationOnDeletions * 100) / 100, type: 'currency', width: 24 },
    { header: `Closing Accumulated Depreciation (${end})`, value: r => Math.round(r.closingAccumulatedDepreciation * 100) / 100, type: 'currency', width: 24 },
    { header: `Opening NBV (${start})`, value: r => Math.round(r.openingNetBookValue * 100) / 100, type: 'currency', width: 20 },
    { header: `Closing NBV (${end})`, value: r => Math.round(r.closingNetBookValue * 100) / 100, type: 'currency', width: 20 },
  ];

  const downloadFar = () => {
    downloadCsv(`far_rollforward_${companyTag}_FY${fy}_${farBasis}_${today()}`, farRows, farColumns);
    showToast(`Downloaded FAR roll-forward for FY ${fy}.`);
  };

  const downloadFarXlsx = async () => {
    setExportingFar(true);
    try {
      const { downloadFormattedXlsx } = await import('../lib/xlsxExport');
      await downloadFormattedXlsx({
        filename: `far_rollforward_${companyTag}_FY${fy}_${farBasis}_${today()}`,
        sheetName: 'FAR Roll-Forward',
        reportTitle: `Fixed Asset Register — Roll-Forward (FY ${fy}, ${farBasis === DepreciationRateType.IncomeTax ? 'Income Tax' : 'Companies Act'})`,
        companyName: companyDisplayName,
        subtitleLines: [`Period: ${start} to ${end}`],
        columns: farXlsxColumns,
        rows: farRows,
        totals: {
          columns: [
            'Asset Count', `Opening Gross Block (${start})`, 'Additions', 'Deletions', `Closing Gross Block (${end})`,
            `Opening Accumulated Depreciation (${start})`, `Depreciation for FY ${fy}`, 'Accumulated Depreciation on Deletions',
            `Closing Accumulated Depreciation (${end})`, `Opening NBV (${start})`, `Closing NBV (${end})`,
          ],
        },
      });
      showToast(`Downloaded formatted FAR roll-forward for FY ${fy}.`);
    } catch (err: any) {
      showToast(err?.message || 'Could not generate the Excel file.', 'error');
    } finally {
      setExportingFar(false);
    }
  };

  const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <div className="bg-slate-50 rounded-lg px-4 py-3">
      <p className="text-xs text-text-light">{label}</p>
      <p className="text-base font-bold text-text-main mt-0.5">{value}</p>
    </div>
  );

  return (
    <div className="max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h2 className="text-xl font-bold text-text-main">Reports</h2>
          <p className="text-sm text-text-light mt-1">Download reports for the selected financial year — as plain CSV, or as a formatted Excel workbook.</p>
        </div>
        <Field label="Financial Year" className="w-48">
          <Select id="reports-fy" value={fy} onChange={e => setFy(e.target.value)}>
            {fyOptions.map(o => <option key={o} value={o}>FY {o}</option>)}
          </Select>
        </Field>
      </div>

      <p className="text-xs text-text-light mb-4">Period: {start} to {end}</p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-card rounded-xl shadow-sm p-5 flex flex-col">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center"><Icon name="box" /></div>
            <div>
              <h3 className="font-semibold text-text-main">Assets Register</h3>
              <p className="text-xs text-text-light">All assets capitalised up to {end}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <Stat label="Assets" value={String(inScope.length)} />
            <Stat label="Gross Cost" value={formatCurrency(totals.cost, true)} />
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-2">
            <PrimaryButton id="download-asset-register" icon={<Icon name="download" className="w-4 h-4" />} onClick={downloadRegister} disabled={inScope.length === 0}>
              Download CSV
            </PrimaryButton>
            <SecondaryButton
              id="download-asset-register-xlsx"
              icon={<Icon name="box" className="w-4 h-4" />}
              onClick={downloadRegisterXlsx}
              disabled={inScope.length === 0 || exportingRegister}
            >
              {exportingRegister ? 'Preparing…' : 'Download Excel (Formatted)'}
            </SecondaryButton>
          </div>
        </section>

        <section className="bg-card rounded-xl shadow-sm p-5 flex flex-col">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center"><Icon name="layers" /></div>
            <div>
              <h3 className="font-semibold text-text-main">Depreciation Report</h3>
              <p className="text-xs text-text-light">Opening, charge and closing book value for FY {fy}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <Stat label="Opening NBV" value={formatCurrency(totals.opening, true)} />
            <Stat label="Depreciation for FY" value={formatCurrency(totals.charge, true)} />
            <Stat label="Accumulated" value={formatCurrency(totals.accumulated, true)} />
            <Stat label="Closing NBV" value={formatCurrency(totals.closing, true)} />
            <Stat label="Closing NBV (Income Tax)" value={formatCurrency(totals.closingIncomeTax, true)} />
          </div>
          <p className="text-xs text-text-light mb-2 -mt-2">
            Income Tax figures use the rates set under Settings → Depreciation Rate Master → Income Tax.
          </p>
          <div className="mt-auto flex flex-wrap items-center gap-2">
            <PrimaryButton id="download-depreciation-report" icon={<Icon name="download" className="w-4 h-4" />} onClick={downloadDepreciation} disabled={depRows.length === 0}>
              Download CSV
            </PrimaryButton>
            <SecondaryButton
              id="download-depreciation-report-xlsx"
              icon={<Icon name="layers" className="w-4 h-4" />}
              onClick={downloadDepreciationXlsx}
              disabled={depRows.length === 0 || exportingDepreciation}
            >
              {exportingDepreciation ? 'Preparing…' : 'Download Excel (Formatted)'}
            </SecondaryButton>
          </div>
        </section>
      </div>

      <section className="bg-card rounded-xl shadow-sm p-5 mt-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center"><Icon name="clipboard" /></div>
            <div>
              <h3 className="font-semibold text-text-main">Fixed Asset Register — Roll-Forward</h3>
              <p className="text-xs text-text-light">Opening gross block, additions, deletions and closing, by category, for FY {fy}</p>
            </div>
          </div>
          <Field label="Basis" className="w-40">
            <Select value={farBasis} onChange={e => setFarBasis(e.target.value as DepreciationRateType)}>
              <option value={DepreciationRateType.CompaniesAct}>Companies Act</option>
              <option value={DepreciationRateType.IncomeTax}>Income Tax</option>
            </Select>
          </Field>
        </div>
        <p className="text-xs text-text-light mb-4 max-w-3xl">
          The Depreciation Report above gives opening/closing NBV and the FY charge; this walks the full roll — gross
          block and accumulated depreciation, each from opening through additions/deletions to closing — the way a
          Schedule II or tax-audit Fixed Asset Register is laid out. The Income Tax basis uses the same SLM/WDV engine
          as Companies Act over the Income Tax Depreciation Rate Master, not a statutory block-of-assets computation
          (block grouping, block-level WDV and the 180-day rule aren't modelled here).
        </p>
        {farRows.length === 0 ? (
          <p className="text-sm text-text-light">No assets in scope for FY {fy}.</p>
        ) : (
          <div className="overflow-x-auto">
            <TableCard>
              <THead columns={['Category', 'Assets', 'Opening Gross Block', 'Additions', 'Deletions', 'Closing Gross Block', 'Opening Acc. Dep.', `Dep. for FY`, 'Acc. Dep. on Deletions', 'Closing Acc. Dep.', 'Closing NBV']} />
              <tbody>
                {farRows.map(r => (
                  <Tr key={r.categoryId}>
                    <Td className="font-medium">{r.categoryName}</Td>
                    <Td>{r.assetCount}</Td>
                    <Td>{formatCurrency(r.openingGrossBlock)}</Td>
                    <Td>{formatCurrency(r.additions)}</Td>
                    <Td>{formatCurrency(r.deletions)}</Td>
                    <Td className="font-medium">{formatCurrency(r.closingGrossBlock)}</Td>
                    <Td>{formatCurrency(r.openingAccumulatedDepreciation)}</Td>
                    <Td>{formatCurrency(r.depreciationForYear)}</Td>
                    <Td>{formatCurrency(r.accumulatedDepreciationOnDeletions)}</Td>
                    <Td className="font-medium">{formatCurrency(r.closingAccumulatedDepreciation)}</Td>
                    <Td className="font-medium">{formatCurrency(r.closingNetBookValue)}</Td>
                  </Tr>
                ))}
                <Tr className="font-semibold bg-slate-50">
                  <Td>Total</Td>
                  <Td>{farTotals.assetCount}</Td>
                  <Td>{formatCurrency(farTotals.openingGrossBlock)}</Td>
                  <Td>{formatCurrency(farTotals.additions)}</Td>
                  <Td>{formatCurrency(farTotals.deletions)}</Td>
                  <Td>{formatCurrency(farTotals.closingGrossBlock)}</Td>
                  <Td>{formatCurrency(farTotals.openingAccumulatedDepreciation)}</Td>
                  <Td>{formatCurrency(farTotals.depreciationForYear)}</Td>
                  <Td>{formatCurrency(farTotals.accumulatedDepreciationOnDeletions)}</Td>
                  <Td>{formatCurrency(farTotals.closingAccumulatedDepreciation)}</Td>
                  <Td>{formatCurrency(farTotals.closingNetBookValue)}</Td>
                </Tr>
              </tbody>
            </TableCard>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 mt-4">
          <PrimaryButton id="download-far-report" icon={<Icon name="download" className="w-4 h-4" />} onClick={downloadFar} disabled={farRows.length === 0}>
            Download CSV
          </PrimaryButton>
          <SecondaryButton
            id="download-far-report-xlsx"
            icon={<Icon name="clipboard" className="w-4 h-4" />}
            onClick={downloadFarXlsx}
            disabled={farRows.length === 0 || exportingFar}
          >
            {exportingFar ? 'Preparing…' : 'Download Excel (Formatted)'}
          </SecondaryButton>
        </div>
      </section>

      <DepreciationRunSection />
    </div>
  );
};

export default Reports;
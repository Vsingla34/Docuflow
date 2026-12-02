import React, { useMemo, useRef, useState } from 'react';
import { useAssetStore } from '../../store/AssetStore';
import { Modal } from '../ui/Overlay';
import { PrimaryButton, SecondaryButton, Checkbox } from '../ui/FormControls';
import Icon from '../icons/Icon';
import { useToast } from '../ui/Toast';
import { describeProblem } from '../../lib/userMessage';
import { analyseAssetImport, errorRowsCsv, ImportAnalysis, templateCsv, validDrafts } from '../../lib/assetImport';
import { formatCurrency, formatDate, today } from '../../lib/format';

const download = (filename: string, csv: string) => {
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
};

const readFile = (file: File): Promise<string> =>
    file.text ? file.text() : new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsText(file); });

type Step = 'choose' | 'preview' | 'done';
const PREVIEW_LIMIT = 200;

/**
 * Import wizard for assets: 1) choose a CSV, 2) preview every row with what is wrong (and download
 * the failed rows to fix), 3) import the rows that are fine. Nothing is saved until the person
 * presses Import, and rows with errors are never imported.
 */
const ImportAssetsWizard: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
    const { state, bulkUploadAssets } = useAssetStore();
    const showToast = useToast();
    const [step, setStep] = useState<Step>('choose');
    const [file, setFile] = useState<File | null>(null);
    const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null);
    const [readError, setReadError] = useState('');
    const [errorsOnly, setErrorsOnly] = useState(false);
    const [confirmSkip, setConfirmSkip] = useState(false);
    const [busy, setBusy] = useState(false);
    const [serverError, setServerError] = useState('');
    const [imported, setImported] = useState(0);
    const input = useRef<HTMLInputElement>(null);

    const existingTags = useMemo(
        () => [...state.assets.map(a => a.assetTag), ...(state.inventoryItems || []).map(i => i.itemTag)].filter(Boolean) as string[],
        [state.assets, state.inventoryItems],
    );

    const reset = () => { setStep('choose'); setFile(null); setAnalysis(null); setReadError(''); setServerError(''); setErrorsOnly(false); setConfirmSkip(false); setImported(0); if (input.current) input.current.value = ''; };
    const close = () => { reset(); onClose(); };

    const choose = async (f: File | null) => {
        setFile(f); setReadError(''); setAnalysis(null);
        if (!f) return;
        try {
            const text = await readFile(f);
            const result = analyseAssetImport(text, {
                categories: state.categories, locations: state.locations, departments: state.departments,
                existingTags, depreciationRateRules: state.depreciationRateRules,
            });
            if (result.fatal) { setReadError(result.fatal); return; }
            setAnalysis(result);
            setStep('preview');
        } catch {
            setReadError('That file could not be read. Save it as CSV (comma separated) and try again.');
        }
    };

    const runImport = async () => {
        if (!analysis || !file) return;
        const drafts = validDrafts(analysis);
        setBusy(true); setServerError('');
        const res = await bulkUploadAssets(drafts, file.name);
        setBusy(false);
        if (!res.ok) {
            const p = describeProblem(res.error || 'Upload failed.');
            setServerError(p.detail ? `${p.title} ${p.detail}` : p.title);
            return;
        }
        setImported(drafts.length);
        setStep('done');
        showToast(`Imported ${drafts.length} asset${drafts.length === 1 ? '' : 's'}.`);
    };

    const shownRows = analysis ? (errorsOnly ? analysis.rows.filter(r => r.errors.length > 0) : analysis.rows).slice(0, PREVIEW_LIMIT) : [];
    const hiddenRows = analysis ? (errorsOnly ? analysis.errorCount : analysis.rows.length) - shownRows.length : 0;
    const nameOf = (list: { id: string; name: string }[], id: string) => list.find(x => x.id === id)?.name || '—';

    return (
        <Modal isOpen={isOpen} onClose={busy ? () => { } : close} title="Import assets" wide>
            {step === 'choose' && (
                <div className="space-y-4">
                    <ol className="text-sm text-text-light list-decimal pl-5 space-y-1">
                        <li>Download the template and fill in one asset per row.</li>
                        <li>Choose the file. You'll see every row checked before anything is saved.</li>
                        <li>Fix any problems (you can download just the failed rows) and import.</li>
                    </ol>
                    <button onClick={() => download('assets_template.csv', templateCsv())} className="text-sm font-medium text-primary hover:underline flex items-center gap-2">
                        <Icon name="download" className="w-4 h-4" /> Download CSV template
                    </button>
                    <p className="text-xs text-text-light">Category, Location and Department must match a code or exact name from Masters. Dates: DD-MM-YYYY or YYYY-MM-DD. Leave AssetTag blank to use your numbering series.</p>
                    <div className="border-2 border-dashed border-border rounded-xl p-8 text-center bg-slate-50">
                        <input ref={input} type="file" accept=".csv,text/csv" className="hidden" id="import-csv" onChange={e => choose(e.target.files?.[0] || null)} />
                        <label htmlFor="import-csv" className="cursor-pointer flex flex-col items-center">
                            <div className="w-12 h-12 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center mb-3"><Icon name="arrowLeft" className="w-6 h-6 rotate-90" /></div>
                            <span className="font-semibold text-text-main">{file ? file.name : 'Click to choose a CSV file'}</span>
                        </label>
                    </div>
                    {readError && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg p-3">{readError}</p>}
                </div>
            )}

            {step === 'preview' && analysis && (
                <div className="space-y-4">
                    <div className="flex flex-wrap gap-3 text-sm">
                        <span className="rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-3 py-1 font-medium">{analysis.okCount} ready</span>
                        {analysis.warningCount > 0 && <span className="rounded-full bg-amber-50 text-amber-700 border border-amber-200 px-3 py-1 font-medium">{analysis.warningCount} with notes</span>}
                        <span className={`rounded-full border px-3 py-1 font-medium ${analysis.errorCount ? 'bg-red-50 text-red-700 border-red-200' : 'bg-slate-50 text-text-light border-border'}`}>{analysis.errorCount} with errors</span>
                        <span className="text-text-light py-1">{file?.name} · {analysis.rows.length} rows</span>
                    </div>

                    {analysis.errorCount > 0 && (
                        <div className="flex flex-wrap items-center gap-4">
                            <SecondaryButton icon={<Icon name="download" className="w-4 h-4" />} onClick={() => download(`import_errors_${today()}.csv`, errorRowsCsv(analysis))}>Download rows with errors</SecondaryButton>
                            <Checkbox label="Show only rows with errors" checked={errorsOnly} onChange={setErrorsOnly} />
                        </div>
                    )}

                    <div className="max-h-80 overflow-auto border border-border rounded-lg">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 text-text-light uppercase tracking-wide sticky top-0">
                                <tr>{['Line', '', 'Tag', 'Name', 'Category', 'Location', 'Cost', 'Date', 'Notes'].map(h => <th key={h} className="py-2 px-3 font-semibold whitespace-nowrap">{h}</th>)}</tr>
                            </thead>
                            <tbody>
                                {shownRows.map(r => (
                                    <tr key={r.line} className={`border-t border-border align-top ${r.errors.length ? 'bg-red-50/50' : ''}`}>
                                        <td className="py-2 px-3 text-text-light">{r.line}</td>
                                        <td className="py-2 px-3">{r.errors.length ? <span className="text-red-600 font-bold" title="Will not be imported">✕</span> : r.warnings.length ? <span className="text-amber-600 font-bold">!</span> : <span className="text-emerald-600 font-bold">✓</span>}</td>
                                        <td className="py-2 px-3 font-mono">{r.draft?.assetTag || r.cells[0] || <span className="text-text-light">auto</span>}</td>
                                        <td className="py-2 px-3">{r.draft?.name || r.cells[1] || ''}</td>
                                        <td className="py-2 px-3">{r.draft ? nameOf(state.categories, r.draft.categoryId) : r.cells[2]}</td>
                                        <td className="py-2 px-3">{r.draft ? nameOf(state.locations, r.draft.locationId) : r.cells[3]}</td>
                                        <td className="py-2 px-3 whitespace-nowrap">{r.draft ? formatCurrency(r.draft.purchaseCost) : r.cells[5]}</td>
                                        <td className="py-2 px-3 whitespace-nowrap">{r.draft ? formatDate(r.draft.purchaseDate) : r.cells[6]}</td>
                                        <td className="py-2 px-3 max-w-xs">
                                            {r.errors.map((e, i) => <p key={i} className="text-red-700">{e}</p>)}
                                            {r.warnings.map((w, i) => <p key={i} className="text-amber-700">{w}</p>)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {hiddenRows > 0 && <p className="text-xs text-text-light">Showing the first {PREVIEW_LIMIT}. {hiddenRows} more are not shown here but are included in the checks and in the error download.</p>}

                    {analysis.errorCount > 0 && analysis.okCount > 0 && (
                        <Checkbox checked={confirmSkip} onChange={setConfirmSkip} label={`I understand the ${analysis.errorCount} row${analysis.errorCount === 1 ? '' : 's'} with errors will be skipped and not imported.`} />
                    )}
                    {serverError && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">{serverError} Nothing was imported.</p>}

                    <div className="flex justify-between gap-3 pt-2">
                        <SecondaryButton disabled={busy} onClick={reset}>Choose another file</SecondaryButton>
                        <div className="flex gap-3">
                            <SecondaryButton disabled={busy} onClick={close}>Cancel</SecondaryButton>
                            <PrimaryButton disabled={busy || analysis.okCount === 0 || (analysis.errorCount > 0 && !confirmSkip)} onClick={runImport}>
                                {busy ? 'Importing…' : `Import ${analysis.okCount} asset${analysis.okCount === 1 ? '' : 's'}`}
                            </PrimaryButton>
                        </div>
                    </div>
                </div>
            )}

            {step === 'done' && analysis && (
                <div className="text-center py-6 space-y-3">
                    <div className="mx-auto w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center"><Icon name="check" className="w-6 h-6" /></div>
                    <p className="text-lg font-semibold">{imported} asset{imported === 1 ? '' : 's'} imported</p>
                    {analysis.errorCount > 0 && (
                        <>
                            <p className="text-sm text-text-light">{analysis.errorCount} row{analysis.errorCount === 1 ? ' was' : 's were'} skipped. Fix them and import again.</p>
                            <SecondaryButton icon={<Icon name="download" className="w-4 h-4" />} onClick={() => download(`import_errors_${today()}.csv`, errorRowsCsv(analysis))}>Download skipped rows</SecondaryButton>
                        </>
                    )}
                    <div className="pt-3"><PrimaryButton onClick={close}>Done</PrimaryButton></div>
                </div>
            )}
        </Modal>
    );
};

export default ImportAssetsWizard;
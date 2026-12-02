import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
    CONTACT_MAX, DESCRIPTION_MAX, NAME_MAX, ReportInput, SEVERITIES, cleanText, submitMessage, tokenFromPath, validateReport,
} from '../lib/publicReport';

interface AssetInfo { companyName: string; assetTag: string; assetName: string; location?: string }

/**
 * Public page opened by scanning an asset's QR sticker. No sign-in, no company data beyond the
 * four fields the database function returns. Deliberately self-contained: no store, no router
 * context, no app chrome.
 */
const PublicReport: React.FC = () => {
    const token = tokenFromPath(window.location.pathname);
    const [asset, setAsset] = useState<AssetInfo | null>(null);
    const [state, setState] = useState<'loading' | 'ready' | 'invalid' | 'sent'>(token ? 'loading' : 'invalid');
    const [form, setForm] = useState<ReportInput>({ name: '', contact: '', description: '', severity: '' });
    const [trap, setTrap] = useState(''); // honeypot: real people never see or fill this
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!token) return;
        let cancelled = false;
        (async () => {
            const { data, error: err } = await supabase.rpc('public_asset_for_report', { p_token: token });
            if (cancelled) return;
            if (err || !data) { setState('invalid'); return; }
            setAsset(data as AssetInfo);
            setState('ready');
        })();
        return () => { cancelled = true; };
    }, [token]);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!token || busy) return;
        const problem = validateReport(form);
        if (problem) { setError(problem); return; }
        setError(null);
        if (trap) { setState('sent'); return; } // a bot filled the hidden field: pretend success, send nothing
        setBusy(true);
        const { data, error: err } = await supabase.rpc('public_submit_problem', {
            p_token: token,
            p_name: cleanText(form.name, NAME_MAX),
            p_contact: cleanText(form.contact, CONTACT_MAX),
            p_description: cleanText(form.description, DESCRIPTION_MAX),
            p_severity: form.severity,
        });
        setBusy(false);
        const res = submitMessage(err ? { ok: false } : (data as any));
        if (res.ok) setState('sent'); else setError(res.message);
    };

    const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500';

    return (
        <div className="min-h-screen bg-slate-50 flex items-start sm:items-center justify-center p-4">
            <div className="w-full max-w-md bg-white rounded-xl shadow-sm border border-slate-200 p-6 space-y-4">
                {state === 'loading' && <p className="text-sm text-slate-500 text-center py-8">Loading…</p>}

                {state === 'invalid' && (
                    <div className="text-center py-6 space-y-2">
                        <h1 className="text-lg font-bold text-slate-900">This link isn't valid</h1>
                        <p className="text-sm text-slate-500">The QR code may be out of date. Please contact your asset team directly.</p>
                    </div>
                )}

                {state === 'sent' && (
                    <div className="text-center py-6 space-y-2">
                        <h1 className="text-lg font-bold text-slate-900">Thank you</h1>
                        <p className="text-sm text-slate-500">{submitMessage({ ok: true }).message}</p>
                    </div>
                )}

                {state === 'ready' && asset && (
                    <form onSubmit={submit} className="space-y-4" noValidate>
                        <div>
                            <p className="text-xs uppercase tracking-wide text-slate-500">{asset.companyName}</p>
                            <h1 className="text-lg font-bold text-slate-900">Report a problem</h1>
                            <p className="text-sm text-slate-600 mt-1"><span className="font-semibold">{asset.assetName}</span> · {asset.assetTag}{asset.location ? ` · ${asset.location}` : ''}</p>
                        </div>

                        <fieldset className="space-y-2">
                            <legend className="text-sm font-medium text-slate-700">How badly is it affected? <span className="text-red-600">*</span></legend>
                            {SEVERITIES.map(s => (
                                <label key={s} className="flex items-center gap-2 text-sm text-slate-800">
                                    <input type="radio" name="severity" checked={form.severity === s} onChange={() => setForm(f => ({ ...f, severity: s }))} /> {s}
                                </label>
                            ))}
                        </fieldset>

                        <label className="block text-sm font-medium text-slate-700">What's wrong? <span className="text-red-600">*</span>
                            <textarea className={`${field} mt-1`} rows={4} maxLength={DESCRIPTION_MAX} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="e.g. Screen flickers and the laptop shuts down after a few minutes" />
                        </label>
                        <label className="block text-sm font-medium text-slate-700">Your name (optional)
                            <input className={`${field} mt-1`} maxLength={NAME_MAX} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} autoComplete="name" />
                        </label>
                        <label className="block text-sm font-medium text-slate-700">Email or phone (optional, so we can follow up)
                            <input className={`${field} mt-1`} maxLength={CONTACT_MAX} value={form.contact} onChange={e => setForm(f => ({ ...f, contact: e.target.value }))} autoComplete="email" />
                        </label>

                        {/* Honeypot, hidden from people and assistive tech */}
                        <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', height: 0, overflow: 'hidden' }}>
                            <label>Website<input tabIndex={-1} autoComplete="off" value={trap} onChange={e => setTrap(e.target.value)} /></label>
                        </div>

                        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
                        <button type="submit" disabled={busy} className="w-full rounded-lg bg-blue-600 text-white text-sm font-semibold py-2.5 hover:bg-blue-700 disabled:opacity-60">
                            {busy ? 'Sending…' : 'Send report'}
                        </button>
                        <p className="text-[11px] text-slate-400 text-center">Your report goes to the asset team. Please don't include passwords or sensitive information.</p>
                    </form>
                )}
            </div>
        </div>
    );
};

export default PublicReport;
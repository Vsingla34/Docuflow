import React, { useEffect, useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { ApprovalDocType } from '../types';
import { PageKey } from '../components/layout/nav';
import { Field, Input, PrimaryButton, SecondaryButton, Select, TextArea } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import Icon from '../components/icons/Icon';
import { formatCurrency, today, uid } from '../lib/format';
import {
    CartLine, MAX_QTY_PER_LINE, addToCart, buildRequisitionDraft, cartCount, cartTotal, catalogCategories, catalogEntries,
    filterCatalog, pruneCart, removeFromCart, setCartQty, validateRequest,
} from '../lib/assetCatalog';

const AssetCatalog: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
    const { state, currentUser, me, submitRequisition, hasActiveDoaRules } = useAssetStore();
    const showToast = useToast();
    const { categories, variants, departments, locations } = state;

    const entries = useMemo(() => catalogEntries(categories, variants), [categories, variants]);
    const cats = useMemo(() => catalogCategories(entries), [entries]);

    const [query, setQuery] = useState('');
    const [categoryId, setCategoryId] = useState('');
    const [cart, setCart] = useState<CartLine[]>([]);
    const [departmentId, setDepartmentId] = useState(me?.departmentId || departments[0]?.id || '');
    const [locationId, setLocationId] = useState(me?.locationId || locations[0]?.id || '');
    const [requiredBy, setRequiredBy] = useState('');
    const [justification, setJustification] = useState('');
    const [busy, setBusy] = useState(false);

    // Keep the cart honest if a variant is deactivated while the page is open.
    useEffect(() => { setCart(c => { const p = pruneCart(c, entries); return p.length === c.length ? c : p; }); }, [entries]);

    const shown = useMemo(() => filterCatalog(entries, { query, categoryId }), [entries, query, categoryId]);
    const byId = useMemo(() => new Map(entries.map(e => [e.variant.id, e] as const)), [entries]);
    const total = cartTotal(cart, entries);

    const submit = async () => {
        const form = { departmentId, locationId, requiredBy, justification };
        const problem = validateRequest(cart, entries, form, today());
        if (problem) { showToast(problem, 'error'); return; }
        if (!hasActiveDoaRules(ApprovalDocType.Requisition)) {
            showToast('No approval rules exist for Purchase Requisitions yet. Ask your Superadmin to configure Governance → DOA Rules.', 'error');
            return;
        }
        const requesterId = me?.id || currentUser.id;
        setBusy(true);
        try {
            await submitRequisition(buildRequisitionDraft(cart, entries, form, requesterId, requesterId, () => uid('rl')));
            showToast('Request submitted for approval.');
            setCart([]); setJustification(''); setRequiredBy('');
            onNavigate('requisitions');
        } catch (e) {
            showToast(e instanceof Error ? e.message : 'Could not submit the request.', 'error');
        } finally {
            setBusy(false);
        }
    };

    if (!entries.length) {
        return <EmptyState icon="box" title="The catalog is empty" message="No active asset variants exist yet. Ask an administrator to add variants under Categories." />;
    }

    return (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-5">
            <div className="space-y-4">
                <div className="flex flex-wrap gap-2 items-center">
                    <div className="flex-1 min-w-[220px]"><Input placeholder="Search by name, make, model or spec…" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search catalog" /></div>
                    <div className="w-48"><Select value={categoryId} onChange={e => setCategoryId(e.target.value)} aria-label="Category"><option value="">All categories</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>
                </div>

                {!shown.length ? (
                    <div className="text-sm text-text-light py-10 text-center">Nothing matches your search.</div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3">
                        {shown.map(({ variant: v, category: c }) => {
                            const inCart = cart.find(l => l.variantId === v.id);
                            return (
                                <div key={v.id} className="rounded-lg border border-border bg-card p-4 flex flex-col gap-2">
                                    <div className="text-[11px] uppercase tracking-wide text-text-light">{c.name}</div>
                                    <div className="font-semibold text-text">{v.name}</div>
                                    <div className="text-xs text-text-light">{[v.manufacturer, v.modelNumber].filter(Boolean).join(' · ')}</div>
                                    {v.specifications.length > 0 && (
                                        <ul className="text-xs text-text-light space-y-0.5">
                                            {v.specifications.slice(0, 5).map(s => <li key={s.label}><span className="font-medium">{s.label}:</span> {s.value}</li>)}
                                        </ul>
                                    )}
                                    <div className="mt-auto pt-2 flex items-center justify-between">
                                        <div>
                                            <div className="font-semibold">{formatCurrency(v.standardCost)}</div>
                                            <div className="text-[11px] text-text-light">{v.warrantyMonths ? `${v.warrantyMonths} mo warranty` : 'No warranty listed'} · per {v.uom || 'unit'}</div>
                                        </div>
                                        <PrimaryButton onClick={() => setCart(c2 => addToCart(c2, v.id))}>{inCart ? `Add another (${inCart.quantity})` : 'Add to request'}</PrimaryButton>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            <aside className="rounded-lg border border-border bg-card p-4 h-fit xl:sticky xl:top-4 space-y-3">
                <div className="flex items-center gap-2 font-semibold"><Icon name="clipboard" className="w-4 h-4" /> Your request ({cartCount(cart)})</div>
                {!cart.length ? (
                    <p className="text-sm text-text-light">Add items from the catalog. Prices are standard costs; procurement confirms the final price.</p>
                ) : (
                    <ul className="divide-y divide-border">
                        {cart.map(l => {
                            const e = byId.get(l.variantId);
                            if (!e) return null;
                            return (
                                <li key={l.variantId} className="py-2 flex items-center gap-2">
                                    <div className="flex-1 min-w-0">
                                        <div className="text-sm font-medium truncate">{e.variant.name}</div>
                                        <div className="text-xs text-text-light">{formatCurrency(e.variant.standardCost * l.quantity)}</div>
                                    </div>
                                    <input type="number" min={1} max={MAX_QTY_PER_LINE} value={l.quantity} aria-label={`Quantity of ${e.variant.name}`}
                                        onChange={ev => setCart(c => setCartQty(c, l.variantId, Number(ev.target.value)))}
                                        className="w-16 rounded border border-border bg-card px-2 py-1 text-sm" />
                                    <button type="button" aria-label={`Remove ${e.variant.name}`} onClick={() => setCart(c => removeFromCart(c, l.variantId))} className="text-text-light hover:text-red-600 text-lg leading-none">×</button>
                                </li>
                            );
                        })}
                    </ul>
                )}
                <div className="flex justify-between text-sm font-semibold border-t border-border pt-2"><span>Estimated total</span><span>{formatCurrency(total)}</span></div>

                <Field label="Department" required><Select value={departmentId} onChange={e => setDepartmentId(e.target.value)}>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
                <Field label="Needed at" required><Select value={locationId} onChange={e => setLocationId(e.target.value)}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
                <Field label="Needed by" required><Input type="date" min={today()} value={requiredBy} onChange={e => setRequiredBy(e.target.value)} /></Field>
                <Field label="Why do you need this?" required><TextArea rows={3} value={justification} onChange={e => setJustification(e.target.value)} placeholder="e.g. New joiner starting 1 Dec needs a laptop" /></Field>

                <div className="flex gap-2">
                    <PrimaryButton onClick={submit} disabled={busy || !cart.length}>{busy ? 'Submitting…' : 'Submit for approval'}</PrimaryButton>
                    {cart.length > 0 && <SecondaryButton onClick={() => setCart([])}>Clear</SecondaryButton>}
                </div>
                <p className="text-[11px] text-text-light">Your request is raised as a Purchase Requisition and follows the normal approval chain.</p>
            </aside>
        </div>
    );
};

export default AssetCatalog;
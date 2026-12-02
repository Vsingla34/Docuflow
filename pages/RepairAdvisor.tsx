import React, { useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { PageKey } from '../components/layout/nav';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { Input, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import { formatCurrency, today } from '../lib/format';
import { AdvisorResult, Verdict, advise, adviseAll, round1, summariseAdvice } from '../lib/repairAdvisor';

const TONE: Record<Verdict, 'red' | 'amber' | 'green'> = { Replace: 'red', Review: 'amber', Repair: 'green' };

const RepairAdvisor: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
    const { state } = useAssetStore();
    const [filter, setFilter] = useState<Verdict | 'all'>('all');
    const [open, setOpen] = useState<string | null>(null);
    const [quotes, setQuotes] = useState<Record<string, string>>({});
    const asOf = today();

    const opts = useMemo(() => ({ asOf, variants: state.variants, overrides: state.depreciationRateRules }), [asOf, state.variants, state.depreciationRateRules]);
    const results = useMemo(() => adviseAll(state.assets, state.serviceTickets, opts), [state.assets, state.serviceTickets, opts]);
    const summary = useMemo(() => summariseAdvice(results), [results]);
    const shown = filter === 'all' ? results : results.filter(r => r.verdict === filter);
    const assetOf = (id: string) => state.assets.find(a => a.id === id);

    /** Re-score with a quoted repair cost typed in the row, to answer "should we approve this quote?" */
    const withQuote = (r: AdvisorResult): AdvisorResult => {
        const q = Number(quotes[r.assetId]);
        const a = assetOf(r.assetId);
        if (!a || !Number.isFinite(q) || q <= 0) return r;
        return advise(a, state.serviceTickets, { ...opts, proposedRepairCost: q });
    };

    return (
        <div className="space-y-5">
            <ListToolbar title="Repair or replace" count={results.length}>
                <select className="rounded-lg border border-border bg-card px-3 py-2 text-sm" value={filter} onChange={e => setFilter(e.target.value as any)} aria-label="Verdict filter">
                    <option value="all">All verdicts</option><option value="Replace">Replace</option><option value="Review">Review</option><option value="Repair">Keep repairing</option>
                </select>
                <SecondaryButton onClick={() => onNavigate('replacements')}>Replacements</SecondaryButton>
            </ListToolbar>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                    { label: 'Recommend replace', value: String(summary.replace) },
                    { label: 'Need a review', value: String(summary.review) },
                    { label: 'Replacement cost of "Replace" list', value: formatCurrency(summary.replaceCost, true) },
                    { label: 'Repair spend, last 12 months', value: formatCurrency(summary.repairSpend12m, true) },
                ].map(k => (
                    <div key={k.label} className="rounded-lg border border-border bg-card p-4"><div className="text-xs text-text-light">{k.label}</div><div className="text-xl font-bold mt-1">{k.value}</div></div>
                ))}
            </div>

            <p className="text-xs text-text-light">A score from 0 to 100 built from repair spend against replacement cost, age against useful life, breakdown frequency, condition and warranty. Net book value is shown for information only; it does not drive the score. This is decision support, not an automatic action.</p>

            {!shown.length ? (
                <EmptyState icon="check" title="Nothing to flag" message="No in-service asset shows repair-or-replace signals right now." />
            ) : (
                <TableCard>
                    <THead columns={['Asset', 'Score', 'Verdict', 'Repairs (12 mo / lifetime)', 'Replacement cost', 'Age / life', '']} />
                    <tbody>
                        {shown.map(base => {
                            const r = withQuote(base);
                            const a = assetOf(r.assetId);
                            const isOpen = open === r.assetId;
                            return (
                                <React.Fragment key={r.assetId}>
                                    <Tr onClick={() => setOpen(isOpen ? null : r.assetId)}>
                                        <Td><div className="font-medium">{a?.assetTag}</div><div className="text-xs text-text-light">{a?.name}</div></Td>
                                        <Td><span className="font-semibold">{r.score}</span></Td>
                                        <Td><Pill label={r.verdict === 'Repair' ? 'Keep repairing' : r.verdict} tone={TONE[r.verdict]} /></Td>
                                        <Td>{formatCurrency(r.recentRepairSpend)} / {formatCurrency(r.lifetimeRepairSpend)}</Td>
                                        <Td>{formatCurrency(r.replacementCost)}</Td>
                                        <Td>{round1(r.ageYears)} / {a?.usefulLifeYears} yrs</Td>
                                        <Td><span className="text-xs text-primary">{isOpen ? 'Hide' : 'Why?'}</span></Td>
                                    </Tr>
                                    {isOpen && (
                                        <tr><td colSpan={7} className="bg-slate-50 px-5 py-4">
                                            <div className="grid md:grid-cols-2 gap-4">
                                                <div>
                                                    <div className="text-sm font-semibold mb-1">Why this score</div>
                                                    <ul className="text-sm space-y-1">
                                                        {r.reasons.map((x, i) => <li key={i} className="flex gap-2"><span className={`font-mono w-10 shrink-0 ${x.points < 0 ? 'text-emerald-600' : 'text-red-600'}`}>{x.points > 0 ? '+' : ''}{x.points}</span><span>{x.text}</span></li>)}
                                                    </ul>
                                                    <p className="text-sm mt-3">{r.recommendation}</p>
                                                </div>
                                                <div className="space-y-2 text-sm">
                                                    <div>Replacement cost basis: <strong>{r.replacementCostSource}</strong></div>
                                                    <div>Net book value now: <strong>{formatCurrency(r.netBookValue)}</strong></div>
                                                    <label className="block">Got a repair quote? Test it:
                                                        <Input type="number" min={0} placeholder="Quoted repair cost" value={quotes[r.assetId] || ''} onChange={e => setQuotes(q => ({ ...q, [r.assetId]: e.target.value }))} />
                                                    </label>
                                                    {r.verdict === 'Replace' && <PrimaryButton onClick={() => onNavigate('replacements')}>Start a replacement</PrimaryButton>}
                                                </div>
                                            </div>
                                        </td></tr>
                                    )}
                                </React.Fragment>
                            );
                        })}
                    </tbody>
                </TableCard>
            )}
        </div>
    );
};

export default RepairAdvisor;
import React, { useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { PageKey } from '../components/layout/nav';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { Field, Input, SecondaryButton, Select } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import { downloadCsv, CsvColumn } from '../lib/csvExport';
import { formatCurrency, formatDate, today } from '../lib/format';
import { CoverStatus, GapRow, buildGapRows, gapsOnly, groupByPolicy, summariseGaps } from '../lib/insuranceGap';

const TONE: Record<CoverStatus, 'red' | 'amber' | 'blue' | 'green' | 'slate'> = {
    Expired: 'red', Uninsured: 'red', Incomplete: 'amber', 'Expiring soon': 'amber', Covered: 'green',
};

const InsuranceGap: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
    const { state } = useAssetStore();
    const [filter, setFilter] = useState<CoverStatus | 'all'>('all');
    const [minValue, setMinValue] = useState('0');
    const [soonDays, setSoonDays] = useState(60);

    const rows = useMemo(() => buildGapRows(state.assets, {
        asOf: today(), soonDays, minValue: Number(minValue) || 0, variants: state.variants, claims: state.insuranceClaims,
    }), [state.assets, state.variants, state.insuranceClaims, soonDays, minValue]);
    const summary = useMemo(() => summariseGaps(rows), [rows]);
    const gaps = useMemo(() => gapsOnly(rows), [rows]);
    const shown = filter === 'all' ? gaps : gaps.filter(g => g.status === filter);
    const policies = useMemo(() => groupByPolicy(rows), [rows]);

    const asset = (id: string) => state.assets.find(a => a.id === id);
    const catName = (id: string) => state.categories.find(c => c.id === id)?.name || '';
    const COLS: CsvColumn<GapRow>[] = [
        { header: 'Asset tag', value: r => asset(r.assetId)?.assetTag },
        { header: 'Asset', value: r => asset(r.assetId)?.name },
        { header: 'Category', value: r => catName(r.categoryId) },
        { header: 'Cover status', value: r => r.status },
        { header: 'Policy no', value: r => r.policyNo },
        { header: 'Expiry', value: r => r.expiry },
        { header: 'Days to expiry', value: r => r.daysToExpiry },
        { header: 'Replacement value', value: r => r.exposure },
        { header: 'Net book value', value: r => r.netBookValue },
        { header: 'Open claims', value: r => r.openClaims },
        { header: 'Note', value: r => r.note },
    ];

    const tiles = [
        { label: 'Value with current cover', value: `${summary.coveredPct}%` },
        { label: 'Uninsured', value: `${summary.counts.Uninsured} · ${formatCurrency(summary.exposure.Uninsured, true)}` },
        { label: 'Lapsed', value: `${summary.counts.Expired} · ${formatCurrency(summary.exposure.Expired, true)}` },
        { label: `Expiring in ${soonDays} days`, value: `${summary.counts['Expiring soon']} · ${formatCurrency(summary.exposure['Expiring soon'], true)}` },
    ];

    return (
        <div className="space-y-5">
            <ListToolbar title="Insurance gaps" count={gaps.length}>
                <SecondaryButton onClick={() => downloadCsv(`insurance_gaps_${today()}.csv`, shown, COLS)} disabled={!shown.length}>Download CSV</SecondaryButton>
                <SecondaryButton onClick={() => onNavigate('insuranceClaims')}>Claims</SecondaryButton>
                <SecondaryButton onClick={() => onNavigate('assets')}>Fix in Asset Register</SecondaryButton>
            </ListToolbar>

            <div className="grid sm:grid-cols-3 gap-3 rounded-lg border border-border bg-card p-4">
                <Field label="Show"><Select value={filter} onChange={e => setFilter(e.target.value as any)}><option value="all">All gaps</option>{(['Expired', 'Uninsured', 'Incomplete', 'Expiring soon'] as CoverStatus[]).map(s => <option key={s} value={s}>{s}</option>)}</Select></Field>
                <Field label="Ignore assets worth less than"><Input type="number" min={0} value={minValue} onChange={e => setMinValue(e.target.value)} /></Field>
                <Field label="'Expiring soon' window"><Select value={soonDays} onChange={e => setSoonDays(Number(e.target.value))}>{[30, 60, 90].map(n => <option key={n} value={n}>{n} days</option>)}</Select></Field>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {tiles.map(k => <div key={k.label} className="rounded-lg border border-border bg-card p-4"><div className="text-xs text-text-light">{k.label}</div><div className="text-lg font-bold mt-1">{k.value}</div></div>)}
            </div>
            {summary.openClaimsOnLapsed > 0 && (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 text-red-700 text-sm px-4 py-3">
                    {summary.openClaimsOnLapsed} asset{summary.openClaimsOnLapsed === 1 ? ' has' : 's have'} an open insurance claim but no current cover on record. Check the policy details before the insurer asks.
                </div>
            )}

            {!shown.length ? (
                <EmptyState icon="shield" title="No gaps found" message="Every in-service asset in this view has a policy number and an unexpired policy." />
            ) : (
                <TableCard>
                    <THead columns={['Asset', 'Status', 'Policy', 'Expiry', 'Replacement value', 'Notes']} />
                    <tbody>
                        {shown.map(r => (
                            <Tr key={r.assetId}>
                                <Td><div className="font-medium">{asset(r.assetId)?.assetTag}</div><div className="text-xs text-text-light">{asset(r.assetId)?.name} · {catName(r.categoryId)}</div></Td>
                                <Td><Pill label={r.status} tone={TONE[r.status]} /></Td>
                                <Td>{r.policyNo || '—'}</Td>
                                <Td>{r.expiry ? formatDate(r.expiry) : '—'}</Td>
                                <Td>{formatCurrency(r.exposure)}</Td>
                                <Td><span className="text-xs">{r.note}{r.openClaims > 0 ? ` ${r.openClaims} open claim${r.openClaims === 1 ? '' : 's'}.` : ''}</span></Td>
                            </Tr>
                        ))}
                    </tbody>
                </TableCard>
            )}

            {policies.length > 0 && (
                <div>
                    <h3 className="text-sm font-semibold mb-2">Policies on record</h3>
                    <TableCard>
                        <THead columns={['Policy', 'Assets', 'Replacement value', 'Earliest expiry', 'Latest expiry']} />
                        <tbody>
                            {policies.map(p => (
                                <Tr key={p.policyNo}><Td className="font-medium">{p.policyNo}</Td><Td>{p.assets}</Td><Td>{formatCurrency(p.exposure)}</Td><Td>{p.earliestExpiry ? formatDate(p.earliestExpiry) : '—'}</Td><Td>{p.latestExpiry ? formatDate(p.latestExpiry) : '—'}</Td></Tr>
                            ))}
                        </tbody>
                    </TableCard>
                </div>
            )}
            <p className="text-xs text-text-light">Based on the policy number and expiry date recorded on each asset. It cannot tell whether the sum insured is enough. "Replacement value" is the variant's standard cost, or the original cost when there is no variant. Update many assets at once with Bulk Edit in the Asset Register.</p>
        </div>
    );
};

export default InsuranceGap;
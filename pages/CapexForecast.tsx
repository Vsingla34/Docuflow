import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useAssetStore } from '../store/AssetStore';
import { PageKey } from '../components/layout/nav';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Field, Input, Select, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import { downloadCsv, CsvColumn } from '../lib/csvExport';
import { formatCurrency, formatDate, today } from '../lib/format';
import { CapexItem, OverdueMode, budgetedFor, buildCapexForecast } from '../lib/capexForecast';

const CapexForecast: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
    const { state, currentCompany } = useAssetStore();
    const [years, setYears] = useState(5);
    const [inflation, setInflation] = useState('5');
    const [overdueMode, setOverdueMode] = useState<OverdueMode>('spread');
    const [openFy, setOpenFy] = useState<string | null>(null);

    const startMonth = currentCompany?.fiscalYearStartMonth || 4;
    const forecast = useMemo(() => buildCapexForecast(state.assets, {
        asOf: today(), startMonth, years, inflationPct: Number(inflation) || 0, overdueMode, variants: state.variants,
    }), [state.assets, state.variants, startMonth, years, inflation, overdueMode]);

    const catName = (id: string) => state.categories.find(c => c.id === id)?.name || 'Uncategorised';
    const asset = (id: string) => state.assets.find(a => a.id === id);
    const chart = forecast.years.map(y => ({ fy: y.fy, Forecast: y.total, Budget: budgetedFor(state.budgets, y.fy) }));

    const COLS: CsvColumn<CapexItem>[] = [
        { header: 'Fiscal year', value: i => i.fy },
        { header: 'Asset tag', value: i => asset(i.assetId)?.assetTag },
        { header: 'Asset', value: i => asset(i.assetId)?.name },
        { header: 'Category', value: i => catName(i.categoryId) },
        { header: 'Life ends', value: i => i.dueDate },
        { header: 'Overdue', value: i => (i.overdue ? 'Yes' : 'No') },
        { header: 'Replacement cost today', value: i => i.baseCost },
        { header: 'Forecast cost', value: i => i.cost },
    ];

    const hasData = forecast.items.length > 0 || forecast.beyondHorizonCount > 0;

    return (
        <div className="space-y-5">
            <ListToolbar title="Capex forecast" count={forecast.items.length}>
                <SecondaryButton onClick={() => downloadCsv(`capex_forecast_${today()}.csv`, forecast.items, COLS)} disabled={!forecast.items.length}>Download CSV</SecondaryButton>
                <SecondaryButton onClick={() => onNavigate('budgets')}>Budgets</SecondaryButton>
            </ListToolbar>

            <div className="grid sm:grid-cols-3 gap-3 rounded-lg border border-border bg-card p-4">
                <Field label="Horizon"><Select value={years} onChange={e => setYears(Number(e.target.value))}>{[3, 5, 7, 10].map(n => <option key={n} value={n}>{n} fiscal years</option>)}</Select></Field>
                <Field label="Price inflation per year (%)"><Input type="number" min={0} max={50} step={0.5} value={inflation} onChange={e => setInflation(e.target.value)} /></Field>
                <Field label="Assets already past their life"><Select value={overdueMode} onChange={e => setOverdueMode(e.target.value as OverdueMode)}><option value="spread">Spread over the first 3 years</option><option value="now">Replace all this year</option></Select></Field>
            </div>

            {!hasData ? (
                <EmptyState icon="box" title="Nothing to forecast" message="No in-service depreciable assets with a useful life and a cost were found." />
            ) : (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        {[
                            { label: `Forecast, next ${years} years`, value: formatCurrency(forecast.total, true) },
                            { label: 'Next 12 months (this FY)', value: formatCurrency(forecast.years[0]?.total || 0, true) },
                            { label: 'Already past useful life', value: `${forecast.overdueCount} assets · ${formatCurrency(forecast.overdueAmount, true)}` },
                            { label: 'Due beyond the horizon', value: `${forecast.beyondHorizonCount} assets · ${formatCurrency(forecast.beyondHorizonAmount, true)}` },
                        ].map(k => <div key={k.label} className="rounded-lg border border-border bg-card p-4"><div className="text-xs text-text-light">{k.label}</div><div className="text-lg font-bold mt-1">{k.value}</div></div>)}
                    </div>

                    <div className="rounded-lg border border-border bg-card p-4 h-72">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={chart}>
                                <CartesianGrid strokeDasharray="3 3" />
                                <XAxis dataKey="fy" />
                                <YAxis tickFormatter={v => formatCurrency(Number(v), true)} width={70} />
                                <Tooltip formatter={v => formatCurrency(Number(v))} />
                                <Bar dataKey="Forecast" fill="#2563eb" radius={[4, 4, 0, 0]} />
                                <Bar dataKey="Budget" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                            </BarChart>
                        </ResponsiveContainer>
                    </div>

                    <TableCard>
                        <THead columns={['Fiscal year', 'Assets', 'Forecast', 'Budgeted (all lines)', 'Gap', '']} />
                        <tbody>
                            {forecast.years.map(y => {
                                const budget = budgetedFor(state.budgets, y.fy);
                                const gap = budget - y.total;
                                const isOpen = openFy === y.fy;
                                return (
                                    <React.Fragment key={y.fy}>
                                        <Tr onClick={() => setOpenFy(isOpen ? null : y.fy)}>
                                            <Td className="font-medium">{y.fy}</Td>
                                            <Td>{y.count}</Td>
                                            <Td>{formatCurrency(y.total)}</Td>
                                            <Td>{budget ? formatCurrency(budget) : '—'}</Td>
                                            <Td>{budget ? <span className={gap < 0 ? 'text-red-600' : 'text-emerald-600'}>{gap < 0 ? 'Short ' : 'Spare '}{formatCurrency(Math.abs(gap))}</span> : '—'}</Td>
                                            <Td><span className="text-xs text-primary">{isOpen ? 'Hide' : 'Details'}</span></Td>
                                        </Tr>
                                        {isOpen && (
                                            <tr><td colSpan={6} className="bg-slate-50 px-5 py-4">
                                                {!y.count ? <p className="text-sm text-text-light">No replacements fall in this year.</p> : (
                                                    <div className="grid md:grid-cols-2 gap-6 text-sm">
                                                        <div>
                                                            <div className="font-semibold mb-1">By category</div>
                                                            <ul className="space-y-1">{Object.entries(y.byCategory).sort((a, b) => b[1].amount - a[1].amount).map(([id, c]) => <li key={id} className="flex justify-between"><span>{catName(id)} ({c.count})</span><span>{formatCurrency(c.amount)}</span></li>)}</ul>
                                                        </div>
                                                        <div>
                                                            <div className="font-semibold mb-1">Largest items</div>
                                                            <ul className="space-y-1">{forecast.items.filter(i => i.yearIndex === y.yearIndex).sort((a, b) => b.cost - a.cost).slice(0, 8).map(i => <li key={i.assetId} className="flex justify-between gap-3"><span className="truncate">{asset(i.assetId)?.assetTag} · {asset(i.assetId)?.name}{i.overdue ? ' (overdue)' : ` · ends ${formatDate(i.dueDate)}`}</span><span>{formatCurrency(i.cost)}</span></li>)}</ul>
                                                        </div>
                                                    </div>
                                                )}
                                            </td></tr>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </TableCard>
                    <p className="text-xs text-text-light">Each asset is assumed to be replaced when its useful life ends, at today's variant standard cost (or original cost) plus the inflation above. The budget column adds up every budget line for the year, so overlapping department and category budgets will overstate it. Treat this as a planning aid; use Repair or Replace for evidence on individual assets.</p>
                </>
            )}
        </div>
    );
};

export default CapexForecast; import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useAssetStore } from '../store/AssetStore';
import { PageKey } from '../components/layout/nav';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Field, Input, Select, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import { downloadCsv, CsvColumn } from '../lib/csvExport';
import { formatCurrency, formatDate, today } from '../lib/format';
import { CapexItem, OverdueMode, budgetedFor, buildCapexForecast } from '../lib/capexForecast';

const CapexForecast: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
    const { state, currentCompany } = useAssetStore();
    const [years, setYears] = useState(5);
    const [inflation, setInflation] = useState('5');
    const [overdueMode, setOverdueMode] = useState<OverdueMode>('spread');
    const [openFy, setOpenFy] = useState<string | null>(null);

    const startMonth = currentCompany?.fiscalYearStartMonth || 4;
    const forecast = useMemo(() => buildCapexForecast(state.assets, {
        asOf: today(), startMonth, years, inflationPct: Number(inflation) || 0, overdueMode, variants: state.variants,
    }), [state.assets, state.variants, startMonth, years, inflation, overdueMode]);

    const catName = (id: string) => state.categories.find(c => c.id === id)?.name || 'Uncategorised';
    const asset = (id: string) => state.assets.find(a => a.id === id);
    const chart = forecast.years.map(y => ({ fy: y.fy, Forecast: y.total, Budget: budgetedFor(state.budgets, y.fy) }));

    const COLS: CsvColumn<CapexItem>[] = [
        { header: 'Fiscal year', value: i => i.fy },
        { header: 'Asset tag', value: i => asset(i.assetId)?.assetTag },
        { header: 'Asset', value: i => asset(i.assetId)?.name },
        { header: 'Category', value: i => catName(i.categoryId) },
        { header: 'Life ends', value: i => i.dueDate },
        { header: 'Overdue', value: i => (i.overdue ? 'Yes' : 'No') },
        { header: 'Replacement cost today', value: i => i.baseCost },
        { header: 'Forecast cost', value: i => i.cost },
    ];

    const hasData = forecast.items.length > 0 || forecast.beyondHorizonCount > 0;

    return (
        <div className="space-y-5">
            <ListToolbar title="Capex forecast" count={forecast.items.length}>
                <SecondaryButton onClick={() => downloadCsv(`capex_forecast_${today()}.csv`, forecast.items, COLS)} disabled={!forecast.items.length}>Download CSV</SecondaryButton>
                <SecondaryButton onClick={() => onNavigate('budgets')}>Budgets</SecondaryButton>
            </ListToolbar>

            <div className="grid sm:grid-cols-3 gap-3 rounded-lg border border-border bg-card p-4">
                <Field label="Horizon"><Select value={years} onChange={e => setYears(Number(e.target.value))}>{[3, 5, 7, 10].map(n => <option key={n} value={n}>{n} fiscal years</option>)}</Select></Field>
                <Field label="Price inflation per year (%)"><Input type="number" min={0} max={50} step={0.5} value={inflation} onChange={e => setInflation(e.target.value)} /></Field>
                <Field label="Assets already past their life"><Select value={overdueMode} onChange={e => setOverdueMode(e.target.value as OverdueMode)}><option value="spread">Spread over the first 3 years</option><option value="now">Replace all this year</option></Select></Field>
            </div>

            {!hasData ? (
                <EmptyState icon="box" title="Nothing to forecast" message="No in-service depreciable assets with a useful life and a cost were found." />
            ) : (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        {[
                            { label: `Forecast, next ${years} years`, value: formatCurrency(forecast.total, true) },
                            { label: 'Next 12 months (this FY)', value: formatCurrency(forecast.years[0]?.total || 0, true) },
                            { label: 'Already past useful life', value: `${forecast.overdueCount} assets · ${formatCurrency(forecast.overdueAmount, true)}` },
                            { label: 'Due beyond the horizon', value: `${forecast.beyondHorizonCount} assets · ${formatCurrency(forecast.beyondHorizonAmount, true)}` },
                        ].map(k => <div key={k.label} className="rounded-lg border border-border bg-card p-4"><div className="text-xs text-text-light">{k.label}</div><div className="text-lg font-bold mt-1">{k.value}</div></div>)}
                    </div>

                    <div className="rounded-lg border border-border bg-card p-4 h-72">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={chart}>
                                <CartesianGrid strokeDasharray="3 3" />
                                <XAxis dataKey="fy" />
                                <YAxis tickFormatter={v => formatCurrency(Number(v), true)} width={70} />
                                <Tooltip formatter={v => formatCurrency(Number(v))} />
                                <Bar dataKey="Forecast" fill="#2563eb" radius={[4, 4, 0, 0]} />
                                <Bar dataKey="Budget" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                            </BarChart>
                        </ResponsiveContainer>
                    </div>

                    <TableCard>
                        <THead columns={['Fiscal year', 'Assets', 'Forecast', 'Budgeted (all lines)', 'Gap', '']} />
                        <tbody>
                            {forecast.years.map(y => {
                                const budget = budgetedFor(state.budgets, y.fy);
                                const gap = budget - y.total;
                                const isOpen = openFy === y.fy;
                                return (
                                    <React.Fragment key={y.fy}>
                                        <Tr onClick={() => setOpenFy(isOpen ? null : y.fy)}>
                                            <Td className="font-medium">{y.fy}</Td>
                                            <Td>{y.count}</Td>
                                            <Td>{formatCurrency(y.total)}</Td>
                                            <Td>{budget ? formatCurrency(budget) : '—'}</Td>
                                            <Td>{budget ? <span className={gap < 0 ? 'text-red-600' : 'text-emerald-600'}>{gap < 0 ? 'Short ' : 'Spare '}{formatCurrency(Math.abs(gap))}</span> : '—'}</Td>
                                            <Td><span className="text-xs text-primary">{isOpen ? 'Hide' : 'Details'}</span></Td>
                                        </Tr>
                                        {isOpen && (
                                            <tr><td colSpan={6} className="bg-slate-50 px-5 py-4">
                                                {!y.count ? <p className="text-sm text-text-light">No replacements fall in this year.</p> : (
                                                    <div className="grid md:grid-cols-2 gap-6 text-sm">
                                                        <div>
                                                            <div className="font-semibold mb-1">By category</div>
                                                            <ul className="space-y-1">{Object.entries(y.byCategory).sort((a, b) => b[1].amount - a[1].amount).map(([id, c]) => <li key={id} className="flex justify-between"><span>{catName(id)} ({c.count})</span><span>{formatCurrency(c.amount)}</span></li>)}</ul>
                                                        </div>
                                                        <div>
                                                            <div className="font-semibold mb-1">Largest items</div>
                                                            <ul className="space-y-1">{forecast.items.filter(i => i.yearIndex === y.yearIndex).sort((a, b) => b.cost - a.cost).slice(0, 8).map(i => <li key={i.assetId} className="flex justify-between gap-3"><span className="truncate">{asset(i.assetId)?.assetTag} · {asset(i.assetId)?.name}{i.overdue ? ' (overdue)' : ` · ends ${formatDate(i.dueDate)}`}</span><span>{formatCurrency(i.cost)}</span></li>)}</ul>
                                                        </div>
                                                    </div>
                                                )}
                                            </td></tr>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </TableCard>
                    <p className="text-xs text-text-light">Each asset is assumed to be replaced when its useful life ends, at today's variant standard cost (or original cost) plus the inflation above. The budget column adds up every budget line for the year, so overlapping department and category budgets will overstate it. Treat this as a planning aid; use Repair or Replace for evidence on individual assets.</p>
                </>
            )}
        </div>
    );
};

export default CapexForecast;
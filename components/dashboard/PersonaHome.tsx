import React from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useAssetStore } from '../../store/AssetStore';
import { AssetStatus, DocStatus, GatePassType } from '../../types';
import { StatCard } from '../ui/StatCard';
import { EmptyState } from '../ui/EmptyState';
import { PageKey } from '../layout/nav';
import { Kpi, Persona, auditorKpis, employeeKpis, financeKpis, myAssets, nbvByCategory, storeKpis, unverifiedAssets } from '../../lib/dashboardViews';
import { myPendingApprovals } from '../../lib/notifications';
import { formatCurrency, formatDate, today } from '../../lib/format';
import { PrimaryButton, SecondaryButton } from '../ui/FormControls';
import { shortLabel, useIsPhone } from '../../lib/useMediaQuery';

const KpiGrid: React.FC<{ kpis: Kpi[]; onNavigate: (p: PageKey) => void }> = ({ kpis, onNavigate }) => (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {kpis.map(k => (
            <StatCard key={k.key} label={k.label} value={k.kind === 'money' ? formatCurrency(k.value, true) : k.value} icon={k.icon} tone={k.tone} hint={k.hint}
                onClick={k.page ? () => onNavigate(k.page as PageKey) : undefined} />
        ))}
    </div>
);

const Panel: React.FC<{ title: string; action?: React.ReactNode; children: React.ReactNode }> = ({ title, action, children }) => (
    <div className="bg-card p-4 sm:p-5 rounded-xl shadow-sm">
        <div className="flex items-center justify-between gap-3 mb-4"><h2 className="font-semibold text-text-main">{title}</h2>{action}</div>
        {children}
    </div>
);

/** The role-focused home views (everything except the all-round Overview). */
const PersonaHome: React.FC<{ persona: Exclude<Persona, 'overview'>; onNavigate: (p: PageKey) => void }> = ({ persona, onNavigate }) => {
    const { state, currentUser } = useAssetStore();
    const empId = currentUser.employeeId;
    const phone = useIsPhone();

    if (persona === 'finance') {
        const byCat = nbvByCategory(state);
        const mine = myPendingApprovals(state, currentUser).slice(0, 6);
        return (
            <div className="space-y-6">
                <KpiGrid kpis={financeKpis(state)} onNavigate={onNavigate} />
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2">
                        <Panel title="Net book value by category">
                            {byCat.length === 0 ? <EmptyState title="No issued assets yet" /> : (
                                <ResponsiveContainer width="100%" height={Math.max(180, byCat.length * 36)}>
                                    <BarChart data={byCat} layout="vertical" margin={{ left: phone ? 0 : 24 }}>
                                        <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E2E8F0" />
                                        <XAxis type="number" tickFormatter={v => formatCurrency(v, true)} tick={{ fontSize: 12 }} tickCount={phone ? 3 : 5} />
                                        <YAxis type="category" dataKey="name" width={phone ? 84 : 120} tick={{ fontSize: phone ? 11 : 12 }} tickFormatter={(v: string) => shortLabel(String(v), phone ? 12 : 20)} />
                                        <Tooltip formatter={v => formatCurrency(Number(v))} />
                                        <Bar dataKey="value" fill="#0D9488" radius={[0, 4, 4, 0]} />
                                    </BarChart>
                                </ResponsiveContainer>
                            )}
                        </Panel>
                    </div>
                    <Panel title="Waiting for you" action={<button className="text-primary text-sm font-semibold hover:underline" onClick={() => onNavigate('myApprovals')}>Open inbox →</button>}>
                        {mine.length === 0 ? <EmptyState icon="check" title="All clear" message="Nothing needs your approval." /> : (
                            <div className="space-y-2">{mine.map(i => (
                                <button key={i.id} onClick={() => onNavigate('myApprovals')} className="w-full text-left p-2 rounded-lg border border-border hover:bg-slate-50">
                                    <p className="text-sm font-medium">{i.docNo} · {formatCurrency(i.amount)}</p>
                                    <p className="text-xs text-text-light truncate">{i.title}</p>
                                </button>
                            ))}</div>
                        )}
                    </Panel>
                </div>
            </div>
        );
    }

    if (persona === 'store') {
        const toReceive = state.purchaseOrders.filter(p => p.status === DocStatus.Approved || p.status === DocStatus.PartiallyReceived).slice(0, 8);
        const overdue = state.gatePasses.filter(g => g.type === GatePassType.Returnable && g.status === DocStatus.Issued && g.expectedReturnDate && g.expectedReturnDate < today()).slice(0, 8);
        return (
            <div className="space-y-6">
                <KpiGrid kpis={storeKpis(state)} onNavigate={onNavigate} />
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <Panel title="Waiting to be received" action={<button className="text-primary text-sm font-semibold hover:underline" onClick={() => onNavigate('grns')}>Goods receipt →</button>}>
                        {toReceive.length === 0 ? <EmptyState icon="check" title="Nothing to receive" /> : (
                            <div className="space-y-2">{toReceive.map(p => (
                                <button key={p.id} onClick={() => onNavigate('grns')} className="w-full text-left p-2 rounded-lg border border-border hover:bg-slate-50 flex justify-between gap-3">
                                    <span className="text-sm font-medium">{p.poNo}</span>
                                    <span className="text-xs text-text-light">{p.status} · {formatCurrency(p.grandTotal)}</span>
                                </button>
                            ))}</div>
                        )}
                    </Panel>
                    <Panel title="Overdue returns" action={<button className="text-primary text-sm font-semibold hover:underline" onClick={() => onNavigate('gatePasses')}>Gate passes →</button>}>
                        {overdue.length === 0 ? <EmptyState icon="check" title="Nothing overdue" /> : (
                            <div className="space-y-2">{overdue.map(g => (
                                <button key={g.id} onClick={() => onNavigate('gatePasses')} className="w-full text-left p-2 rounded-lg border border-border hover:bg-slate-50">
                                    <p className="text-sm font-medium">{g.gatePassNo} · {g.issuedToName}</p>
                                    <p className="text-xs text-red-600">Was due {formatDate(g.expectedReturnDate || '')}</p>
                                </button>
                            ))}</div>
                        )}
                    </Panel>
                </div>
            </div>
        );
    }

    if (persona === 'auditor') {
        const stale = unverifiedAssets(state);
        const flagged = state.activity.filter(e => e.severity !== 'info').slice(0, 6);
        return (
            <div className="space-y-6">
                <KpiGrid kpis={auditorKpis(state)} onNavigate={onNavigate} />
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <Panel title={`Not verified in 12 months (${stale.length})`} action={<button className="text-primary text-sm font-semibold hover:underline" onClick={() => onNavigate('audits')}>Plan an audit →</button>}>
                        {stale.length === 0 ? <EmptyState icon="check" title="Everything verified recently" /> : (
                            <div className="space-y-2 max-h-80 overflow-y-auto">{stale.slice(0, 12).map(a => (
                                <div key={a.id} className="p-2 rounded-lg border border-border flex justify-between gap-3">
                                    <span className="text-sm"><span className="font-mono text-xs">{a.assetTag}</span> · {a.name}</span>
                                    <span className="text-xs text-text-light whitespace-nowrap">{a.lastVerifiedOn ? formatDate(a.lastVerifiedOn) : 'Never'}</span>
                                </div>
                            ))}</div>
                        )}
                    </Panel>
                    <Panel title="Recent warnings" action={<button className="text-primary text-sm font-semibold hover:underline" onClick={() => onNavigate('activity')}>Activity log →</button>}>
                        {flagged.length === 0 ? <EmptyState icon="check" title="No warnings recorded" /> : (
                            <div className="space-y-3">{flagged.map(e => (
                                <div key={e.id} className="text-sm">
                                    <p className={e.severity === 'critical' ? 'text-red-600 font-medium' : 'text-text-main'}>{e.summary}</p>
                                    <p className="text-xs text-text-light">{e.actor} · {formatDate(e.timestamp.split(' ')[0])}</p>
                                </div>
                            ))}</div>
                        )}
                    </Panel>
                </div>
            </div>
        );
    }

    // employee
    const mine = myAssets(state, empId);
    return (
        <div className="space-y-6">
            <KpiGrid kpis={employeeKpis(state, empId)} onNavigate={onNavigate} />
            <div className="grid grid-cols-1 min-[420px]:flex min-[420px]:flex-wrap gap-3">
                <PrimaryButton onClick={() => onNavigate('serviceTickets')}>Report a problem</PrimaryButton>
                <SecondaryButton onClick={() => onNavigate('assetCatalog')}>Request an asset</SecondaryButton>
                <SecondaryButton onClick={() => onNavigate('lookup')}>Scan a tag</SecondaryButton>
            </div>
            <Panel title={`Assets with me (${mine.length})`}>
                {!empId ? <EmptyState title="Your login isn't linked to an employee record" message="Ask your administrator to link it so your assets appear here." />
                    : mine.length === 0 ? <EmptyState title="No assets are assigned to you" /> : (
                        <div className="divide-y divide-border">{mine.map(a => (
                            <button key={a.id} onClick={() => onNavigate('assets')} className="w-full text-left py-2 flex justify-between gap-3 hover:bg-slate-50 px-1">
                                <span className="text-sm"><span className="font-mono text-xs">{a.assetTag}</span> · {a.name}</span>
                                <span className="text-xs text-text-light whitespace-nowrap">{a.status === AssetStatus.UnderRepair ? 'Under repair' : a.condition}{a.warrantyExpiry ? ` · warranty ${formatDate(a.warrantyExpiry)}` : ''}</span>
                            </button>
                        ))}</div>
                    )}
            </Panel>
        </div>
    );
};

export default PersonaHome;
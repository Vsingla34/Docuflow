import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { PageKey } from '../components/layout/nav';
import { ListToolbar, TableCard, THead, Tr, Td } from '../components/ui/Table';
import { Pill } from '../components/ui/Badge';
import { PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { supabase } from '../lib/supabase';
import { PublicReportRow, buildTicketDraft, rowFromDb } from '../lib/publicReport';
import { formatDate, today } from '../lib/format';

const TONE = { New: 'amber', Converted: 'green', Dismissed: 'slate' } as const;

const ReportedProblems: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
    const { state, currentUser, currentCompany, me, createServiceTicket } = useAssetStore();
    const showToast = useToast();
    const [rows, setRows] = useState<PublicReportRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [showAll, setShowAll] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!currentCompany) return;
        setLoading(true);
        const { data, error } = await supabase.from('public_problem_reports').select('*').eq('company_id', currentCompany.id).order('created_at', { ascending: false }).limit(500);
        if (error) {
            setLoadError(/does not exist|relation/i.test(error.message) ? 'Public reporting is not installed yet. Run the latest database migration (51_public_problem_reports.sql).' : error.message);
            setRows([]);
        } else { setLoadError(null); setRows((data || []).map(rowFromDb)); }
        setLoading(false);
    }, [currentCompany]);
    useEffect(() => { void load(); }, [load]);

    const assetOf = (id: string) => state.assets.find(a => a.id === id);
    const shown = useMemo(() => (showAll ? rows : rows.filter(r => r.status === 'New')), [rows, showAll]);
    const newCount = rows.filter(r => r.status === 'New').length;

    const markHandled = async (r: PublicReportRow, status: 'Converted' | 'Dismissed', ticketId?: string) => {
        const { error } = await supabase.from('public_problem_reports')
            .update({ status, ticket_id: ticketId ?? null, handled_by: currentUser.id, handled_on: new Date().toISOString() })
            .eq('id', r.id).eq('status', 'New');
        if (error) throw new Error(error.message);
        setRows(prev => prev.map(x => (x.id === r.id ? { ...x, status, ticketId } : x)));
    };

    const convert = async (r: PublicReportRow) => {
        if (!assetOf(r.assetId)) { showToast('That asset is not in the register any more.', 'error'); return; }
        setBusyId(r.id);
        try {
            const ticketId = await createServiceTicket(buildTicketDraft(r, me?.id || currentUser.id, today()));
            try { await markHandled(r, 'Converted', ticketId); }
            catch (e) { showToast('Ticket created, but the report could not be marked as handled. Dismiss it manually to avoid duplicates.', 'error'); return; }
            showToast('Service ticket raised.');
        } catch (e) {
            showToast(e instanceof Error ? e.message : 'Could not raise the ticket.', 'error');
        } finally { setBusyId(null); }
    };

    const dismiss = async (r: PublicReportRow) => {
        setBusyId(r.id);
        try { await markHandled(r, 'Dismissed'); } catch (e) { showToast(e instanceof Error ? e.message : 'Could not dismiss.', 'error'); } finally { setBusyId(null); }
    };

    return (
        <div>
            <ListToolbar title="Reported problems" count={newCount}>
                <label className="flex items-center gap-2 text-sm text-text-light"><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} /> Show handled</label>
                <SecondaryButton onClick={() => void load()}>Refresh</SecondaryButton>
                <SecondaryButton onClick={() => onNavigate('serviceTickets')}>Service tickets</SecondaryButton>
            </ListToolbar>

            {loadError ? (
                <EmptyState icon="alert" title="Can't load reports" message={loadError} />
            ) : loading ? (
                <div className="text-sm text-text-light py-10 text-center">Loading…</div>
            ) : !shown.length ? (
                <EmptyState icon="check" title="No reports waiting" message="Problems reported by scanning an asset's QR sticker appear here. Print a sticker from an asset's page in the register." />
            ) : (
                <TableCard>
                    <THead columns={['Asset', 'Problem', 'Reporter', 'Reported', 'Status', '']} />
                    <tbody>
                        {shown.map(r => {
                            const a = assetOf(r.assetId);
                            return (
                                <Tr key={r.id}>
                                    <Td><div className="font-medium">{a?.assetTag || '—'}</div><div className="text-xs text-text-light">{a?.name || 'Unknown asset'}</div></Td>
                                    <Td><div className="max-w-sm whitespace-pre-wrap">{r.description}</div><div className="text-xs text-text-light mt-1">{r.severity}</div></Td>
                                    <Td>{r.reporterName || 'Anonymous'}{r.reporterContact && <div className="text-xs text-text-light">{r.reporterContact}</div>}</Td>
                                    <Td>{formatDate(r.createdAt.slice(0, 10))}</Td>
                                    <Td><Pill label={r.status} tone={TONE[r.status]} /></Td>
                                    <Td>
                                        {r.status === 'New' && (
                                            <div className="flex gap-2 justify-end">
                                                <PrimaryButton onClick={() => void convert(r)} disabled={busyId === r.id || !a}>Raise ticket</PrimaryButton>
                                                <SecondaryButton onClick={() => void dismiss(r)} disabled={busyId === r.id}>Dismiss</SecondaryButton>
                                            </div>
                                        )}
                                    </Td>
                                </Tr>
                            );
                        })}
                    </tbody>
                </TableCard>
            )}
        </div>
    );
};

export default ReportedProblems;
// Phase 4.1: virtualized table body for the server-paged Asset Register. Only the rows in (or
// near) the viewport are in the DOM, so a 200-row page stays as cheap as a 20-row one.
import React, { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { RegisterRow } from '../../lib/assetRegisterQuery';
import { AssetStatusBadge, ConditionBadge } from '../ui/Badge';
import { formatCurrency } from '../../lib/format';

const ROW_HEIGHT = 48;
const COLUMNS = ['Tag', 'Asset', 'Category', 'Custodian', 'Location', 'Status', 'Condition', 'Book Value'];

interface Props {
    rows: RegisterRow[];
    onSelect: (id: string) => void;
    /** Net book value for a row, or undefined when it can't be computed yet. */
    bookValueFor: (id: string) => number | undefined;
    loading?: boolean;
}

const ServerRegisterTable: React.FC<Props> = ({ rows, onSelect, bookValueFor, loading }) => {
    const scrollRef = useRef<HTMLDivElement>(null);
    const virtualizer = useVirtualizer({
        count: rows.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => ROW_HEIGHT,
        overscan: 8,
    });
    const items = virtualizer.getVirtualItems();
    const padTop = items.length ? items[0].start : 0;
    const padBottom = items.length ? virtualizer.getTotalSize() - items[items.length - 1].end : 0;

    return (
        <div className={`bg-card rounded-xl shadow-sm overflow-hidden ${loading ? 'opacity-70' : ''}`}>
            <div ref={scrollRef} className="overflow-auto" style={{ maxHeight: 640 }}>
                <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-border text-xs text-text-light uppercase tracking-wide sticky top-0 z-10">
                        <tr>{COLUMNS.map(c => <th key={c} className="py-3 px-4 font-semibold whitespace-nowrap">{c}</th>)}</tr>
                    </thead>
                    <tbody>
                        {padTop > 0 && <tr style={{ height: padTop }}><td colSpan={COLUMNS.length} /></tr>}
                        {items.map(v => {
                            const r = rows[v.index];
                            const nbv = bookValueFor(r.id);
                            return (
                                <tr
                                    key={r.id}
                                    data-index={v.index}
                                    style={{ height: ROW_HEIGHT }}
                                    onClick={() => onSelect(r.id)}
                                    className="border-b border-border hover:bg-slate-50 transition-colors cursor-pointer"
                                >
                                    <td className="px-4 align-middle font-mono text-xs">{r.assetTag}</td>
                                    <td className="px-4 align-middle">
                                        <div className="font-medium text-text-main truncate max-w-[16rem]">{r.name}</div>
                                        <div className="text-xs text-text-light">{r.serialNumber}</div>
                                    </td>
                                    <td className="px-4 align-middle">{r.categoryName}</td>
                                    <td className="px-4 align-middle">{r.custodianName || '—'}</td>
                                    <td className="px-4 align-middle">{r.locationName}</td>
                                    <td className="px-4 align-middle"><AssetStatusBadge status={r.status as any} /></td>
                                    <td className="px-4 align-middle"><ConditionBadge condition={r.condition as any} /></td>
                                    <td className="px-4 align-middle font-medium">{nbv === undefined ? '—' : formatCurrency(nbv)}</td>
                                </tr>
                            );
                        })}
                        {padBottom > 0 && <tr style={{ height: padBottom }}><td colSpan={COLUMNS.length} /></tr>}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default ServerRegisterTable;
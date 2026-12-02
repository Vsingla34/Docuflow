import React from 'react';
import { Asset } from '../../types';
import { AssetStatusBadge, Pill } from '../ui/Badge';

export interface AssetCardCtx {
    categoryName: (a: Asset) => string;
    locationName: (a: Asset) => string;
    custodianName: (a: Asset) => string;
    leased: (a: Asset) => boolean;
    archived: (a: Asset) => boolean;
}

/** Phone layout for the register: one tappable card per asset instead of a wide table. */
export const RegisterAssetCards: React.FC<{
    assets: Asset[];
    ctx: AssetCardCtx;
    onSelect: (a: Asset) => void;
    selectable?: boolean;
    checked?: Set<string>;
    onToggle?: (id: string) => void;
}> = ({ assets, ctx, onSelect, selectable, checked, onToggle }) => (
    <ul className="space-y-2">
        {assets.map(a => (
            <li key={a.id} className="bg-card rounded-xl shadow-sm border border-border flex items-stretch overflow-hidden">
                {selectable && (
                    <label className="flex items-center px-3 border-r border-border cursor-pointer">
                        <input type="checkbox" aria-label={`Select ${a.assetTag}`} checked={!!checked?.has(a.id)} onChange={() => onToggle?.(a.id)} className="w-5 h-5 rounded border-border text-primary" />
                    </label>
                )}
                <button type="button" onClick={() => onSelect(a)} className="flex-1 min-w-0 text-left p-3 active:bg-slate-50">
                    <div className="flex items-start justify-between gap-2">
                        <span className="font-mono text-xs text-text-light">{a.assetTag}</span>
                        <div className="flex flex-wrap justify-end gap-1">
                            <AssetStatusBadge status={a.status} />
                            {ctx.leased(a) && <Pill label="Leased" tone="indigo" />}
                            {ctx.archived(a) && <Pill label="Archived" tone="gray" />}
                        </div>
                    </div>
                    <p className="font-semibold text-text-main mt-1 break-words">{a.name}</p>
                    <p className="text-xs text-text-light mt-0.5 truncate">{[ctx.categoryName(a), ctx.locationName(a)].filter(x => x && x !== '—').join(' · ') || '—'}</p>
                    <p className="text-xs text-text-light mt-0.5 truncate">{ctx.custodianName(a) !== '—' ? `With ${ctx.custodianName(a)}` : 'Unassigned'}{a.serialNumber ? ` · S/N ${a.serialNumber}` : ''}</p>
                </button>
            </li>
        ))}
    </ul>
);

export default RegisterAssetCards;
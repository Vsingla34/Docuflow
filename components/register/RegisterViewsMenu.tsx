import React, { useEffect, useRef, useState } from 'react';
import { SavedView } from '../../lib/registerViews';
import { SecondaryButton, PrimaryButton, Input } from '../ui/FormControls';
import Icon from '../icons/Icon';

/** "Views" dropdown: pick a saved view, save the current filters+columns under a name, or delete one. */
const RegisterViewsMenu: React.FC<{
    views: SavedView[];
    activeId: string | null;
    onApply: (view: SavedView) => void;
    onSave: (name: string) => string | null;
    onDelete: (view: SavedView) => void;
}> = ({ views, activeId, onApply, onSave, onDelete }) => {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);

    const active = views.find(v => v.id === activeId);
    return (
        <div className="relative" ref={ref}>
            <SecondaryButton icon={<Icon name="layers" className="w-4 h-4" />} onClick={() => setOpen(o => !o)}>
                {active ? active.name : 'Views'}
            </SecondaryButton>
            {open && (
                <div className="absolute right-0 mt-2 w-72 bg-card border border-border rounded-lg shadow-xl z-30">
                    <div className="p-3 border-b border-border">
                        <p className="text-xs font-semibold uppercase tracking-wide text-text-light mb-2">Save current filters and columns</p>
                        <div className="flex gap-2">
                            <Input value={name} onChange={e => { setName(e.target.value); setError(null); }} placeholder="e.g. Leased laptops" onKeyDown={e => { if (e.key === 'Enter') { const err = onSave(name); setError(err); if (!err) setName(''); } }} />
                            <PrimaryButton onClick={() => { const err = onSave(name); setError(err); if (!err) setName(''); }}>Save</PrimaryButton>
                        </div>
                        {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
                    </div>
                    <div className="max-h-64 overflow-y-auto py-1">
                        {views.length === 0 ? (
                            <p className="px-3 py-3 text-sm text-text-light">No saved views yet. Set up the filters and columns you like, then save them here.</p>
                        ) : views.map(v => (
                            <div key={v.id} className={`flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-slate-50 ${v.id === activeId ? 'bg-primary/10' : ''}`}>
                                <button className="flex-1 text-left text-sm truncate" onClick={() => { onApply(v); setOpen(false); }}>{v.name}</button>
                                <button aria-label={`Delete view ${v.name}`} className="text-text-light hover:text-red-600" onClick={() => onDelete(v)}>
                                    <Icon name="trash" className="w-4 h-4" />
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default RegisterViewsMenu;
import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_COLUMNS, REGISTER_COLUMNS, normaliseColumns } from '../../lib/registerViews';
import { SecondaryButton } from '../ui/FormControls';
import Icon from '../icons/Icon';

/** "Columns" popover: tick what the register table should show. Tag and Asset are always on. */
const ColumnChooser: React.FC<{ columns: string[]; onChange: (columns: string[]) => void }> = ({ columns, onChange }) => {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);

    const toggle = (key: string) => onChange(normaliseColumns(columns.includes(key) ? columns.filter(k => k !== key) : [...columns, key]));
    return (
        <div className="relative" ref={ref}>
            <SecondaryButton icon={<Icon name="layers" className="w-4 h-4" />} onClick={() => setOpen(o => !o)}>Columns</SecondaryButton>
            {open && (
                <div className="absolute right-0 mt-2 w-60 bg-card border border-border rounded-lg shadow-xl z-30 p-2">
                    {REGISTER_COLUMNS.map(c => (
                        <label key={c.key} className={`flex items-center gap-2 px-2 py-1 rounded text-sm ${c.required ? 'text-text-light' : 'cursor-pointer hover:bg-slate-50'}`}>
                            <input type="checkbox" checked={columns.includes(c.key)} disabled={c.required} onChange={() => toggle(c.key)} className="w-4 h-4 rounded border-border text-primary" />
                            {c.label}
                        </label>
                    ))}
                    <button className="mt-1 w-full text-left px-2 py-1 text-xs text-primary hover:underline" onClick={() => onChange([...DEFAULT_COLUMNS])}>Reset to default columns</button>
                </div>
            )}
        </div>
    );
};

export default ColumnChooser;
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAssetStore } from '../../store/AssetStore';
import { NAV_SECTIONS, PAGE_PATHS, PAGE_PERMISSION_MODULE } from './nav';
import { canViewModule, getCustomRole } from '../../lib/permissions';
import { globalSearch } from '../../lib/globalSearch';
import { PAGE_KEYWORDS, PaletteItem, searchPalette } from '../../lib/commandPalette';
import Icon from '../icons/Icon';

/**
 * Ctrl/Cmd+K opens a keyboard-first launcher: type to jump to any page you may open, or to an
 * asset, person, PO, ticket and so on (reuses the same client-side search as the header box).
 * Up/Down to move, Enter to open, Esc to close.
 */
const CommandPalette: React.FC = () => {
    const { state, currentUser } = useAssetStore();
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);

    // Pages this person can actually open: same two checks the sidebar and the route guard use.
    const pages = useMemo<PaletteItem[]>(() => {
        const customRole = getCustomRole(currentUser, state.customRoles);
        return NAV_SECTIONS.flatMap(section => section.items
            .filter(item => item.roles.includes(currentUser.role))
            .filter(item => {
                const module = PAGE_PERMISSION_MODULE[item.key];
                return !module || !customRole || canViewModule(customRole, module);
            })
            .map(item => ({
                id: `page-${item.key}`, group: 'Pages' as const, label: item.label, hint: section.title,
                keywords: PAGE_KEYWORDS[item.key], path: PAGE_PATHS[item.key],
            })));
    }, [currentUser, state.customRoles]);

    const results = useMemo<PaletteItem[]>(() => {
        const matchedPages = searchPalette(pages, query, 8);
        if (query.trim().length < 2) return matchedPages;
        const records: PaletteItem[] = globalSearch(state, query).slice(0, 8).map(r => ({
            id: `rec-${r.type}-${r.id}`, group: 'Records', label: r.label, hint: `${r.type} · ${r.sublabel}`,
            path: r.assetId ? `${PAGE_PATHS[r.page]}?asset=${r.assetId}` : PAGE_PATHS[r.page],
        }));
        return [...matchedPages, ...records];
    }, [pages, query, state]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setOpen(o => !o);
            } else if (e.key === 'Escape') {
                setOpen(false);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        if (open) { setQuery(''); setActive(0); setTimeout(() => inputRef.current?.focus(), 0); }
    }, [open]);
    useEffect(() => { setActive(0); }, [query]);

    const choose = (item: PaletteItem | undefined) => {
        if (!item) return;
        navigate(item.path);
        setOpen(false);
    };

    const onInputKey = (e: React.KeyboardEvent) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); choose(results[active]); }
    };

    if (!open) return null;
    let lastGroup = '';
    return (
        <div className="fixed inset-0 z-[110] flex items-start justify-center pt-[15vh] px-4 bg-black/40" onMouseDown={() => setOpen(false)}>
            <div role="dialog" aria-label="Command palette" className="w-full max-w-xl bg-card rounded-xl shadow-2xl border border-border overflow-hidden" onMouseDown={e => e.stopPropagation()}>
                <div className="flex items-center gap-2 px-4 border-b border-border">
                    <Icon name="search" className="w-4 h-4 text-gray-400" />
                    <input ref={inputRef} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onInputKey}
                        placeholder="Go to a page or find an asset, person, PO…" className="flex-1 py-3.5 text-sm outline-none bg-transparent" />
                    <kbd className="text-[10px] text-text-light border border-border rounded px-1.5 py-0.5">Esc</kbd>
                </div>
                <div className="max-h-[50vh] overflow-y-auto py-1">
                    {results.length === 0 ? (
                        <p className="px-4 py-6 text-sm text-text-light text-center">Nothing matches "{query}".</p>
                    ) : results.map((r, i) => {
                        const header = r.group !== lastGroup ? r.group : null;
                        lastGroup = r.group;
                        return (
                            <React.Fragment key={r.id}>
                                {header && <div className="px-4 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-text-light">{header}</div>}
                                <button onMouseEnter={() => setActive(i)} onClick={() => choose(r)}
                                    className={`w-full text-left px-4 py-2 flex items-center justify-between gap-3 ${i === active ? 'bg-primary/10' : ''}`}>
                                    <span className="text-sm font-medium text-text-main truncate">{r.label}</span>
                                    {r.hint && <span className="text-xs text-text-light truncate">{r.hint}</span>}
                                </button>
                            </React.Fragment>
                        );
                    })}
                </div>
                <div className="px-4 py-2 border-t border-border text-[11px] text-text-light flex gap-4">
                    <span><kbd className="border border-border rounded px-1">↑</kbd> <kbd className="border border-border rounded px-1">↓</kbd> move</span>
                    <span><kbd className="border border-border rounded px-1">Enter</kbd> open</span>
                    <span><kbd className="border border-border rounded px-1">Ctrl</kbd>+<kbd className="border border-border rounded px-1">K</kbd> toggle</span>
                </div>
            </div>
        </div>
    );
};

export default CommandPalette;
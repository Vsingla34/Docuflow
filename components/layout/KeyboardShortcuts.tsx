import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAssetStore } from '../../store/AssetStore';
import { NAV_SECTIONS, PAGE_PATHS, PAGE_PERMISSION_MODULE, PageKey } from './nav';
import { canViewModule, getCustomRole } from '../../lib/permissions';
import { handleShortcut, INITIAL_SHORTCUT_STATE, isTypingTarget, SHORTCUT_DOCS, ShortcutState } from '../../lib/shortcuts';
import { getThemePref, nextThemePref, setThemePref, THEME_LABELS } from '../../lib/theme';
import { Modal } from '../ui/Overlay';
import { useToast } from '../ui/Toast';

/** Global key handler plus the "?" help window. Mounted once, in the app layout. */
const KeyboardShortcuts: React.FC = () => {
    const { state, currentUser } = useAssetStore();
    const navigate = useNavigate();
    const showToast = useToast();
    const [helpOpen, setHelpOpen] = useState(false);
    const seq = useRef<ShortcutState>(INITIAL_SHORTCUT_STATE);

    // Pages this person may open: the same two checks the sidebar and the route guard use.
    const allowed = useMemo(() => {
        const customRole = getCustomRole(currentUser, state.customRoles);
        const set = new Set<PageKey>();
        NAV_SECTIONS.forEach(sec => sec.items.forEach(item => {
            if (!item.roles.includes(currentUser.role)) return;
            const module = PAGE_PERMISSION_MODULE[item.key];
            if (module && customRole && !canViewModule(customRole, module)) return;
            set.add(item.key);
        }));
        return set;
    }, [currentUser, state.customRoles]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const result = handleShortcut(seq.current, {
                key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, shift: e.shiftKey,
                typing: isTypingTarget(e.target as HTMLElement | null), at: Date.now(),
            }, page => allowed.has(page));
            seq.current = result.state;
            const action = result.action;
            if (!action) return;
            e.preventDefault();
            if (action.type === 'go') navigate(PAGE_PATHS[action.page]);
            else if (action.type === 'help') setHelpOpen(o => !o);
            else if (action.type === 'search') document.querySelector<HTMLInputElement>('input[data-global-search]')?.focus();
            else if (action.type === 'theme') {
                const next = nextThemePref(getThemePref());
                setThemePref(next);
                showToast(`Theme: ${THEME_LABELS[next]}`, 'info');
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [allowed, navigate, showToast]);

    return (
        <Modal isOpen={helpOpen} onClose={() => setHelpOpen(false)} title="Keyboard shortcuts" wide>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {SHORTCUT_DOCS.map(group => (
                    <div key={group.group}>
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-text-light mb-2">{group.group}</h3>
                        <ul className="space-y-1.5">
                            {group.items.map(item => (
                                <li key={item.keys} className="flex items-center justify-between gap-3 text-sm">
                                    <span>{item.does}</span>
                                    <kbd className="shrink-0 text-xs border border-border rounded px-1.5 py-0.5 bg-slate-50 text-text-light">{item.keys}</kbd>
                                </li>
                            ))}
                        </ul>
                    </div>
                ))}
            </div>
            <p className="mt-4 text-xs text-text-light">Letter shortcuts are switched off while you are typing in a field.</p>
        </Modal>
    );
};

export default KeyboardShortcuts;
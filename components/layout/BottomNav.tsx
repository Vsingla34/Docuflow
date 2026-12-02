import React, { useEffect, useMemo, useState } from 'react';
import { User } from '../../types';
import { NAV_SECTIONS, PAGE_PERMISSION_MODULE, PageKey } from './nav';
import Icon from '../icons/Icon';
import { useAssetStore } from '../../store/AssetStore';
import { canViewModule, getCustomRole } from '../../lib/permissions';
import { moreIsActive, pickTabs, visibleSections } from '../../lib/mobileNav';

/** Bottom tab bar for phones and narrow windows (hidden from the `md` breakpoint up, where the sidebar shows). */
const BottomNav: React.FC<{ currentPage: PageKey; setCurrentPage: (page: PageKey) => void; currentUser: User }> = ({ currentPage, setCurrentPage, currentUser }) => {
    const { state } = useAssetStore();
    const [moreOpen, setMoreOpen] = useState(false);
    const customRole = getCustomRole(currentUser, state.customRoles);

    const sections = useMemo(() => visibleSections(NAV_SECTIONS, currentUser.role, key => {
        const module = PAGE_PERMISSION_MODULE[key];
        return !module || canViewModule(customRole, module);
    }), [currentUser.role, customRole]);
    const tabs = useMemo(() => pickTabs(sections), [sections]);

    useEffect(() => { setMoreOpen(false); }, [currentPage]);
    useEffect(() => {
        if (!moreOpen) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [moreOpen]);

    const go = (key: PageKey) => { setMoreOpen(false); setCurrentPage(key); };
    const tabClass = (active: boolean) => `flex-1 flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] min-w-0 ${active ? 'text-primary font-semibold' : 'text-text-light'}`;

    return (
        <div className="md:hidden">
            {moreOpen && (
                <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="All pages">
                    <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/40" onClick={() => setMoreOpen(false)} />
                    <div className="absolute inset-x-0 bottom-0 max-h-[75vh] overflow-y-auto rounded-t-2xl bg-card border-t border-border p-4 pb-24">
                        {sections.map(s => (
                            <div key={s.title} className="mb-4">
                                <div className="text-[11px] font-bold uppercase tracking-wider text-text-light mb-2">{s.title}</div>
                                <div className="grid grid-cols-3 gap-2">
                                    {s.items.map(i => (
                                        <button key={i.key} type="button" onClick={() => go(i.key)}
                                            className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-xs text-center ${currentPage === i.key ? 'border-primary text-primary bg-primary/5' : 'border-border text-text-main'}`}>
                                            <Icon name={i.icon as any} className="w-5 h-5" />
                                            <span className="leading-tight">{i.label}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
            <nav aria-label="Main" className="fixed bottom-0 inset-x-0 z-50 flex bg-card border-t border-border shadow-[0_-2px_8px_rgba(0,0,0,0.08)] pb-[env(safe-area-inset-bottom)]">
                {tabs.map(t => (
                    <button key={t.key} type="button" onClick={() => go(t.key)} className={tabClass(currentPage === t.key && !moreOpen)} aria-current={currentPage === t.key ? 'page' : undefined}>
                        <Icon name={t.icon as any} className="w-5 h-5" />
                        <span className="truncate max-w-full px-1">{t.label.replace('Asset Register', 'Assets').replace('Tag / QR Lookup', 'Scan')}</span>
                    </button>
                ))}
                <button type="button" onClick={() => setMoreOpen(o => !o)} className={tabClass(moreOpen || moreIsActive(tabs, currentPage))} aria-expanded={moreOpen}>
                    <Icon name="menu" className="w-5 h-5" />
                    <span>More</span>
                </button>
            </nav>
        </div>
    );
};

export default BottomNav;
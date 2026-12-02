/**
 * Mobile bottom navigation. Below the `md` breakpoint the sidebar is hidden, so phones and narrow
 * windows need their own way around. The bar shows up to four of the most useful pages this
 * person may open, plus a "More" sheet listing everything else, grouped like the sidebar.
 */
import { NavSection, PageKey } from '../components/layout/nav';

/** Preferred order for the quick tabs. The first four the person can actually open are used. */
export const PREFERRED_TABS: PageKey[] = ['dashboard', 'assets', 'myApprovals', 'lookup', 'custodyAcks', 'assetCatalog', 'serviceTickets'];
export const MAX_TABS = 4;

export interface VisibleSection { title: string; items: { key: PageKey; label: string; icon: string }[] }

/** Applies the same role and permission rules as the sidebar. */
export function visibleSections(
    sections: NavSection[], role: string, canOpen: (key: PageKey) => boolean,
): VisibleSection[] {
    return sections
        .map(s => ({
            title: s.title,
            items: s.items.filter(i => (i.roles as string[]).includes(role) && canOpen(i.key)).map(i => ({ key: i.key, label: i.label, icon: i.icon })),
        }))
        .filter(s => s.items.length > 0);
}

export function pickTabs(sections: VisibleSection[]): VisibleSection['items'] {
    const all = new Map(sections.flatMap(s => s.items).map(i => [i.key, i] as const));
    const tabs: VisibleSection['items'] = [];
    for (const k of PREFERRED_TABS) {
        const item = all.get(k);
        if (item) tabs.push(item);
        if (tabs.length === MAX_TABS) break;
    }
    return tabs;
}

/** True when the current page is not one of the quick tabs, so "More" should look selected. */
export function moreIsActive(tabs: VisibleSection['items'], current: PageKey): boolean {
    return !tabs.some(t => t.key === current);
}
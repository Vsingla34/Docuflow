/** Small helpers for the Asset Register's filter panel on phones. */

export interface RegisterFilterState {
    status: string;
    category: string;
    location: string;
    ownership: string;
    showArchived: boolean;
}

/** How many filters differ from "show everything" (the search box is separate and always visible). */
export function activeFilterCount(f: RegisterFilterState): number {
    let n = 0;
    if (f.status !== 'all') n++;
    if (f.category !== 'all') n++;
    if (f.location !== 'all') n++;
    if (f.ownership !== 'all') n++;
    if (f.showArchived) n++;
    return n;
}
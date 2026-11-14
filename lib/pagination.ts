// AUDIT fix D2 (Code Review and Change Report, Phase 3): "Everything loads into memory
// (Medium). No pagination or virtualised lists." Fix: "server-side pagination, search and
// filters."
//
// Scope cut (disclosed): this is CLIENT-SIDE pagination only. Every list page already loads its
// whole collection into memory at login (store/AssetStore.tsx's one big per-company load
// effect), and search/filter inputs on each page have always run against that full in-memory
// array -- that part is unchanged here, and stays fast precisely because the data is already
// resident. True server-side pagination -- a fresh, filtered Supabase query per page or per
// filter change, so the browser never holds more than one page's worth of a huge collection --
// is NOT implemented. That needs each collection's load path to stop being "fetch everything
// for the company on login" in the first place, which is the same AssetStore data-layer
// rearchitecture finding D4 ("god-file store") already names as its own, separate fix; doing it
// piecemeal per list here would leave some pages reading full state and others reading a
// partial server page, which is a worse inconsistency than today's "loads everything" baseline.
//
// What this DOES fix is the actual symptom the finding names: a list with hundreds or
// thousands of rows (Asset Register chief among them -- assets are rarely deleted, only
// archived or disposed) rendering every one of them into the DOM at once, which is what made
// scrolling and interacting with a large list slow. usePagination slices an already-filtered
// array down to one page's worth before it's mapped into rows, with working page-size and
// prev/next controls (see the Pager component in components/ui/Table.tsx). Applied to every
// list page whose row count genuinely grows over a company's lifetime (asset register, activity
// log, the transactional documents, employees); left off pages whose list is bounded by nature
// (categories, locations, departments, vendors, DOA rules, numbering settings) where there is
// nothing to page through in practice.

import { useEffect, useMemo, useRef, useState } from 'react';

export interface Paginated<T> {
    page: number;
    pageCount: number;
    pageSize: number;
    setPage: (page: number) => void;
    setPageSize: (size: number) => void;
    pageItems: T[];
    totalCount: number;
    /** e.g. "1-25 of 143", or "0 of 0" for an empty result. */
    rangeLabel: string;
}

export interface UsePaginationOptions {
    pageSize?: number;
    /** Change this whenever the caller's own search/filter inputs change (e.g. a string built
     *  from those state values). Without it, narrowing a filter while sitting on page 4 would
     *  silently show page 4 of the NEW result set instead of jumping back to page 1. */
    resetKey?: string | number;
}

export interface PageSlice<T> {
    pageItems: T[];
    pageCount: number;
    clampedPage: number;
    rangeLabel: string;
}

/** The actual slicing/range-label math, pulled out as a plain function so it can be unit
 *  tested without a React renderer (see tests/pagination.test.ts) -- usePagination below is
 *  just the React state wiring around this. `page` is clamped into [1, pageCount] here too, so
 *  a caller that hasn't yet reacted to a shrunk pageCount (the hook's own effect does this one
 *  render later) still gets a sane slice instead of an empty one. */
export function paginate<T>(items: T[], page: number, pageSize: number): PageSlice<T> {
    const totalCount = items.length;
    const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
    const clampedPage = Math.min(Math.max(1, page), pageCount);

    const start = (clampedPage - 1) * pageSize;
    const pageItems = items.slice(start, start + pageSize);

    const rangeStart = totalCount === 0 ? 0 : start + 1;
    const rangeEnd = Math.min(clampedPage * pageSize, totalCount);
    const rangeLabel = totalCount === 0 ? '0 of 0' : `${rangeStart}-${rangeEnd} of ${totalCount}`;

    return { pageItems, pageCount, clampedPage, rangeLabel };
}

export function usePagination<T>(items: T[], opts: UsePaginationOptions = {}): Paginated<T> {
    const { pageSize: initialPageSize = 25, resetKey } = opts;
    const [page, setPage] = useState(1);
    const [pageSize, setPageSizeState] = useState(initialPageSize);

    // Reset to page 1 the moment resetKey changes -- adjusting state during render in response to
    // a changed "prop" (here, the caller's filter fingerprint) rather than in an effect, per
    // React's own guidance on derived state, so the jump back to page 1 happens in the same
    // render as the filter change instead of flashing the old page first.
    const lastResetKey = useRef(resetKey);
    if (resetKey !== undefined && resetKey !== lastResetKey.current) {
        lastResetKey.current = resetKey;
        if (page !== 1) setPage(1);
    }

    const { pageItems, pageCount, rangeLabel } = useMemo(() => paginate(items, page, pageSize), [items, page, pageSize]);

    // If the set shrank (a filter, or a row removed elsewhere) and the current page no longer
    // exists, fall back to the new last page rather than rendering nothing with no clue why.
    // (paginate() already clamps the SLICE for this render; this just syncs `page` itself so the
    // "Page X of Y" control and the next render's slice agree.)
    useEffect(() => {
        if (page > pageCount) setPage(pageCount);
    }, [pageCount, page]);

    return {
        page,
        pageCount,
        pageSize,
        setPage,
        setPageSize: (size: number) => { setPageSizeState(size); setPage(1); },
        pageItems,
        totalCount: items.length,
        rangeLabel,
    };
}
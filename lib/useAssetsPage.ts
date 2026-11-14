// Phase 4.1: react-query hook for the server-paged Asset Register.
import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchAssetsPage, RegisterFilters, RegisterQuery } from './assetRegisterQuery';
import { perfEnd, perfStart } from './perf';

/** Returns `value` after it has stopped changing for `ms` (default 300). */
export const useDebounced = <T,>(value: T, ms = 300): T => {
    const [v, setV] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setV(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return v;
};

export interface UseAssetsPageArgs {
    companyId?: string;
    page: number;
    pageSize: number;
    q: string;
    sort?: RegisterQuery['sort'];
    filters: RegisterFilters;
    enabled?: boolean;
}

export const useAssetsPage = ({ companyId, page, pageSize, q, sort, filters, enabled = true }: UseAssetsPageArgs) => {
    const debouncedQ = useDebounced(q, 300);
    return useQuery({
        queryKey: ['assets-page', companyId, page, pageSize, debouncedQ, sort, filters],
        enabled: enabled && !!companyId,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
        queryFn: async () => {
            perfStart('register-page');
            const res = await fetchAssetsPage({ companyId: companyId!, page, pageSize, q: debouncedQ, sort, filters });
            perfEnd('register-page');
            return res;
        },
    });
};
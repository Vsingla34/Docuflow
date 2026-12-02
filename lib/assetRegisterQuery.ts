// Phase 4.1: server-side paged/filtered/searched query for the Asset Register, reading the
// v_asset_register view (supabase/48_asset_register_view.sql).

import { supabase } from './supabase';

export interface RegisterRow {
    id: string;
    assetTag: string;
    name: string;
    serialNumber: string;
    status: string;
    condition: string;
    categoryId: string;
    categoryName: string;
    locationId: string;
    locationName: string;
    custodianId?: string;
    custodianName?: string;
    departmentId: string;
    ownershipType?: string;
    archivedOn?: string;
    purchaseCost: number;
}

export interface RegisterFilters {
    status?: string;       // 'all' / undefined = no filter
    categoryId?: string;
    locationId?: string;
    ownership?: 'all' | 'Owned' | 'Leased';
    showArchived?: boolean;
    /** Employee scope: only assets they hold or in their department. */
    employeeScope?: { custodianId: string; departmentId: string };
}

export interface RegisterQuery {
    companyId: string;
    page: number;       // 1-based
    pageSize: number;
    q?: string;
    sort?: { column: 'asset_tag' | 'name' | 'purchase_cost'; ascending: boolean };
    filters?: RegisterFilters;
}

export interface RegisterPage { rows: RegisterRow[]; total: number }

/** Escapes LIKE wildcards and the characters that are special inside a PostgREST filter value. */
export const escapeSearch = (raw: string): string =>
    raw.trim().toLowerCase().replace(/[\\%_]/g, c => `\\${c}`).replace(/[,()]/g, ' ');

export const rangeFor = (page: number, pageSize: number): [number, number] => {
    const p = Math.max(1, Math.floor(page));
    return [(p - 1) * pageSize, p * pageSize - 1];
};

const num = (v: any): number => (v == null ? 0 : Number(v));

export const mapRegisterRow = (r: any): RegisterRow => ({
    id: r.id,
    assetTag: r.asset_tag,
    name: r.name,
    serialNumber: r.serial_number || '',
    status: r.status,
    condition: r.condition,
    categoryId: r.category_id,
    categoryName: r.category_name || '—',
    locationId: r.location_id,
    locationName: r.location_name || '—',
    custodianId: r.custodian_id || undefined,
    custodianName: r.custodian_name || undefined,
    departmentId: r.department_id,
    ownershipType: r.ownership_type || undefined,
    archivedOn: r.archived_on || undefined,
    purchaseCost: num(r.purchase_cost),
});

export const fetchAssetsPage = async (query: RegisterQuery): Promise<RegisterPage> => {
    const { companyId, page, pageSize, q, sort, filters = {} } = query;
    let req = supabase.from('v_asset_register').select('*', { count: 'exact' }).eq('company_id', companyId);

    const term = q ? escapeSearch(q) : '';
    if (term) req = req.ilike('search_text', `%${term}%`);
    if (filters.status && filters.status !== 'all') req = req.eq('status', filters.status);
    else req = req.neq('status', 'In Store');
    if (filters.categoryId && filters.categoryId !== 'all') req = req.eq('category_id', filters.categoryId);
    if (filters.locationId && filters.locationId !== 'all') req = req.eq('location_id', filters.locationId);
    if (filters.ownership === 'Leased') req = req.eq('ownership_type', 'Leased');
    else if (filters.ownership === 'Owned') req = req.or('ownership_type.is.null,ownership_type.neq.Leased');
    if (!filters.showArchived) req = req.is('archived_on', null);
    if (filters.employeeScope) {
        const { custodianId, departmentId } = filters.employeeScope;
        req = req.or(`custodian_id.eq.${custodianId},department_id.eq.${departmentId}`);
    }

    const s = sort || { column: 'asset_tag' as const, ascending: true };
    // Secondary sort on id keeps page boundaries stable when the primary column has ties.
    req = req.order(s.column, { ascending: s.ascending }).order('id', { ascending: true });
    const [from, to] = rangeFor(page, pageSize);
    const { data, error, count } = await req.range(from, to);
    if (error) throw new Error(error.message);
    return { rows: (data || []).map(mapRegisterRow), total: count ?? 0 };
};
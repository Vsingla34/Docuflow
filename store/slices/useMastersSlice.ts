// AUDIT fix D4 (Code Review and Change Report, Phase 3): "God-file store. AssetStore.tsx is
// 2,241 lines mixing auth, masters and every workflow. Fix: split by domain with a service
// layer." See store/slices/README.md for the full scope/disclosure of this fix.
//
// This slice carries the Masters domain: categories, variants, locations, departments,
// vendors and employees -- straightforward CRUD over reference data that every workflow READS
// (an asset's categoryId, a PO's vendorId, and so on) but that nothing else CALLS INTO. That
// one-way dependency is exactly what makes Masters safe to lift into its own file: every
// function below only needs the slice of `state` it reads for its own delete-guard checks
// (e.g. "is any asset still using this category"), never another domain's action functions.
//
// Moved here verbatim from store/AssetStore.tsx -- no behaviour changed, only the file it lives
// in. AssetStore.tsx calls useMastersSlice(...) once and spreads its return value into the
// Context value, so every page's useAssetStore().saveCategory (etc.) call is unchanged.

import { useCallback } from 'react';
import {
    AssetCategory, AssetLocation, AssetState, AssetVariant, Company, Department, DocStatus, Employee, EmployeeStatus, Vendor,
} from '../../types';
import { supabase } from '../../lib/supabase';
import { isUuid } from '../dbSync';
import { upsertById } from '../../lib/collection';
import { codeFromState } from '../../lib/gst';
import { canDeleteEmployee, canExitEmployee } from '../../lib/employeeExit';

export interface MastersSlice {
    saveCategory: (category: AssetCategory) => Promise<void>;
    saveVariant: (variant: AssetVariant) => Promise<void>;
    saveLocation: (location: AssetLocation) => Promise<void>;
    saveDepartment: (department: Department) => Promise<void>;
    saveVendor: (vendor: Vendor) => Promise<void>;
    deleteVendor: (id: string) => Promise<{ ok: boolean; error?: string }>;
    deleteDepartment: (id: string) => Promise<{ ok: boolean; error?: string }>;
    saveEmployee: (employee: Employee) => Promise<{ ok: boolean; error?: string }>;
    deleteEmployee: (id: string) => Promise<{ ok: boolean; error?: string }>;
    deleteCategory: (id: string) => Promise<{ ok: boolean; error?: string }>;
    deleteLocation: (id: string) => Promise<{ ok: boolean; error?: string }>;
}

export function useMastersSlice(
    state: AssetState,
    setState: React.Dispatch<React.SetStateAction<AssetState>>,
    currentCompany: Company | null,
): MastersSlice {
    const saveCategory = useCallback(async (category: AssetCategory) => {
        if (!currentCompany) return;
        const isNew = !isUuid(category.id);
        const payload: any = {
            company_id: currentCompany.id,
            code: category.code,
            name: category.name,
            parent_id: category.parentId || null,
            description: category.description || null,
            depreciation_method: category.depreciationMethod,
            useful_life_years: category.usefulLifeYears,
            salvage_value_pct: category.salvageValuePct,
            capitalization_threshold: category.capitalizationThreshold ?? 0,
            requires_amc: category.requiresAmc,
            requires_serial_number: category.requiresSerialNumber,
            track_components: category.trackComponents,
            active: category.active,
            // AUDIT fix B11 ("GL account mapping per category"): see supabase/33_category_gl_mapping.sql.
            gl_asset_account: category.glAssetAccount || null,
            gl_depreciation_expense_account: category.glDepreciationExpenseAccount || null,
            gl_accumulated_depreciation_account: category.glAccumulatedDepreciationAccount || null,
        };
        if (!isNew) payload.id = category.id;

        const { data, error } = await supabase.from('asset_categories').upsert(payload).select().single();
        if (!error && data) setState(prev => ({ ...prev, categories: upsertById(prev.categories, { ...category, id: data.id }) }));
        else console.error("Failed to save category", error);
    }, [setState, currentCompany]);

    const saveVariant = useCallback(async (variant: AssetVariant) => {
        if (!currentCompany) return;
        const isNew = !isUuid(variant.id);
        const payload: any = {
            company_id: currentCompany.id,
            category_id: variant.categoryId,
            code: variant.code,
            name: variant.name,
            make: variant.manufacturer || variant.name || '-',
            model: variant.modelNumber || variant.name || '-',
            specifications: variant.specifications || [],
            standard_cost: variant.standardCost || 0,
            warranty_months: variant.warrantyMonths || 0,
            uom: variant.uom || 'Nos',
            active: variant.active ?? true
        };
        if (!isNew) payload.id = variant.id;

        const { data, error } = await supabase.from('asset_variants').upsert(payload).select().single();
        if (!error && data) setState(prev => ({ ...prev, variants: upsertById(prev.variants, { ...variant, id: data.id }) }));
        else console.error("Failed to save variant", error);
    }, [setState, currentCompany]);

    const saveLocation = useCallback(async (location: AssetLocation) => {
        if (!currentCompany) return;
        const isNew = !isUuid(location.id);
        const payload: any = {
            company_id: currentCompany.id,
            code: location.code,
            name: location.name,
            type: location.type,
            parent_id: location.parentId || null,
            address: location.address,
            city: location.city,
            state: location.state
        };
        // Phase 3.8: keep the stored GST state code in step with the state text. Only written when
        // this location already carries a code (so the column exists), otherwise a database that
        // has not run supabase/47_gst_state_codes.sql yet would reject the save.
        let gstStateCode = location.gstStateCode;
        if (location.gstStateCode !== undefined) {
            gstStateCode = codeFromState(location.state) || undefined;
            payload.gst_state_code = gstStateCode ?? null;
        }
        if (!isNew) payload.id = location.id;

        const { data, error } = await supabase.from('locations').upsert(payload).select().single();
        if (!error && data) setState(prev => ({ ...prev, locations: upsertById(prev.locations, { ...location, gstStateCode, id: data.id }) }));
        else console.error("Failed to save location", error);
    }, [setState, currentCompany]);

    const saveDepartment = useCallback(async (department: Department) => {
        if (!currentCompany) return;
        const isNew = !isUuid(department.id);
        const payload: any = {
            company_id: currentCompany.id,
            code: department.code,
            name: department.name,
            cost_center: department.costCenter,
            head_employee_id: department.headEmployeeId || null
        };
        if (!isNew) payload.id = department.id;

        const { data, error } = await supabase.from('departments').upsert(payload).select().single();
        if (!error && data) setState(prev => ({ ...prev, departments: upsertById(prev.departments, { ...department, id: data.id }) }));
        else console.error("Failed to save department", error);
    }, [setState, currentCompany]);

    const saveVendor = useCallback(async (vendor: Vendor) => {
        if (!currentCompany) return;
        const isNew = !isUuid(vendor.id);
        const payload: any = {
            company_id: currentCompany.id,
            code: vendor.code,
            name: vendor.name,
            gstin: vendor.gstin,
            contact_person: vendor.contactPerson,
            email: vendor.email,
            phone: vendor.phone,
            address: vendor.address,
            // AUDIT fix B2: place-of-supply state -- see supabase/22_vendor_state_and_tax_notes.sql.
            state: vendor.state || null,
            services: vendor.services,
            is_amc_partner: vendor.isAmcPartner,
            rating: vendor.rating,
            status: vendor.status,
            bank_account_name: vendor.bankAccountName || null,
            bank_account_number: vendor.bankAccountNumber || null,
            bank_ifsc: vendor.bankIfsc || null,
        };
        if (!isNew) payload.id = vendor.id;

        const { data, error } = await supabase.from('vendors').upsert(payload).select().single();
        if (!error && data) setState(prev => ({ ...prev, vendors: upsertById(prev.vendors, { ...vendor, id: data.id }) }));
        else console.error("Failed to save vendor", error);
    }, [setState, currentCompany]);

    const deleteVendor = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
        const inUse = state.assets.filter(a => a.vendorId === id).length;
        if (inUse > 0) return { ok: false, error: `Cannot delete: ${inUse} asset(s) reference this vendor.` };
        const openPOs = state.purchaseOrders.filter(p => p.vendorId === id && ![DocStatus.Completed, DocStatus.Cancelled, DocStatus.Rejected].includes(p.status)).length;
        if (openPOs > 0) return { ok: false, error: `Cannot delete: ${openPOs} open purchase order(s) reference this vendor.` };
        const activeAmc = state.amcContracts.filter(c => c.vendorId === id && c.status !== DocStatus.Completed && c.status !== DocStatus.Cancelled).length;
        if (activeAmc > 0) return { ok: false, error: `Cannot delete: ${activeAmc} active AMC contract(s) reference this vendor.` };

        if (isUuid(id)) {
            const { data: del, error } = await supabase.from('vendors').delete().eq('id', id).select('id');
            if (error) { console.error('Failed to delete vendor', error); return { ok: false, error: error.message }; }
            if (!del || del.length === 0) return { ok: false, error: 'Delete was blocked by database permissions (only Admin/Management can delete masters).' };
        }
        setState(prev => ({ ...prev, vendors: prev.vendors.filter(v => v.id !== id) }));
        return { ok: true };
    }, [setState, state.assets, state.purchaseOrders, state.amcContracts]);

    const deleteDepartment = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
        const inUseAssets = state.assets.filter(a => a.departmentId === id).length;
        if (inUseAssets > 0) return { ok: false, error: `Cannot delete: ${inUseAssets} asset(s) are assigned to this department.` };
        const inUseEmployees = state.employees.filter(e => e.departmentId === id).length;
        if (inUseEmployees > 0) return { ok: false, error: `Cannot delete: ${inUseEmployees} employee(s) belong to this department.` };

        if (isUuid(id)) {
            const { data: del, error } = await supabase.from('departments').delete().eq('id', id).select('id');
            if (error) { console.error('Failed to delete department', error); return { ok: false, error: error.message }; }
            if (!del || del.length === 0) return { ok: false, error: 'Delete was blocked by database permissions (only Admin/Management can delete masters).' };
        }
        setState(prev => ({ ...prev, departments: prev.departments.filter(d => d.id !== id) }));
        return { ok: true };
    }, [setState, state.assets, state.employees]);

    const saveEmployee = useCallback(async (employee: Employee): Promise<{ ok: boolean; error?: string }> => {
        if (!currentCompany) return { ok: false, error: 'No company selected.' };
        // AUDIT fix C6 ("No employee exit control"): marking an employee Exited must first force a
        // handover -- they cannot still be the custodian of any asset. See lib/employeeExit.ts.
        if (employee.status === EmployeeStatus.Exited) {
            const guard = canExitEmployee(employee.id, state.assets);
            if (!guard.ok) return guard;
        }
        const isNew = !isUuid(employee.id);
        const payload: any = {
            company_id: currentCompany.id,
            code: employee.code,
            name: employee.name,
            email: employee.email,
            phone: employee.phone || null,
            designation: employee.designation,
            grade: employee.grade,
            department_id: employee.departmentId,
            location_id: employee.locationId,
            reports_to: employee.reportsTo || null,
            role: employee.role,
            status: employee.status,
            joined_on: employee.joinedOn,
            emergency_contact_name: employee.emergencyContactName || null,
            emergency_contact_phone: employee.emergencyContactPhone || null,
        };
        if (!isNew) payload.id = employee.id;

        const { data, error } = await supabase.from('employees').upsert(payload).select().single();
        if (error || !data) {
            console.error("Failed to save employee", error);
            return { ok: false, error: error?.message || 'Could not save the employee.' };
        }
        setState(prev => ({ ...prev, employees: upsertById(prev.employees, { ...employee, id: data.id }) }));
        return { ok: true };
    }, [setState, currentCompany, state.assets]);

    const deleteEmployee = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
        // AUDIT fix C6 ("deleteEmployee does not check custodian assets or open documents"): block
        // the delete outright rather than silently orphaning an asset's custodian field or erasing
        // the only record of who initiated a still-open document. See lib/employeeExit.ts.
        const guard = canDeleteEmployee(id, state);
        if (!guard.ok) return guard;

        const { error } = await supabase.from('employees').delete().eq('id', id);
        if (error) { console.error("Failed to delete employee", error); return { ok: false, error: error.message }; }
        setState(prev => ({ ...prev, employees: prev.employees.filter(e => e.id !== id) }));
        return { ok: true };
    }, [setState, state]);

    const deleteCategory = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
        const inUse = state.assets.filter(a => a.categoryId === id).length;
        if (inUse > 0) return { ok: false, error: `Cannot delete: ${inUse} asset(s) use this category.` };
        if (state.categories.some(c => c.parentId === id)) return { ok: false, error: 'Cannot delete: it has sub-categories. Delete or move them first.' };

        // Records that never reached the database (temporary ids) only exist locally.
        if (isUuid(id)) {
            const { data: del, error } = await supabase.from('asset_categories').delete().eq('id', id).select('id');
            if (error) { console.error('Failed to delete category', error); return { ok: false, error: error.message }; }
            if (!del || del.length === 0) return { ok: false, error: 'Delete was blocked by database permissions (only Admin/Management can delete masters).' };
        }
        setState(prev => ({ ...prev, categories: prev.categories.filter(c => c.id !== id), variants: prev.variants.filter(v => v.categoryId !== id) }));
        return { ok: true };
    }, [setState, state.assets, state.categories]);

    const deleteLocation = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
        const inUse = state.assets.filter(a => a.locationId === id).length;
        if (inUse > 0) return { ok: false, error: `Cannot delete: ${inUse} asset(s) are at this location.` };
        const emps = state.employees.filter(e => e.locationId === id).length;
        if (emps > 0) return { ok: false, error: `Cannot delete: ${emps} employee(s) are assigned to this location.` };
        if (state.locations.some(l => l.parentId === id)) return { ok: false, error: 'Cannot delete: it has child locations. Delete or move them first.' };

        if (isUuid(id)) {
            const { data: del, error } = await supabase.from('locations').delete().eq('id', id).select('id');
            if (error) { console.error('Failed to delete location', error); return { ok: false, error: error.message }; }
            if (!del || del.length === 0) return { ok: false, error: 'Delete was blocked by database permissions (only Admin/Management can delete masters).' };
        }
        setState(prev => ({ ...prev, locations: prev.locations.filter(l => l.id !== id) }));
        return { ok: true };
    }, [setState, state.assets, state.employees, state.locations]);

    return {
        saveCategory, saveVariant, saveLocation, saveDepartment, saveVendor,
        deleteVendor, deleteDepartment, saveEmployee, deleteEmployee, deleteCategory, deleteLocation,
    };
}
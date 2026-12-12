import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAssetStore } from '../store/AssetStore';
import {
  Asset, AssetCondition, AssetStatus, ComponentStatus, Criticality, DepreciationInput, DepreciationMethod, DocStatus, MeterType, UserRole,
} from '../types';
import { canApproveFinancialFieldEdit } from '../lib/assetFieldLock';
// AUDIT fix C1: the four locking collections' open-document logic now lives in one place.
import { findOpenDocumentRefs, LockingCollection } from '../lib/assetLock';
// AUDIT fix C7 ("Assets are hard deleted"): an asset with real history is archived instead of
// permanently deleted -- canHardDelete decides, client-side, which flow the Delete/Archive
// button in the drawer offers, and isArchived drives the "Show archived" filter below.
import { canHardDelete, isArchived } from '../lib/assetArchive';
import { ListToolbar, SearchInput, FilterSelect, TableCard, THead, Tr, Td, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { useAssetsPage } from '../lib/useAssetsPage';
import DepreciationFields from '../components/ui/DepreciationFields';
import ErrorNotice from '../components/ui/ErrorNotice';
import { parseFlexibleDate } from '../lib/dateInput';
import { describeProblem } from '../lib/userMessage';
import { defaultDepreciationFor, parseDepreciationCells, validateDepreciationInput } from '../lib/depreciationInput';
import ServerRegisterTable from '../components/register/ServerRegisterTable';
import { AssetStatusBadge, ConditionBadge, CriticalityBadge, Pill } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { EmptyState } from '../components/ui/EmptyState';
import { Field, Input, Select, PrimaryButton, SecondaryButton, TextArea } from '../components/ui/FormControls';
import { CodeField } from '../components/ui/CodeField';
import { TwoStepDeleteButton } from '../components/ui/TwoStepDeleteButton';
import Timeline from '../components/ui/Timeline';
import Icon from '../components/icons/Icon';
import { formatCurrency, formatDate, today } from '../lib/format';
import RegisterViewsMenu from '../components/register/RegisterViewsMenu';
import ColumnChooser from '../components/register/ColumnChooser';
import ReportQrModal from '../components/register/ReportQrModal';
import { RegisterAssetCards } from '../components/register/RegisterAssetCards';
import { activeFilterCount } from '../lib/registerFilters';
import { useIsPhone } from '../lib/useMediaQuery';
import { normaliseTag, validateTag } from '../lib/assetTag';
import BulkEditModal from '../components/register/BulkEditModal';
import BulkLabelSheet from '../components/ui/BulkLabelSheet';
import ImportAssetsWizard from '../components/register/ImportAssetsWizard';
import {
  columnsKey, DEFAULT_COLUMNS, REGISTER_COLUMNS, deleteView, normaliseColumns, parseViews, readStored, RegisterFilters, sanitiseFilters, saveView, SavedView, viewsKey, writeStored,
} from '../lib/registerViews';
import { BulkEditChanges, BulkEditPlan, describeBulkChanges } from '../lib/bulkEditAssets';
import { custodyStateOf } from '../lib/custody';
import { computeDepreciation } from '../lib/depreciation';
// AUDIT fix C9 ("impairment and revaluation"): see lib/revaluation.ts's own header for exactly
// what this additional, display-only figure does and does not change.
import { adjustedBookValue } from '../lib/revaluation';
import { isLeasedAsset, validateLeaseDates } from '../lib/assetOwnership';
// AUDIT fix C9 ("meter or usage readings"): see lib/meterReadings.ts's own header for the full
// writeup and disclosed scope (operational telemetry lived in the drawer, not a new page).
import { describeMeterReading, meterUnitLabel, METER_TYPES, sortReadingsDesc, usageSincePrevious } from '../lib/meterReadings';
// AUDIT fix C9 ("preventive maintenance without AMC"): see lib/preventiveMaintenance.ts's own
// writeup and disclosed scope (also drawer-only, gated the same canEdit way, offered only once
// isUnderAmc(selected) is false).
import { describePmVisit, isUnderAmc, pmStatus, sortPmVisitsDesc, validatePmInterval } from '../lib/preventiveMaintenance';
import { downloadCsv, CsvColumn } from '../lib/csvExport';
import { PageKey } from '../components/layout/nav';
import { useToast } from '../components/ui/Toast';
import { supabase } from '../lib/supabase';
import { AssetAttachment } from '../types';
import { validateAttachmentFile, formatFileSize, attachmentStoragePath } from '../lib/attachments';
import { uid } from '../lib/format';

interface AssetUploadHistoryRow {
  id: string;
  file_name: string;
  record_count: number;
  created_at: string;
}

const ATTACHMENTS_BUCKET = 'asset-attachments';

interface AttachmentRow {
  id: string; storage_path: string; file_name: string; mime_type: string; size_bytes: number;
  kind: 'photo' | 'document'; caption: string | null; uploaded_by_name: string | null; created_at: string;
}

const fromRow = (r: AttachmentRow, assetId: string): AssetAttachment => ({
  id: r.id, assetId, storagePath: r.storage_path, fileName: r.file_name, mimeType: r.mime_type,
  sizeBytes: r.size_bytes, kind: r.kind, caption: r.caption || undefined, uploadedByName: r.uploaded_by_name || undefined,
  createdAt: r.created_at,
});

// Phase 4.1: set VITE_REGISTER_SERVER_PAGING=true to page/search/filter on the server
// (v_asset_register, supabase/48_asset_register_view.sql). Off by default: run migration 48 first.
const SERVER_PAGING = (import.meta as any).env?.VITE_REGISTER_SERVER_PAGING === 'true';

const AssetRegister: React.FC<{ onNavigate: (page: PageKey) => void }> = ({ onNavigate }) => {
  const { state, currentUser, currentCompany, me, addComponent, updateAssetFields, deleteAsset, restoreAsset, deleteAssetUploadBatch, recordMeterReading, schedulePmMaintenance, recordPmVisit } = useAssetStore();
  const showToast = useToast();
  const { assets, categories, locations, departments, employees, vendors, components } = state;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const phone = useIsPhone();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [locationFilter, setLocationFilter] = useState('all');
  // AUDIT fix C9 ("leased-in and loaned-out assets").
  const [ownershipFilter, setOwnershipFilter] = useState('all');
  const [selected, setSelected] = useState<Asset | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [componentOpen, setComponentOpen] = useState(false);
  const [reportQrOpen, setReportQrOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [uploadHistory, setUploadHistory] = useState<AssetUploadHistoryRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  // AUDIT fix C7: archived assets are hidden from the default register view -- this is how an
  // admin goes and looks at what's been archived.
  const [showArchived, setShowArchived] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  // Column choice, saved views and multi-select. Views and columns are a per-person convenience
  // kept in this browser (see lib/registerViews.ts); they never touch company data.
  const prefsUser = currentUser.id;
  const [columns, setColumnsState] = useState<string[]>(() => {
    const raw = readStored(typeof window !== 'undefined' ? window.localStorage : undefined, columnsKey(currentCompany?.id, prefsUser));
    try { return raw ? normaliseColumns(JSON.parse(raw)) : [...DEFAULT_COLUMNS]; } catch { return [...DEFAULT_COLUMNS]; }
  });
  const [views, setViews] = useState<SavedView[]>(() => parseViews(readStored(typeof window !== 'undefined' ? window.localStorage : undefined, viewsKey(currentCompany?.id, prefsUser))));
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const setColumns = (next: string[]) => {
    const clean = normaliseColumns(next);
    setColumnsState(clean);
    setActiveViewId(null);
    writeStored(typeof window !== 'undefined' ? window.localStorage : undefined, columnsKey(currentCompany?.id, prefsUser), JSON.stringify(clean));
  };
  const persistViews = (next: SavedView[]) => {
    setViews(next);
    writeStored(typeof window !== 'undefined' ? window.localStorage : undefined, viewsKey(currentCompany?.id, prefsUser), JSON.stringify(next));
  };

  // AUDIT fix C9 ("Missing lifecycle capabilities" -- Attachments & Photos slice): photos and
  // documents (warranty cards, invoices, insurance papers, condition photos...) attached to the
  // selected asset. Loaded fresh whenever the drawer opens on a different asset, same pattern as
  // loadUploadHistory below. See supabase/32_asset_attachments.sql for the table and storage bucket.
  const [attachments, setAttachments] = useState<AssetAttachment[]>([]);
  const [attachmentUrls, setAttachmentUrls] = useState<Record<string, string>>({});
  const [loadingAttachments, setLoadingAttachments] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  const loadAttachments = useCallback(async (assetId: string) => {
    setLoadingAttachments(true);
    const { data, error } = await supabase
      .from('asset_attachments')
      .select('id, storage_path, file_name, mime_type, size_bytes, kind, caption, uploaded_by_name, created_at')
      .eq('asset_id', assetId)
      .order('created_at', { ascending: false });
    setLoadingAttachments(false);
    if (error) { console.error('Failed to load attachments', error); return; }
    const rows = ((data || []) as AttachmentRow[]).map(r => fromRow(r, assetId));
    setAttachments(rows);
    // Photos get a signed URL up front so their thumbnails render; documents only need one when
    // the user actually clicks to open them (handled in handleOpenAttachment), so this never
    // requests more signed URLs than the drawer is about to show.
    const photoRows = rows.filter(r => r.kind === 'photo');
    const urlEntries = await Promise.all(photoRows.map(async r => {
      const { data: signed } = await supabase.storage.from(ATTACHMENTS_BUCKET).createSignedUrl(r.storagePath, 3600);
      return [r.id, signed?.signedUrl || ''] as const;
    }));
    setAttachmentUrls(Object.fromEntries(urlEntries.filter(([, url]) => url)));
  }, []);

  useEffect(() => {
    if (selected) loadAttachments(selected.id);
    else { setAttachments([]); setAttachmentUrls({}); }
  }, [selected?.id, loadAttachments]);

  const handleUploadAttachment = async (file: File) => {
    if (!selected || !currentCompany) return;
    const validation = validateAttachmentFile(file);
    if (!validation.ok) { showToast(validation.error!, 'error'); return; }
    setUploadingAttachment(true);
    const path = attachmentStoragePath(currentCompany.id, selected.id, file.name, uid());
    const { error: uploadErr } = await supabase.storage.from(ATTACHMENTS_BUCKET).upload(path, file, { contentType: file.type });
    if (uploadErr) {
      setUploadingAttachment(false);
      showToast(`Could not upload the file: ${uploadErr.message}`, 'error');
      return;
    }
    const { error: insertErr } = await supabase.from('asset_attachments').insert({
      company_id: currentCompany.id, asset_id: selected.id, storage_path: path, file_name: file.name,
      mime_type: file.type, size_bytes: file.size, kind: validation.kind, uploaded_by: currentUser.id || null,
      uploaded_by_name: currentUser.name,
    });
    setUploadingAttachment(false);
    if (insertErr) {
      // The file is already in storage but its row didn't save -- clean up rather than leaving an
      // orphaned object nothing in the UI will ever show or let the user delete.
      await supabase.storage.from(ATTACHMENTS_BUCKET).remove([path]);
      showToast(`Could not save the attachment: ${insertErr.message}`, 'error');
      return;
    }
    showToast('Attachment uploaded.');
    loadAttachments(selected.id);
  };

  const handleDeleteAttachment = async (attachment: AssetAttachment) => {
    if (!window.confirm(`Delete "${attachment.fileName}"? This cannot be undone.`)) return;
    const { error: storageErr } = await supabase.storage.from(ATTACHMENTS_BUCKET).remove([attachment.storagePath]);
    if (storageErr) { showToast(`Could not delete the file: ${storageErr.message}`, 'error'); return; }
    const { error: rowErr } = await supabase.from('asset_attachments').delete().eq('id', attachment.id);
    if (rowErr) { showToast(`Removed the file but could not remove its record: ${rowErr.message}`, 'error'); return; }
    showToast('Attachment deleted.');
    setAttachments(prev => prev.filter(a => a.id !== attachment.id));
  };

  const handleOpenAttachment = async (attachment: AssetAttachment) => {
    const cached = attachmentUrls[attachment.id];
    const url = cached || (await supabase.storage.from(ATTACHMENTS_BUCKET).createSignedUrl(attachment.storagePath, 3600)).data?.signedUrl;
    if (!url) { showToast('Could not open this file.', 'error'); return; }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const loadUploadHistory = useCallback(async () => {
    if (!currentCompany) return;
    setLoadingHistory(true);
    const { data, error } = await supabase
      .from('upload_history')
      .select('id, file_name, record_count, created_at')
      .eq('company_id', currentCompany.id)
      .eq('entity_type', 'Assets')
      .order('created_at', { ascending: false });
    if (!error && data) setUploadHistory(data as AssetUploadHistoryRow[]);
    setLoadingHistory(false);
  }, [currentCompany]);

  useEffect(() => {
    if (historyOpen) loadUploadHistory();
  }, [historyOpen, loadUploadHistory]);

  const handleDeleteAsset = async (asset: Asset) => {
    // AUDIT fix C7: only reaches here when canHardDelete(asset) is true (the drawer shows
    // "Archive" instead of "Delete" otherwise) -- no reason needed, nothing ever happened to
    // this record.
    const result = await deleteAsset(asset.id);
    if (result.ok) {
      showToast(`${asset.assetTag || asset.name} deleted.`);
      setSelected(null);
    } else {
      showToast(result.error || 'Could not delete this asset.', 'error');
    }
  };

  const handleArchiveAsset = async (asset: Asset, reason: string) => {
    const result = await deleteAsset(asset.id, reason);
    if (result.ok) {
      showToast(`${asset.assetTag || asset.name} archived.`);
      setArchiveOpen(false);
      setSelected(null);
    } else {
      showToast(result.error || 'Could not archive this asset.', 'error');
    }
  };

  const handleRestoreAsset = async (asset: Asset) => {
    const result = await restoreAsset(asset.id);
    if (result.ok) {
      showToast(`${asset.assetTag || asset.name} restored.`);
    } else {
      showToast(result.error || 'Could not restore this asset.', 'error');
    }
  };

  const handleDeleteUploadBatch = async (h: AssetUploadHistoryRow) => {
    const result = await deleteAssetUploadBatch(h.id);
    if (result.ok) {
      showToast(`Deleted "${h.file_name}" and the ${h.record_count} asset(s) it created.`);
      setUploadHistory(prev => prev.filter(x => x.id !== h.id));
    } else {
      showToast(result.error || 'Could not delete this upload.', 'error');
    }
  };

  // Deep link from Asset Tag & QR Lookup's "Open Record →" button: before this, that button just
  // navigated to this page with no way to say *which* asset, so the admin had to search for and
  // click the row themselves all over again to see its details (including the open-reference
  // "notifications" banner below, which only renders once an asset is `selected`). The lookup
  // page now links here as /assets?asset=<id>; this opens that asset's drawer automatically the
  // moment it's found, then strips the query param so it doesn't linger in the URL or re-fire.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const assetId = searchParams.get('asset');
    if (!assetId) return;
    const match = assets.find(a => a.id === assetId);
    if (match) {
      setSelected(match);
    } else if (assets.length === 0) {
      // The asset list may still be loading (e.g. this page was just opened via the deep link,
      // before the store's initial Supabase fetch resolves) — wait for the next run of this
      // effect once `assets` actually has data, instead of giving up and stripping the param
      // before a real lookup was even possible.
      return;
    }
    // Either found it, or assets have loaded and it genuinely isn't there (deleted, wrong id,
    // etc.) — strip the param either way so it doesn't linger in the URL or re-fire on its own.
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('asset');
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, assets]);

  const customRole = currentUser.customRoleId ? state.customRoles?.find(r => r.id === currentUser.customRoleId) : null;
  const canEdit = customRole ? customRole.permissions.assets?.edit : (currentUser.role === UserRole.SUPERADMIN || currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.MANAGEMENT);
  // AUDIT fix B10: financial fields need the actor's actual role, not a custom role's "assets
  // edit" permission -- updateAssetFields enforces this itself regardless, but gating the UI the
  // same way means someone who can't approve the change never fills the section out only to be
  // rejected on save.
  const canEditFinancials = canApproveFinancialFieldEdit(currentUser.role);

  const scoped = useMemo(() => {
    if (currentUser.role !== UserRole.EMPLOYEE || !me) return assets;
    return assets.filter(a => a.custodianId === me.id || a.departmentId === me.departmentId);
  }, [assets, currentUser, me]);

  const filtered = scoped.filter(a => {
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || a.assetTag.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || a.serialNumber.toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'all' || a.status === statusFilter;
    const matchesCategory = categoryFilter === 'all' || a.categoryId === categoryFilter;
    const matchesLocation = locationFilter === 'all' || a.locationId === locationFilter;
    // AUDIT fix C9 ("leased-in and loaned-out assets"): 'all' | 'Owned' | 'Leased'. A pre-existing
    // asset with no ownershipType set at all counts as 'Owned', same as isLeasedAsset's own rule.
    const matchesOwnership = ownershipFilter === 'all' || (ownershipFilter === 'Leased' ? isLeasedAsset(a) : !isLeasedAsset(a));
    // AUDIT fix C7: archived assets are hidden unless the admin explicitly asks to see them --
    // archiving is meant to get a removed asset out of everyday view, not just relabel it.
    const matchesArchived = showArchived || !isArchived(a);
    return matchesSearch && matchesStatus && matchesCategory && matchesLocation && matchesOwnership && matchesArchived;
  });

  // AUDIT fix D2 ("Everything loads into memory ... No pagination or virtualised lists"):
  // the Asset Register is the single biggest, longest-lived list in the app (assets are rarely
  // deleted, only archived or disposed), so it's the most impactful place to stop rendering the
  // entire filtered set at once -- see lib/pagination.ts for what this does and doesn't cover.
  const { pageItems: pagedAssets, ...pager } = usePagination(filtered, { resetKey: `${search}|${statusFilter}|${categoryFilter}|${locationFilter}|${ownershipFilter}|${showArchived}` });

  // Selection only ever applies to rows currently matching the filters, so a bulk edit can never
  // touch an asset the person can no longer see.
  const pickedAssets = useMemo(() => filtered.filter(a => checked.has(a.id)), [filtered, checked]);
  const pageAllChecked = pagedAssets.length > 0 && pagedAssets.every(a => checked.has(a.id));
  const toggleChecked = (id: string) => setChecked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setChecked(prev => { const n = new Set(prev); if (pageAllChecked) pagedAssets.forEach(a => n.delete(a.id)); else pagedAssets.forEach(a => n.add(a.id)); return n; });
  useEffect(() => { setChecked(new Set()); }, [search, statusFilter, categoryFilter, locationFilter, ownershipFilter, showArchived]);

  const currentFilters = (): RegisterFilters => ({ search, status: statusFilter, category: categoryFilter, location: locationFilter, ownership: ownershipFilter, showArchived });
  const applyView = (v: SavedView) => {
    const f = sanitiseFilters(v.filters, { categories: categories.map(c => c.id), locations: locations.map(l => l.id), statuses: Object.values(AssetStatus) });
    setSearch(f.search); setStatusFilter(f.status); setCategoryFilter(f.category); setLocationFilter(f.location); setOwnershipFilter(f.ownership); setShowArchived(f.showArchived);
    setColumnsState(v.columns);
    setActiveViewId(v.id);
  };
  const saveCurrentView = (name: string): string | null => {
    const res = saveView(views, name, currentFilters(), columns, uid('view'));
    if (!res.ok) return res.error;
    persistViews(res.views);
    setActiveViewId(res.views.find(v => v.name.toLowerCase() === name.trim().toLowerCase())?.id ?? null);
    showToast(`View "${name.trim()}" saved.`);
    return null;
  };

  // Phase 4.1: server-paged path (flag-gated). The full store is still loaded, so the drawer and
  // every action keep working off state.assets; only the LIST comes from the server.
  const [srvPage, setSrvPage] = useState(1);
  const [srvPageSize, setSrvPageSize] = useState(50);
  const srvFilters = useMemo(() => ({
    status: statusFilter, categoryId: categoryFilter, locationId: locationFilter,
    ownership: ownershipFilter as 'all' | 'Owned' | 'Leased', showArchived,
    employeeScope: currentUser.role === UserRole.EMPLOYEE && me ? { custodianId: me.id, departmentId: me.departmentId } : undefined,
  }), [statusFilter, categoryFilter, locationFilter, ownershipFilter, showArchived, currentUser.role, me]);
  useEffect(() => { setSrvPage(1); }, [search, srvFilters, srvPageSize]);
  // SERVER_PAGING is a build-time constant, so this is called the same way on every render. When it is
  // off (the default) react-query is never touched: the register works even without QueryClientProvider.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const srv = SERVER_PAGING
    ? useAssetsPage({ companyId: currentCompany?.id, page: srvPage, pageSize: srvPageSize, q: search, filters: srvFilters })
    : ({ data: undefined, isLoading: false, isFetching: false, isError: false, error: null } as unknown as ReturnType<typeof useAssetsPage>);
  const srvTotal = srv.data?.total ?? 0;
  const srvPageCount = Math.max(1, Math.ceil(srvTotal / srvPageSize));
  const srvRange = srvTotal === 0 ? '0 of 0' : `${(srvPage - 1) * srvPageSize + 1}-${Math.min(srvPage * srvPageSize, srvTotal)} of ${srvTotal}`;

  const nameOf = (id: string | undefined, list: { id: string; name: string }[], fallback = '—') => list.find(x => x.id === id)?.name || fallback;
  const empName = (id?: string) => (id ? employees.find(e => e.id === id)?.name || '—' : '—');
  // AUDIT fix C9 ("meter or usage readings"): newest-first, scoped to one asset.
  const meterReadingsFor = (assetId: string) => sortReadingsDesc(state.meterReadings.filter(r => r.assetId === assetId));
  // AUDIT fix C9 ("preventive maintenance without AMC"): newest-first, scoped to one asset.
  const pmVisitsFor = (assetId: string) => sortPmVisitsDesc(state.pmVisits.filter(v => v.assetId === assetId));

  // AUDIT fix C1 ("One asset in several open documents"): transfers/gatePasses/disposals/
  // replacements now come from the shared lib/assetLock.ts module -- the SAME logic the create*
  // guards in store/AssetStore.tsx use to block a new document for an already-claimed asset --
  // instead of this page's own, separately-maintained copy of the same filters. Service tickets
  // stay as a local addition: they're not part of the C1 lock (see assetLock.ts's scope note),
  // but this drawer has always shown them alongside the locking documents for one combined view.
  const LOCK_PAGE: Record<LockingCollection, PageKey> = {
    transfers: 'transfers', gatePasses: 'gatePasses', disposals: 'disposals', replacements: 'replacements',
    assetReservations: 'assets',
  };
  const openRefs = (assetId: string): { label: string; page: PageKey }[] => {
    const refs: { label: string; page: PageKey }[] = [];
    state.serviceTickets.filter(t => t.assetId === assetId && ![DocStatus.Completed, DocStatus.Cancelled, DocStatus.Rejected].includes(t.status))
      .forEach(t => refs.push({ label: `Service ticket ${t.ticketNo} (${t.status})`, page: 'serviceTickets' }));
    findOpenDocumentRefs(assetId, state).forEach(r => refs.push({ label: r.label, page: LOCK_PAGE[r.collection] }));
    return refs;
  };

  const depreciation = selected ? computeDepreciation(selected, undefined, state.depreciationRateRules) : null;
  const assetComponents = selected ? components.filter(c => c.assetId === selected.id) : [];

  // Week 2-4 backlog: export/reporting. Exports exactly what's on screen — the role-scoped,
  // search- and filter-applied `filtered` list — not the whole register, so what an Employee
  // downloads matches what they're allowed to see, and a filtered view exports just that slice.
  const exportColumns: CsvColumn<Asset>[] = [
    { header: 'Asset Tag', value: a => a.assetTag },
    { header: 'Name', value: a => a.name },
    { header: 'Serial Number', value: a => a.serialNumber },
    { header: 'Category', value: a => nameOf(a.categoryId, categories) },
    { header: 'Custodian', value: a => empName(a.custodianId) },
    { header: 'Department', value: a => nameOf(a.departmentId, departments) },
    { header: 'Location', value: a => nameOf(a.locationId, locations) },
    { header: 'Status', value: a => a.status },
    { header: 'Condition', value: a => a.condition },
    { header: 'Criticality', value: a => a.criticality },
    { header: 'Purchase Date', value: a => a.purchaseDate },
    { header: 'Purchase Cost', value: a => a.purchaseCost },
    { header: 'Net Book Value', value: a => computeDepreciation(a, undefined, state.depreciationRateRules).netBookValue },
    { header: 'Vendor', value: a => (a.vendorId ? nameOf(a.vendorId, vendors) : '') },
    { header: 'PO No.', value: a => a.poNo || '' },
    { header: 'Warranty Expiry', value: a => a.warrantyExpiry || '' },
    { header: 'Last Verified On', value: a => a.lastVerifiedOn || '' },
    // AUDIT fix C9 ("leased-in and loaned-out assets").
    { header: 'Ownership', value: a => (isLeasedAsset(a) ? 'Leased' : 'Owned') },
    { header: 'Lessor', value: a => a.lessorName || '' },
    { header: 'Lease End', value: a => a.leaseEndDate || '' },
  ];
  // One renderer per column key in REGISTER_COLUMNS (lib/registerViews.ts).
  const cellFor = (key: string, a: Asset): React.ReactNode => {
    switch (key) {
      case 'tag': return <Td className="font-mono text-xs">{a.assetTag}</Td>;
      case 'asset': return (
        <Td>
          <p className="font-medium text-text-main">{a.name}</p>
          <p className="text-xs text-text-light">{a.serialNumber}</p>
        </Td>
      );
      case 'category': return <Td>{nameOf(a.categoryId, categories)}</Td>;
      case 'custodian': return <Td>{empName(a.custodianId)}</Td>;
      case 'department': return <Td>{nameOf(a.departmentId, departments)}</Td>;
      case 'location': return <Td>{nameOf(a.locationId, locations)}</Td>;
      case 'status': return (
        <Td>
          <div className="flex items-center gap-1.5 flex-wrap">
            <AssetStatusBadge status={a.status} />
            {isLeasedAsset(a) && <Pill label="Leased" tone="indigo" />}
            {isArchived(a) && <Pill label="Archived" tone="gray" />}
          </div>
        </Td>
      );
      case 'condition': return <Td><ConditionBadge condition={a.condition} /></Td>;
      case 'criticality': return <Td><CriticalityBadge criticality={a.criticality} /></Td>;
      case 'purchaseDate': return <Td className="whitespace-nowrap">{a.purchaseDate ? formatDate(a.purchaseDate) : '—'}</Td>;
      case 'purchaseCost': return <Td className="whitespace-nowrap">{formatCurrency(a.purchaseCost)}</Td>;
      case 'bookValue': return <Td className="font-medium">{formatCurrency(computeDepreciation(a, undefined, state.depreciationRateRules).netBookValue)}</Td>;
      case 'vendor': return <Td>{a.vendorId ? nameOf(a.vendorId, vendors) : '—'}</Td>;
      case 'warrantyExpiry': return <Td className="whitespace-nowrap">{a.warrantyExpiry ? formatDate(a.warrantyExpiry) : '—'}</Td>;
      case 'lastVerified': return <Td className="whitespace-nowrap">{a.lastVerifiedOn ? formatDate(a.lastVerifiedOn) : 'Not yet'}</Td>;
      default: return <Td />;
    }
  };

  const runBulkEdit = (plan: BulkEditPlan, changes: BulkEditChanges) => {
    const note = describeBulkChanges(changes, (k, v) => (k === 'locationId' ? nameOf(v, locations) : v));
    let failed = 0;
    plan.apply.forEach(({ asset, patch }) => {
      const res = updateAssetFields(asset.id, patch, note);
      if (!res.ok) failed += 1;
    });
    const done = plan.apply.length - failed;
    showToast(`${done} asset${done === 1 ? '' : 's'} updated${plan.skipped.length ? `, ${plan.skipped.length} skipped` : ''}${failed ? `, ${failed} failed` : ''}.`, failed ? 'error' : 'success');
    setBulkEditOpen(false);
    setChecked(new Set());
  };

  const exportAssets = () => {
    downloadCsv(`asset_register_${today()}`, filtered, exportColumns);
    showToast(`Exported ${filtered.length} asset${filtered.length === 1 ? '' : 's'} to CSV.`);
  };

  return (
    <div>
      <ListToolbar title="Asset Register" count={SERVER_PAGING ? srvTotal : filtered.length}>
        <SearchInput value={search} onChange={setSearch} placeholder="Search tag, name, serial..." />
        <button type="button" onClick={() => setFiltersOpen(o => !o)} aria-expanded={filtersOpen}
          className="sm:hidden inline-flex items-center justify-center gap-2 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold text-text-main">
          Filters{activeFilterCount({ status: statusFilter, category: categoryFilter, location: locationFilter, ownership: ownershipFilter, showArchived }) > 0 && (
            <span className="rounded-full bg-primary text-white text-xs px-2 py-0.5">{activeFilterCount({ status: statusFilter, category: categoryFilter, location: locationFilter, ownership: ownershipFilter, showArchived })}</span>
          )}
          <span aria-hidden="true">{filtersOpen ? '▴' : '▾'}</span>
        </button>
        <div className={`${filtersOpen ? 'grid' : 'hidden'} grid-cols-2 gap-2 w-full sm:contents [&_select]:w-full sm:[&_select]:w-auto`}>
          <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(AssetStatus).map(s => ({ value: s, label: s }))]} />
          <FilterSelect value={categoryFilter} onChange={setCategoryFilter} options={[{ value: 'all', label: 'All categories' }, ...categories.map(c => ({ value: c.id, label: c.name }))]} />
          <FilterSelect value={locationFilter} onChange={setLocationFilter} options={[{ value: 'all', label: 'All locations' }, ...locations.map(l => ({ value: l.id, label: l.name }))]} />
          {/* AUDIT fix C9 ("leased-in and loaned-out assets"). */}
          <FilterSelect value={ownershipFilter} onChange={setOwnershipFilter} options={[{ value: 'all', label: 'Owned & Leased' }, { value: 'Owned', label: 'Owned only' }, { value: 'Leased', label: 'Leased only' }]} />
          {/* AUDIT fix C7: off by default -- an archived asset is meant to be out of everyday view. */}
          <label className="flex items-center gap-1.5 text-sm text-text-light whitespace-nowrap cursor-pointer">
            <input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} className="rounded border-border text-primary" />
            Show archived
          </label>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto sm:overflow-visible pb-1 sm:pb-0 [&>*]:shrink-0 [&_button]:whitespace-nowrap">
          <RegisterViewsMenu views={views} activeId={activeViewId} onApply={applyView} onSave={saveCurrentView}
            onDelete={v => { persistViews(deleteView(views, v.id)); if (activeViewId === v.id) setActiveViewId(null); showToast(`View "${v.name}" deleted.`); }} />
          {!SERVER_PAGING && <ColumnChooser columns={columns} onChange={setColumns} />}
          <SecondaryButton icon={<Icon name="download" className="w-4 h-4" />} onClick={exportAssets} disabled={filtered.length === 0}>
            Export CSV
          </SecondaryButton>
          {canEdit && (
            <>
              <SecondaryButton icon={<Icon name="history" className="w-4 h-4" />} onClick={() => setHistoryOpen(true)}>
                Upload History
              </SecondaryButton>
              <SecondaryButton icon={<Icon name="arrowLeft" className="w-4 h-4 rotate-90" />} onClick={() => setBulkOpen(true)}>
                Bulk Upload
              </SecondaryButton>
              <PrimaryButton className="order-first sm:order-none" icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setManualOpen(true)}>
                Add Asset
              </PrimaryButton>
            </>
          )}
        </div>
      </ListToolbar>

      {SERVER_PAGING ? (
        <>
          {srv.isError && <p className="text-sm text-red-600 mb-2">Could not load the register: {(srv.error as Error).message}</p>}
          {!srv.isLoading && srvTotal === 0 ? (
            <TableCard><tbody><tr><td><EmptyState icon="box" title="No assets found" message="Try adjusting your filters." /></td></tr></tbody></TableCard>
          ) : (
            <ServerRegisterTable
              rows={srv.data?.rows || []}
              loading={srv.isFetching}
              onSelect={id => { const a = assets.find(x => x.id === id); if (a) setSelected(a); }}
              bookValueFor={id => { const a = assets.find(x => x.id === id); return a ? computeDepreciation(a, undefined, state.depreciationRateRules).netBookValue : undefined; }}
            />
          )}
          {srvTotal > 0 && (
            <Pager page={srvPage} pageCount={srvPageCount} pageSize={srvPageSize} rangeLabel={srvRange} onPageChange={setSrvPage} onPageSizeChange={setSrvPageSize} />
          )}
        </>
      ) : filtered.length === 0 ? (
        <TableCard><tbody><tr><td><EmptyState icon="box" title="No assets found" message="Try adjusting your filters." /></td></tr></tbody></TableCard>
      ) : (
        <>
          {canEdit && pickedAssets.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2 text-sm">
              <span className="font-semibold">{pickedAssets.length} selected</span>
              {pageAllChecked && filtered.length > pagedAssets.length && pickedAssets.length < filtered.length && (
                <button className="text-primary underline" onClick={() => setChecked(new Set(filtered.map(a => a.id)))}>Select all {filtered.length} matching</button>
              )}
              <PrimaryButton onClick={() => setBulkEditOpen(true)}>Edit selected</PrimaryButton>
              <SecondaryButton onClick={() => setLabelsOpen(true)}>Print labels (PDF)</SecondaryButton>
              <button className="text-text-light underline" onClick={() => setChecked(new Set())}>Clear</button>
            </div>
          )}
          {phone ? (
            <>
              {canEdit && (
                <label className="flex items-center gap-2 mb-2 px-1 text-sm text-text-light">
                  <input type="checkbox" checked={pageAllChecked} onChange={togglePage} className="w-5 h-5 rounded border-border text-primary" />
                  Select all on this page
                </label>
              )}
              <RegisterAssetCards
                assets={pagedAssets}
                onSelect={setSelected}
                selectable={canEdit}
                checked={checked}
                onToggle={toggleChecked}
                ctx={{
                  categoryName: a => nameOf(a.categoryId, categories),
                  locationName: a => nameOf(a.locationId, locations),
                  custodianName: a => empName(a.custodianId),
                  leased: isLeasedAsset,
                  archived: isArchived,
                }}
              />
            </>
          ) : (
            <TableCard>
              <thead className="bg-slate-50 border-b border-border text-xs text-text-light uppercase tracking-wide">
                <tr>
                  {canEdit && (
                    <th className="py-3 px-4 w-10">
                      <input type="checkbox" aria-label="Select all on this page" checked={pageAllChecked} onChange={togglePage} className="w-4 h-4 rounded border-border text-primary" />
                    </th>
                  )}
                  {REGISTER_COLUMNS.filter(c => columns.includes(c.key)).map(c => <th key={c.key} className="py-3 px-4 font-semibold whitespace-nowrap">{c.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {pagedAssets.map(a => (
                  <Tr key={a.id} onClick={() => setSelected(a)}>
                    {canEdit && (
                      <Td>
                        <input type="checkbox" aria-label={`Select ${a.assetTag}`} checked={checked.has(a.id)} onClick={e => e.stopPropagation()} onChange={() => toggleChecked(a.id)} className="w-4 h-4 rounded border-border text-primary" />
                      </Td>
                    )}
                    {REGISTER_COLUMNS.filter(c => columns.includes(c.key)).map(c => <React.Fragment key={c.key}>{cellFor(c.key, a)}</React.Fragment>)}
                  </Tr>
                ))}
              </tbody>
            </TableCard>
          )}
        </>
      )}
      {!SERVER_PAGING && filtered.length > 0 && (
        <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      )}

      <Drawer
        isOpen={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.name || ''}
        subtitle={selected ? `${selected.assetTag} · ${selected.serialNumber}` : ''}
        actions={selected && canEdit ? (
          // AUDIT fix C7: an archived asset only offers Restore -- editing or re-archiving a
          // record that's already out of circulation isn't a path this needs to support.
          isArchived(selected) ? (
            <SecondaryButton icon={<Icon name="history" className="w-4 h-4" />} onClick={() => handleRestoreAsset(selected)}>Restore</SecondaryButton>
          ) : (
            <>
              <SecondaryButton icon={<Icon name="layers" className="w-4 h-4" />} onClick={() => setComponentOpen(true)}>Add Component</SecondaryButton>
              <SecondaryButton icon={<Icon name="scan" className="w-4 h-4" />} onClick={() => setReportQrOpen(true)}>Problem QR</SecondaryButton>
              <PrimaryButton icon={<Icon name="pencil" className="w-4 h-4" />} onClick={() => setEditOpen(true)}>Edit</PrimaryButton>
              {canHardDelete(selected) ? (
                <TwoStepDeleteButton label="Delete" confirmLabel="Confirm delete?" onConfirm={() => handleDeleteAsset(selected)} />
              ) : (
                // AUDIT fix C7: this asset has real history (verification, transfer, component,
                // etc.) -- it's archived instead of hard-deleted, so the register keeps its trail.
                <SecondaryButton icon={<Icon name="trash" className="w-4 h-4" />} onClick={() => setArchiveOpen(true)} className="!text-red-600 !border-red-200 hover:!bg-red-50">
                  Archive
                </SecondaryButton>
              )}
            </>
          )
        ) : undefined}
      >
        {selected && depreciation && (
          <>
            <div className="flex flex-wrap gap-2">
              <AssetStatusBadge status={selected.status} />
              <ConditionBadge condition={selected.condition} />
              <CriticalityBadge criticality={selected.criticality} />
              {selected.amcContractId && <Pill label="Under AMC" tone="green" />}
              {/* AUDIT fix C9 ("preventive maintenance without AMC"): a quick-glance flag at the
                  top of the drawer, same spot the "Under AMC" pill sits -- 'OK'/'Not Scheduled'
                  add no information worth a pill here. */}
              {pmStatus(selected) === 'Overdue' && <Pill label="PM Overdue" tone="red" />}
              {pmStatus(selected) === 'Due Soon' && <Pill label="PM Due Soon" tone="amber" />}
              {isArchived(selected) && <Pill label="Archived" tone="gray" />}
            </div>

            {isArchived(selected) && (
              <div className="rounded-lg border border-border bg-slate-50 p-3 text-sm">
                <p className="font-medium">Archived by {selected.archivedBy} on {formatDate(selected.archivedOn || '')}</p>
                {selected.archivedReason && <p className="text-text-light mt-1">{selected.archivedReason}</p>}
              </div>
            )}

            {openRefs(selected.id).length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1.5">
                {openRefs(selected.id).map(ref => (
                  <button key={ref.label} onClick={() => onNavigate(ref.page)} className="block text-sm text-amber-800 hover:underline">→ {ref.label}</button>
                ))}
              </div>
            )}

            <section>
              <h3 className="text-sm font-semibold text-text-main mb-2">Details</h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <InfoRow label="Category" value={nameOf(selected.categoryId, categories)} />
                <InfoRow label="Custodian" value={empName(selected.custodianId)} />
                <InfoRow label="Custody acknowledgement" value={(() => {
                  const c = custodyStateOf(selected, state.custodyAcks || []);
                  if (c.state === 'Signed') return `Signed ${formatDate(c.ack?.signedOn || '')}`;
                  if (c.state === 'Pending') return 'Waiting for signature';
                  if (c.state === 'Declined') return `Declined: ${c.ack?.declinedReason || ''}`;
                  return c.state === 'No custodian' ? '—' : 'Not requested';
                })()} />
                <InfoRow label="Department" value={nameOf(selected.departmentId, departments)} />
                <InfoRow label="Location" value={nameOf(selected.locationId, locations) + (selected.subLocation ? ` (${selected.subLocation})` : '')} />
                <InfoRow label="Vendor" value={nameOf(selected.vendorId, vendors)} />
                <InfoRow label="PO / GRN" value={`${selected.poNo || '—'} / ${selected.grnNo || '—'}`} />
                <InfoRow label="Purchase Date" value={formatDate(selected.purchaseDate)} />
                <InfoRow label="Warranty Expiry" value={formatDate(selected.warrantyExpiry)} />
                {selected.insuranceExpiry && <InfoRow label="Insurance Expiry" value={formatDate(selected.insuranceExpiry)} />}
                <InfoRow label="Last Verified" value={selected.lastVerifiedOn ? `${formatDate(selected.lastVerifiedOn)} by ${selected.lastVerifiedBy}` : 'Not yet verified'} />
              </dl>
            </section>

            {/* AUDIT fix C9 ("leased-in and loaned-out assets"): shown for every asset so a
                custodian/auditor can always see at a glance whether an asset is company-owned or
                leased in -- not gated behind isLeasedAsset(selected), since "Owned" is itself
                useful confirmation during a physical audit. See lib/assetOwnership.ts. */}
            <section>
              <h3 className="text-sm font-semibold text-text-main mb-2">Ownership</h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <InfoRow label="Ownership Type" value={isLeasedAsset(selected) ? 'Leased' : 'Owned'} />
                {isLeasedAsset(selected) && (
                  <>
                    <InfoRow label="Lessor" value={selected.lessorName || '—'} />
                    <InfoRow label="Lease Start" value={selected.leaseStartDate ? formatDate(selected.leaseStartDate) : '—'} />
                    <InfoRow label="Lease End" value={selected.leaseEndDate ? formatDate(selected.leaseEndDate) : '—'} />
                    <InfoRow label="Monthly Lease Rent" value={selected.monthlyLeaseRent != null ? formatCurrency(selected.monthlyLeaseRent) : '—'} />
                  </>
                )}
              </dl>
            </section>

            {/* AUDIT fix C9 ("meter or usage readings"): shown once the asset has a configured
                meterType (set via Edit -> Meter Tracking) OR already has readings on record (so a
                reading taken before the type was later cleared stays visible) -- see
                lib/meterReadings.ts. */}
            {(selected.meterType || meterReadingsFor(selected.id).length > 0) && (
              <section>
                <h3 className="text-sm font-semibold text-text-main mb-2">Usage</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <InfoRow label="Meter Type" value={selected.meterType || '—'} />
                  <InfoRow
                    label="Latest Reading"
                    value={selected.latestMeterReading != null && selected.meterType
                      ? `${selected.latestMeterReading} ${meterUnitLabel(selected.meterType, selected.meterUnit)} (${formatDate(selected.latestMeterReadingOn || '')})`
                      : '—'}
                  />
                </dl>
                {canEdit && selected.meterType && (
                  <MeterReadingForm
                    meterType={selected.meterType}
                    meterUnit={selected.meterUnit}
                    previousReading={selected.latestMeterReading}
                    onSubmit={(readingValue, details) => {
                      const res = recordMeterReading(selected.id, selected.meterType!, readingValue, details);
                      if (!res.ok) { showToast(res.error || 'Could not record the reading.', 'error'); return; }
                      showToast('Reading recorded.');
                    }}
                  />
                )}
                {meterReadingsFor(selected.id).length > 0 && (
                  <ul className="space-y-1.5 mt-3">
                    {meterReadingsFor(selected.id).slice(0, 5).map((r, i, sorted) => {
                      // sorted is newest-first, so the reading right AFTER this one (a higher
                      // index) is the one it should be compared against.
                      const since = usageSincePrevious(r.readingValue, sorted[i + 1]?.readingValue, r.isReset);
                      return (
                        <li key={r.id} className="text-sm border border-border rounded-lg p-2">
                          <div className="flex justify-between">
                            <span className="font-medium">{describeMeterReading(r)}</span>
                            <span className="text-text-light text-xs">{formatDate(r.readingDate)}</span>
                          </div>
                          {since != null && <p className="text-text-light text-xs mt-0.5">{since >= 0 ? '+' : ''}{since} {meterUnitLabel(r.meterType, r.meterUnit)} since previous reading</p>}
                          {r.remarks && <p className="text-text-light text-xs mt-0.5 italic">{r.remarks}</p>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {/* AUDIT fix C9 ("preventive maintenance without AMC"): hidden entirely once the
                asset is under an active AMC contract -- that asset's PM is already scheduled on
                the AMC Contracts page, so showing a second, unrelated schedule control here would
                just invite confusion about which one actually governs. */}
            {!isUnderAmc(selected) && (
              <section>
                <h3 className="text-sm font-semibold text-text-main mb-2">Preventive Maintenance</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <InfoRow label="Schedule" value={selected.pmIntervalDays ? `Every ${selected.pmIntervalDays} day(s)` : 'Not scheduled'} />
                  {selected.pmIntervalDays && (
                    <InfoRow
                      label="Next Due"
                      value={`${formatDate(selected.pmNextDueOn)} (${pmStatus(selected)})`}
                    />
                  )}
                  {selected.pmLastDoneOn && <InfoRow label="Last Completed" value={formatDate(selected.pmLastDoneOn)} />}
                </dl>
                {canEdit && (
                  <PmScheduleForm
                    intervalDays={selected.pmIntervalDays}
                    onSetInterval={intervalDays => {
                      const res = schedulePmMaintenance(selected.id, intervalDays);
                      if (!res.ok) { showToast(res.error || 'Could not update the schedule.', 'error'); return; }
                      showToast(intervalDays == null ? 'Maintenance schedule cleared.' : 'Maintenance schedule saved.');
                    }}
                  />
                )}
                {canEdit && selected.pmIntervalDays && (
                  <PmVisitForm
                    onSubmit={(completedOn, details) => {
                      const res = recordPmVisit(selected.id, completedOn, details);
                      if (!res.ok) { showToast(res.error || 'Could not record the visit.', 'error'); return; }
                      showToast('Maintenance visit recorded.');
                    }}
                  />
                )}
                {pmVisitsFor(selected.id).length > 0 && (
                  <ul className="space-y-1.5 mt-3">
                    {pmVisitsFor(selected.id).slice(0, 5).map(v => (
                      <li key={v.id} className="text-sm border border-border rounded-lg p-2">
                        <div className="flex justify-between">
                          <span className="font-medium">{describePmVisit(v)}</span>
                          <span className="text-text-light text-xs">{formatDate(v.completedOn)}</span>
                        </div>
                        {v.cost != null && <p className="text-text-light text-xs mt-0.5">Cost: {formatCurrency(v.cost)}</p>}
                        {v.remarks && <p className="text-text-light text-xs mt-0.5 italic">{v.remarks}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section>
              <h3 className="text-sm font-semibold text-text-main mb-2">Financials</h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <InfoRow label="Purchase Cost" value={formatCurrency(depreciation.cost)} />
                <InfoRow label="Depreciation Method" value={selected.depreciationMethod} />
                <InfoRow label="Accumulated Depreciation" value={formatCurrency(depreciation.accumulated)} />
                <InfoRow label="Net Book Value" value={formatCurrency(depreciation.netBookValue)} />
                {/* AUDIT fix C9 ("impairment and revaluation"): shown only once an approved
                    impairment/revaluation has actually been applied to this asset -- see
                    lib/revaluation.ts's header for what this figure deliberately does and does
                    not feed into (Disposal, the GL journal export and every other NBV consumer
                    here keep reading the unadjusted Net Book Value above). */}
                {!!selected.carryingValueAdjustment && (
                  <InfoRow
                    label="Adjusted Book Value"
                    value={formatCurrency(adjustedBookValue(depreciation.netBookValue, selected.carryingValueAdjustment))}
                  />
                )}
                <InfoRow label="% Depreciated" value={`${depreciation.percentDepreciated}%`} />
                <InfoRow label="Useful Life" value={`${selected.usefulLifeYears} years`} />
              </dl>
            </section>

            {selected.disposal && (
              <section className="rounded-lg bg-slate-50 border border-border p-3">
                <h3 className="text-sm font-semibold text-text-main mb-1">Disposal</h3>
                <p className="text-sm text-text-light">{selected.disposal.mode} on {formatDate(selected.disposal.date)} · Realised {formatCurrency(selected.disposal.realisedValue)} · Ref {selected.disposal.refNo}</p>
              </section>
            )}

            <section>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-text-main">Components</h3>
              </div>
              {assetComponents.length === 0 ? (
                <p className="text-sm text-text-light">No components tracked for this asset.</p>
              ) : (
                <div className="space-y-2">
                  {assetComponents.map(c => (
                    <div key={c.id} className="flex items-center justify-between border border-border rounded-lg px-3 py-2 text-sm">
                      <div>
                        <p className="font-medium text-text-main">{c.name}</p>
                        <p className="text-xs text-text-light">{c.partNumber || c.serialNumber || '—'} · Installed {formatDate(c.installedOn)} · {formatCurrency(c.cost)}</p>
                        {c.remarks && <p className="text-xs text-text-light italic mt-0.5">{c.remarks}</p>}
                      </div>
                      <Pill label={c.status} tone={c.status === ComponentStatus.Installed ? 'green' : c.status === ComponentStatus.Faulty ? 'amber' : 'gray'} />
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-text-main">Attachments & Photos</h3>
                <label className={`text-sm font-medium cursor-pointer ${uploadingAttachment ? 'text-text-light' : 'text-primary hover:text-primary-dark'}`}>
                  {uploadingAttachment ? 'Uploading…' : '+ Add'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,application/pdf,.doc,.docx,.xls,.xlsx"
                    className="hidden"
                    disabled={uploadingAttachment}
                    onChange={e => { const f = e.target.files?.[0]; if (f) void handleUploadAttachment(f); e.target.value = ''; }}
                  />
                </label>
              </div>
              {loadingAttachments ? (
                <p className="text-sm text-text-light">Loading…</p>
              ) : attachments.length === 0 ? (
                <p className="text-sm text-text-light">No files attached yet — add a photo, warranty card, invoice or insurance document.</p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {attachments.map(a => (
                    <div key={a.id} className="group relative border border-border rounded-lg overflow-hidden">
                      <button type="button" onClick={() => handleOpenAttachment(a)} className="block w-full text-left">
                        {a.kind === 'photo' && attachmentUrls[a.id] ? (
                          <img src={attachmentUrls[a.id]} alt={a.fileName} className="w-full h-20 object-cover" />
                        ) : (
                          <div className="w-full h-20 flex items-center justify-center bg-slate-50">
                            <Icon name="receipt" className="w-6 h-6 text-text-light" />
                          </div>
                        )}
                        <p className="text-[11px] px-1.5 py-1 truncate" title={a.fileName}>{a.fileName}</p>
                      </button>
                      <p className="text-[10px] text-text-light px-1.5 pb-1">{formatFileSize(a.sizeBytes)}</p>
                      <button
                        type="button"
                        onClick={() => handleDeleteAttachment(a)}
                        className="absolute top-1 right-1 bg-white/90 rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity text-red-600 hover:text-red-700"
                        title="Delete"
                      >
                        <Icon name="trash" className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h3 className="text-sm font-semibold text-text-main mb-3">History</h3>
              <Timeline events={selected.history} />
            </section>
          </>
        )}
      </Drawer>

      <Modal isOpen={labelsOpen && pickedAssets.length > 0} onClose={() => setLabelsOpen(false)} title="Asset labels">
        <BulkLabelSheet
          assets={pickedAssets}
          heading={`${pickedAssets.length} label${pickedAssets.length === 1 ? '' : 's'} selected`}
          companyName={currentCompany?.name || 'Your Company'}
          companyLogoUrl={currentCompany?.logoUrl}
          categoryMap={Object.fromEntries(state.categories.map(c => [c.id, c.name]))}
          locationMap={Object.fromEntries(state.locations.map(l => [l.id, l.name]))}
        />
      </Modal>

      {bulkEditOpen && (
        <BulkEditModal
          assets={pickedAssets}
          locations={locations}
          openDocLabel={id => openRefs(id)[0]?.label ?? null}
          onClose={() => setBulkEditOpen(false)}
          onApply={runBulkEdit}
        />
      )}

      {selected && (
        <EditAssetModal
          asset={selected}
          canEditFinancials={canEditFinancials}
          isOpen={editOpen}
          onClose={() => setEditOpen(false)}
          onSave={(patch, reason) => {
            // AUDIT fix B10: updateAssetFields now returns { ok, error } instead of applying
            // unconditionally -- a financial-field patch without a valid reason/role comes back
            // ok: false and must not be treated as if it saved.
            const res = updateAssetFields(selected.id, patch, 'Details updated from asset register.', reason);
            if (!res.ok) { showToast(res.error || 'Could not update asset.'); return; }
            setSelected({ ...selected, ...patch });
            showToast('Asset updated.');
            setEditOpen(false);
          }}
        />
      )}

      <ReportQrModal asset={reportQrOpen ? selected : null} companyName={currentCompany?.name || ''} onClose={() => setReportQrOpen(false)} />
      {selected && (
        <Modal isOpen={componentOpen} onClose={() => setComponentOpen(false)} title="Add Component">
          <AddComponentForm
            onSubmit={comp => {
              addComponent(selected.id, comp);
              showToast('Component added.');
              setComponentOpen(false);
            }}
          />
        </Modal>
      )}

      {/* AUDIT fix C7: archiving (unlike the old unconditional hard delete) asks for a reason --
         it's a real, logged lifecycle event on a capitalised asset, not a correction of a
         mistaken entry. */}
      {selected && (
        <Modal isOpen={archiveOpen} onClose={() => setArchiveOpen(false)} title="Archive Asset">
          <ArchiveAssetForm
            assetLabel={`${selected.assetTag} · ${selected.name}`}
            onSubmit={reason => handleArchiveAsset(selected, reason)}
          />
        </Modal>
      )}

      <ManualAssetModal
        isOpen={manualOpen}
        onClose={() => setManualOpen(false)}
      />

      <ImportAssetsWizard
        isOpen={bulkOpen}
        onClose={() => setBulkOpen(false)}
      />

      <Modal isOpen={historyOpen} onClose={() => setHistoryOpen(false)} title="Asset Upload History">
        <div className="space-y-3">
          <p className="text-sm text-text-light">
            Every CSV bulk upload made through "Bulk Upload" above is listed here. Deleting an upload removes its history
            entry AND every asset it created — this cannot be undone, so it asks you to confirm twice.
          </p>
          {loadingHistory ? (
            <div className="space-y-2">
              {[0, 1].map(i => <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />)}
            </div>
          ) : uploadHistory.length === 0 ? (
            <div className="text-center py-8">
              <Icon name="history" className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm text-text-light mt-2">No asset bulk uploads yet.</p>
            </div>
          ) : (
            <ul className="space-y-2 max-h-96 overflow-y-auto">
              {uploadHistory.map(h => (
                <li key={h.id} className="flex items-center justify-between rounded-xl border border-border p-4">
                  <div>
                    <p className="font-semibold text-text-main text-sm">{h.file_name}</p>
                    <p className="text-xs text-text-light mt-0.5">{h.record_count} asset{h.record_count === 1 ? '' : 's'} · {new Date(h.created_at).toLocaleString()}</p>
                  </div>
                  <TwoStepDeleteButton
                    iconOnly
                    title="Delete this upload and its assets"
                    onConfirm={() => handleDeleteUploadBatch(h)}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex justify-end pt-5">
          <SecondaryButton onClick={() => setHistoryOpen(false)}>Close</SecondaryButton>
        </div>
      </Modal>
    </div>
  );
};

const InfoRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <>
    <dt className="text-text-light">{label}</dt>
    <dd className="text-text-main font-medium text-right">{value}</dd>
  </>
);

const EditAssetModal: React.FC<{
  asset: Asset;
  canEditFinancials: boolean;
  isOpen: boolean;
  onClose: () => void;
  onSave: (patch: Partial<Asset>, reason?: string) => void;
}> = ({ asset, canEditFinancials, isOpen, onClose, onSave }) => {
  const { state } = useAssetStore();
  const [assetTag, setAssetTag] = useState(asset.assetTag);
  const [assetName, setAssetName] = useState(asset.name);
  const nameError = assetName.trim() ? (assetName.trim().length > 120 ? 'Keep the name within 120 characters.' : null) : 'Enter a name for the asset.';
  const tagError = normaliseTag(assetTag) === asset.assetTag ? null : validateTag(assetTag, state.assets.filter(a => a.id !== asset.id).map(a => a.assetTag));
  const [condition, setCondition] = useState(asset.condition);
  const [criticality, setCriticality] = useState(asset.criticality);
  const [locationId, setLocationId] = useState(asset.locationId);
  const [subLocation, setSubLocation] = useState(asset.subLocation || '');
  const [remarks, setRemarks] = useState(asset.remarks || '');
  const [warrantyExpiry, setWarrantyExpiry] = useState(asset.warrantyExpiry || '');
  const [insurancePolicyNo, setInsurancePolicyNo] = useState(asset.insurancePolicyNo || '');
  const [insuranceExpiry, setInsuranceExpiry] = useState(asset.insuranceExpiry || '');
  // AUDIT fix C9 ("leased-in and loaned-out assets"): ownershipType/lessor/lease fields are NOT
  // in FINANCIAL_FIELD_KEYS (lib/assetFieldLock.ts), so -- like Warranty & Insurance above --
  // they go through the ordinary, unlocked edit path for every role that can open this modal,
  // with no reason box and no approval gate.
  const [ownershipType, setOwnershipType] = useState<'Owned' | 'Leased'>(asset.ownershipType === 'Leased' ? 'Leased' : 'Owned');
  const [lessorName, setLessorName] = useState(asset.lessorName || '');
  const [leaseStartDate, setLeaseStartDate] = useState(asset.leaseStartDate || '');
  const [leaseEndDate, setLeaseEndDate] = useState(asset.leaseEndDate || '');
  const [monthlyLeaseRent, setMonthlyLeaseRent] = useState(asset.monthlyLeaseRent ?? 0);
  const [leaseDateError, setLeaseDateError] = useState('');
  // AUDIT fix C9 ("meter or usage readings"): also NOT in FINANCIAL_FIELD_KEYS -- configuring
  // what an asset's meter reads in is no more financial than its warranty or lease details.
  const [meterType, setMeterType] = useState<MeterType | ''>(asset.meterType || '');
  const [meterUnit, setMeterUnit] = useState(asset.meterUnit || '');
  // AUDIT fix B10 ("lock financial fields once capitalised, require a reason and approval for
  // changes"): these are only ever rendered for a role updateAssetFields will itself accept a
  // financial-field patch from (see canEditFinancials above) -- they stay out of the ordinary
  // edit flow for everyone else, who never even sees a reason box.
  const [purchaseCost, setPurchaseCost] = useState(asset.purchaseCost);
  const [usefulLifeYears, setUsefulLifeYears] = useState(asset.usefulLifeYears);
  const [salvageValuePct, setSalvageValuePct] = useState(asset.salvageValuePct);
  const [depreciationMethod, setDepreciationMethod] = useState(asset.depreciationMethod);
  const [financialReason, setFinancialReason] = useState('');

  const financialsChanged = canEditFinancials && (
    purchaseCost !== asset.purchaseCost
    || usefulLifeYears !== asset.usefulLifeYears
    || salvageValuePct !== asset.salvageValuePct
    || depreciationMethod !== asset.depreciationMethod
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Edit ${asset.assetTag}`}>
      <div className="space-y-4">
        <Field label="Asset ID" hint={tagError ? undefined : 'Printed on the label and in the QR code. If you change it, re-print the label.'}>
          <Input value={assetTag} onChange={e => setAssetTag(e.target.value.toUpperCase())} className="font-mono" />
          {tagError && <p className="text-xs text-red-600 mt-1">{tagError}</p>}
        </Field>
        <Field label="Name">
          <Input value={assetName} onChange={e => setAssetName(e.target.value)} />
          {nameError && <p className="text-xs text-red-600 mt-1">{nameError}</p>}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Condition">
            <Select value={condition} onChange={e => setCondition(e.target.value as AssetCondition)}>
              {Object.values(AssetCondition).map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Criticality">
            <Select value={criticality} onChange={e => setCriticality(e.target.value as Criticality)}>
              {Object.values(Criticality).map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Location">
          <Select value={locationId} onChange={e => setLocationId(e.target.value)}>
            {state.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="Sub-location" hint="Optional, e.g. floor, room, rack.">
          <Input value={subLocation} onChange={e => setSubLocation(e.target.value)} />
        </Field>

        <div className="border-t border-border pt-4">
          <h4 className="text-sm font-semibold text-text-main mb-3">Warranty &amp; Insurance</h4>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Warranty Expiry">
              <Input type="date" value={warrantyExpiry} onChange={e => setWarrantyExpiry(e.target.value)} />
            </Field>
            <Field label="Insurance Policy No.">
              <Input value={insurancePolicyNo} onChange={e => setInsurancePolicyNo(e.target.value)} placeholder="e.g. POL-2026-00123" />
            </Field>
            <Field label="Insurance Expiry">
              <Input type="date" value={insuranceExpiry} onChange={e => setInsuranceExpiry(e.target.value)} />
            </Field>
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <h4 className="text-sm font-semibold text-text-main mb-3">Ownership</h4>
          <Field label="Ownership Type">
            <Select value={ownershipType} onChange={e => setOwnershipType(e.target.value as 'Owned' | 'Leased')}>
              <option value="Owned">Owned</option>
              <option value="Leased">Leased</option>
            </Select>
          </Field>
          {ownershipType === 'Leased' && (
            <div className="grid grid-cols-2 gap-3 mt-3">
              <Field label="Lessor"><Input value={lessorName} onChange={e => setLessorName(e.target.value)} /></Field>
              <Field label="Monthly Lease Rent (₹)"><Input type="number" value={monthlyLeaseRent} onChange={e => setMonthlyLeaseRent(Number(e.target.value))} /></Field>
              <Field label="Lease Start">
                <Input type="date" value={leaseStartDate} onChange={e => { setLeaseStartDate(e.target.value); setLeaseDateError(''); }} />
              </Field>
              <Field label="Lease End" hint={leaseDateError || undefined}>
                <Input type="date" value={leaseEndDate} onChange={e => { setLeaseEndDate(e.target.value); setLeaseDateError(''); }} />
              </Field>
            </div>
          )}
        </div>

        <div className="border-t border-border pt-4">
          <h4 className="text-sm font-semibold text-text-main mb-3">Meter Tracking</h4>
          <Field label="Meter Type" hint="Optional -- enables the Usage section and reading log for this asset">
            <Select value={meterType} onChange={e => setMeterType(e.target.value as MeterType | '')}>
              <option value="">Not tracked</option>
              {METER_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
          {meterType === 'Other' && (
            <Field label="Unit" required hint="e.g. litres, impressions" className="mt-3">
              <Input value={meterUnit} onChange={e => setMeterUnit(e.target.value)} />
            </Field>
          )}
        </div>

        <Field label="Remarks">
          <TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} />
        </Field>

        {canEditFinancials && (
          <div className="border-t border-border pt-4">
            <h4 className="text-sm font-semibold text-text-main mb-1">Financial Fields</h4>
            <p className="text-xs text-text-light mb-3">
              Locked once the asset is capitalised. Changing any of these needs a reason and is recorded with
              the before/after values on the asset's history.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Purchase Cost (₹)"><Input type="number" value={purchaseCost} onChange={e => setPurchaseCost(Number(e.target.value))} /></Field>
              <Field label="Useful Life (years)"><Input type="number" value={usefulLifeYears} onChange={e => setUsefulLifeYears(Number(e.target.value))} /></Field>
              <Field label="Salvage Value %"><Input type="number" value={salvageValuePct} onChange={e => setSalvageValuePct(Number(e.target.value))} /></Field>
              <Field label="Depreciation Method">
                <Select value={depreciationMethod} onChange={e => setDepreciationMethod(e.target.value as DepreciationMethod)}>
                  {Object.values(DepreciationMethod).map(m => <option key={m} value={m}>{m}</option>)}
                </Select>
              </Field>
            </div>
            {financialsChanged && (
              <Field label="Reason for Change" required hint="Required whenever a financial field changes.">
                <TextArea rows={2} value={financialReason} onChange={e => setFinancialReason(e.target.value)} />
              </Field>
            )}
          </div>
        )}

        <div className="flex justify-end">
          <PrimaryButton
            disabled={(financialsChanged && !financialReason.trim()) || (meterType === 'Other' && !meterUnit.trim())}
            onClick={() => {
              if (ownershipType === 'Leased') {
                const dateCheck = validateLeaseDates(leaseStartDate || undefined, leaseEndDate || undefined);
                if (!dateCheck.ok) { setLeaseDateError(dateCheck.error); return; }
              }
              if (tagError || nameError) return;
              const patch: Partial<Asset> = {
                assetTag: normaliseTag(assetTag),
                name: assetName.trim(),
                condition, criticality, locationId, subLocation: subLocation || undefined, remarks: remarks || undefined,
                warrantyExpiry: warrantyExpiry || undefined,
                insurancePolicyNo: insurancePolicyNo || undefined,
                insuranceExpiry: insuranceExpiry || undefined,
                // AUDIT fix C9 ("leased-in and loaned-out assets").
                ownershipType,
                lessorName: ownershipType === 'Leased' ? (lessorName || undefined) : undefined,
                leaseStartDate: ownershipType === 'Leased' ? (leaseStartDate || undefined) : undefined,
                leaseEndDate: ownershipType === 'Leased' ? (leaseEndDate || undefined) : undefined,
                monthlyLeaseRent: ownershipType === 'Leased' ? monthlyLeaseRent : undefined,
                // AUDIT fix C9 ("meter or usage readings"). Clearing the type back to "Not
                // tracked" deliberately keeps any existing readings/latestMeterReading as-is --
                // only the Usage section's visibility condition (meterType OR history) changes.
                meterType: meterType || undefined,
                meterUnit: meterType === 'Other' ? (meterUnit || undefined) : undefined,
              };
              if (financialsChanged) {
                patch.purchaseCost = purchaseCost;
                patch.usefulLifeYears = usefulLifeYears;
                patch.salvageValuePct = salvageValuePct;
                patch.depreciationMethod = depreciationMethod;
              }
              onSave(patch, financialsChanged ? financialReason : undefined);
            }}
          >
            Save Changes
          </PrimaryButton>
        </div>
      </div>
    </Modal>
  );
};

// AUDIT fix C9 ("meter or usage readings"): the small inline form the Usage section renders once
// the asset has a configured meterType -- see lib/meterReadings.ts.
const MeterReadingForm: React.FC<{
  meterType: MeterType;
  meterUnit?: string;
  previousReading?: number;
  onSubmit: (readingValue: number, details: { meterUnit?: string; readingDate?: string; isReset?: boolean; remarks?: string }) => void;
}> = ({ meterType, meterUnit, previousReading, onSubmit }) => {
  const [readingValue, setReadingValue] = useState('');
  const [readingDate, setReadingDate] = useState(today());
  const [isReset, setIsReset] = useState(false);
  const [remarks, setRemarks] = useState('');

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label={`Reading (${meterUnitLabel(meterType, meterUnit)})`} required>
          <Input type="number" value={readingValue} onChange={e => setReadingValue(e.target.value)} />
        </Field>
        <Field label="Reading Date"><Input type="date" value={readingDate} onChange={e => setReadingDate(e.target.value)} /></Field>
      </div>
      {previousReading != null && (
        <label className="flex items-center gap-1.5 text-xs text-text-light">
          <input type="checkbox" checked={isReset} onChange={e => setIsReset(e.target.checked)} />
          This is a meter reset/replacement (reading may be lower than the last one)
        </label>
      )}
      <Field label="Remarks" hint="Optional"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      <div className="flex justify-end">
        <PrimaryButton
          disabled={readingValue === '' || Number(readingValue) < 0}
          onClick={() => {
            onSubmit(Number(readingValue), { meterUnit, readingDate, isReset: isReset || undefined, remarks: remarks || undefined });
            setReadingValue(''); setIsReset(false); setRemarks('');
          }}
        >
          Record Reading
        </PrimaryButton>
      </div>
    </div>
  );
};

// AUDIT fix C9 ("preventive maintenance without AMC"): the small inline form the Preventive
// Maintenance section renders to set/change/clear the asset's interval -- see
// lib/preventiveMaintenance.ts.
const PmScheduleForm: React.FC<{
  intervalDays?: number;
  onSetInterval: (intervalDays: number | undefined) => void;
}> = ({ intervalDays, onSetInterval }) => {
  const [value, setValue] = useState(intervalDays != null ? String(intervalDays) : '');
  const parsed = value === '' ? undefined : Number(value);
  const validation = parsed != null ? validatePmInterval(parsed) : undefined;
  const changed = parsed !== intervalDays;

  return (
    <div className="mt-3 flex items-end gap-2 border-t border-border pt-3">
      <Field label="Maintenance Interval (days)" hint={validation && !validation.ok ? validation.error : 'e.g. 90 for a quarterly service; leave blank to stop tracking'} className="flex-1">
        <Input type="number" value={value} onChange={e => setValue(e.target.value)} />
      </Field>
      <SecondaryButton
        disabled={!changed || (parsed != null && !!validation && !validation.ok)}
        onClick={() => onSetInterval(parsed)}
      >
        {parsed == null ? 'Clear' : 'Save'}
      </SecondaryButton>
    </div>
  );
};

// AUDIT fix C9 ("preventive maintenance without AMC"): the small inline form the Preventive
// Maintenance section renders, once a schedule is set, to log a completed visit -- see
// lib/preventiveMaintenance.ts.
const PmVisitForm: React.FC<{
  onSubmit: (completedOn: string, details: { technician?: string; cost?: number; remarks?: string }) => void;
}> = ({ onSubmit }) => {
  const [completedOn, setCompletedOn] = useState(today());
  const [technician, setTechnician] = useState('');
  const [cost, setCost] = useState('');
  const [remarks, setRemarks] = useState('');

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Completed On" required><Input type="date" value={completedOn} onChange={e => setCompletedOn(e.target.value)} /></Field>
        <Field label="Technician / Vendor" hint="Optional"><Input value={technician} onChange={e => setTechnician(e.target.value)} /></Field>
      </div>
      <Field label="Cost (₹)" hint="Optional"><Input type="number" value={cost} onChange={e => setCost(e.target.value)} /></Field>
      <Field label="Remarks" hint="Optional"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      <div className="flex justify-end">
        <PrimaryButton
          disabled={!completedOn}
          onClick={() => {
            onSubmit(completedOn, { technician: technician || undefined, cost: cost !== '' ? Number(cost) : undefined, remarks: remarks || undefined });
            setTechnician(''); setCost(''); setRemarks('');
          }}
        >
          Record Visit
        </PrimaryButton>
      </div>
    </div>
  );
};

const AddComponentForm: React.FC<{ onSubmit: (c: { name: string; partNumber?: string; serialNumber?: string; cost: number; installedOn: string; status: ComponentStatus; source: 'Manual'; remarks?: string }) => void }> = ({ onSubmit }) => {
  const [name, setName] = useState('');
  const [partNumber, setPartNumber] = useState('');
  const [cost, setCost] = useState(0);
  const [remarks, setRemarks] = useState('');

  return (
    <div className="space-y-4">
      <Field label="Component Name" required><Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. RAM module, tyre, battery" /></Field>
      <Field label="Part Number"><Input value={partNumber} onChange={e => setPartNumber(e.target.value)} /></Field>
      <Field label="Cost (₹)"><Input type="number" value={cost} onChange={e => setCost(Number(e.target.value))} /></Field>
      <Field label="Remarks"><TextArea rows={2} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      <div className="flex justify-end">
        <PrimaryButton
          disabled={!name}
          onClick={() => onSubmit({ name, partNumber: partNumber || undefined, cost, installedOn: today(), status: ComponentStatus.Installed, source: 'Manual', remarks: remarks || undefined })}
        >
          Add Component
        </PrimaryButton>
      </div>
    </div>
  );
};

// AUDIT fix C7 ("Assets are hard deleted"): the reason-required form shown when deleteAsset
// decides an asset has real history and must be archived rather than permanently removed.
const ArchiveAssetForm: React.FC<{ assetLabel: string; onSubmit: (reason: string) => void }> = ({ assetLabel, onSubmit }) => {
  const [reason, setReason] = useState('');
  return (
    <div className="space-y-4">
      <p className="text-sm text-text-light">
        {assetLabel} has activity beyond its creation, so it can't be permanently deleted. Archiving removes it from the
        active register (it's hidden by default, and excluded from dashboard and audit scope counts) while keeping its
        full history -- it can be restored at any time.
      </p>
      <Field label="Reason for archiving" required><TextArea rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Scrapped outside the formal disposal flow, duplicate record, written off by insurer" /></Field>
      <div className="flex justify-end">
        <PrimaryButton disabled={!reason.trim()} onClick={() => onSubmit(reason)}>Archive Asset</PrimaryButton>
      </div>
    </div>
  );
};

const ManualAssetModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const { state, createAssetManually } = useAssetStore();
  const showToast = useToast();

  const [assetTag, setAssetTag] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [purchaseCost, setPurchaseCost] = useState(0);
  const [warrantyExpiry, setWarrantyExpiry] = useState('');
  const [insurancePolicyNo, setInsurancePolicyNo] = useState('');
  const [insuranceExpiry, setInsuranceExpiry] = useState('');
  // AUDIT fix C9 ("leased-in and loaned-out assets"): a Leased asset is created with
  // DepreciationMethod.None below -- a pre-existing, already-supported depreciation method --
  // rather than the category's own depreciationMethod, since a leased-in asset has no purchase
  // cost of the company's own to depreciate. See lib/assetOwnership.ts.
  const [ownershipType, setOwnershipType] = useState<'Owned' | 'Leased'>('Owned');
  const [lessorName, setLessorName] = useState('');
  const [leaseStartDate, setLeaseStartDate] = useState('');
  const [leaseEndDate, setLeaseEndDate] = useState('');
  const [monthlyLeaseRent, setMonthlyLeaseRent] = useState(0);
  const [leaseDateError, setLeaseDateError] = useState('');
  // Depreciation: starts from the category (or its Rate Master row) and can be changed for this asset.
  const [dep, setDep] = useState<DepreciationInput>({ method: DepreciationMethod.SLM, usefulLifeYears: 5, salvageValuePct: 5 });
  const selectedCategory = state.categories.find(c => c.id === categoryId);
  useEffect(() => {
    if (!selectedCategory) return;
    const d = defaultDepreciationFor(selectedCategory, state.depreciationRateRules);
    setDep({ method: d.method, usefulLifeYears: d.usefulLifeYears, salvageValuePct: d.salvageValuePct });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId]);
  const depError = ownershipType === 'Owned' ? validateDepreciationInput(dep) : null;

  const [saveError, setSaveError] = useState<string | null>(null);
  const handleSave = async () => {
    setSaveError(null);
    if (depError) { setSaveError(depError); return; }
    if (ownershipType === 'Leased') {
      const dateCheck = validateLeaseDates(leaseStartDate || undefined, leaseEndDate || undefined);
      if (!dateCheck.ok) { setLeaseDateError(dateCheck.error); return; }
    }
    const cat = state.categories.find(c => c.id === categoryId);
    const res = await createAssetManually({
      // Left blank, the store generates the next tag in that category+location's own running
      // sequence (same scheme GRN receipts use) instead of a random placeholder.
      assetTag: assetTag.trim(),
      name,
      categoryId,
      locationId,
      departmentId,
      status: AssetStatus.InStore,
      condition: AssetCondition.New,
      criticality: Criticality.Low,
      purchaseDate: today(),
      purchaseCost,
      capitalizedOn: today(),
      serialNumber: '',
      usefulLifeYears: ownershipType === 'Leased' ? (cat?.usefulLifeYears ?? 5) : dep.usefulLifeYears,
      salvageValuePct: ownershipType === 'Leased' ? (cat?.salvageValuePct ?? 5) : dep.salvageValuePct,
      depreciationMethod: ownershipType === 'Leased' ? DepreciationMethod.None : dep.method,
      warrantyExpiry: warrantyExpiry || undefined,
      insurancePolicyNo: insurancePolicyNo || undefined,
      insuranceExpiry: insuranceExpiry || undefined,
      // AUDIT fix C9 ("leased-in and loaned-out assets").
      ownershipType,
      lessorName: ownershipType === 'Leased' ? (lessorName || undefined) : undefined,
      leaseStartDate: ownershipType === 'Leased' ? (leaseStartDate || undefined) : undefined,
      leaseEndDate: ownershipType === 'Leased' ? (leaseEndDate || undefined) : undefined,
      monthlyLeaseRent: ownershipType === 'Leased' ? monthlyLeaseRent : undefined,
    });
    if (!res.ok) { setSaveError(res.error || 'The asset could not be saved to the database.'); return; }
    showToast('Asset added manually.');
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add Asset Manually">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Asset Name" required><Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Dell XPS 15" /></Field>
        <CodeField
          label="Asset Tag (Optional)"
          required={false}
          value={assetTag}
          onChange={setAssetTag}
          rule={state.numberingRules.assetTag}
          isNew
          placeholder="Leave blank to auto-generate"
        />
        <Field label="Category" required>
          <Select value={categoryId} onChange={e => setCategoryId(e.target.value)}>
            <option value="">Select Category</option>
            {state.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Location" required>
          <Select value={locationId} onChange={e => setLocationId(e.target.value)}>
            <option value="">Select Location</option>
            {state.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="Department" required>
          <Select value={departmentId} onChange={e => setDepartmentId(e.target.value)}>
            <option value="">Select Department</option>
            {state.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </Field>
        <Field
          label="Purchase Cost (₹)"
          required={ownershipType === 'Owned'}
          hint={ownershipType === 'Leased' ? 'Not applicable for a leased-in asset -- leave as 0.' : undefined}
        >
          <Input type="number" value={purchaseCost} onChange={e => setPurchaseCost(Number(e.target.value))} disabled={ownershipType === 'Leased'} />
        </Field>
        <Field label="Warranty Expiry" hint="Optional"><Input type="date" value={warrantyExpiry} onChange={e => setWarrantyExpiry(e.target.value)} /></Field>
        <Field label="Insurance Policy No." hint="Optional"><Input value={insurancePolicyNo} onChange={e => setInsurancePolicyNo(e.target.value)} placeholder="e.g. POL-2026-00123" /></Field>
        <Field label="Insurance Expiry" hint="Optional"><Input type="date" value={insuranceExpiry} onChange={e => setInsuranceExpiry(e.target.value)} /></Field>
      </div>

      {ownershipType === 'Owned' && (
        <DepreciationFields value={dep} onChange={setDep} category={selectedCategory} rules={state.depreciationRateRules} />
      )}

      {/* AUDIT fix C9 ("leased-in and loaned-out assets"). */}
      <div className="border-t border-border mt-4 pt-4">
        <h4 className="text-sm font-semibold text-text-main mb-3">Ownership</h4>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Ownership Type">
            <Select value={ownershipType} onChange={e => { const v = e.target.value as 'Owned' | 'Leased'; setOwnershipType(v); if (v === 'Leased') setPurchaseCost(0); }}>
              <option value="Owned">Owned</option>
              <option value="Leased">Leased</option>
            </Select>
          </Field>
          {ownershipType === 'Leased' && (
            <>
              <Field label="Lessor"><Input value={lessorName} onChange={e => setLessorName(e.target.value)} /></Field>
              <Field label="Monthly Lease Rent (₹)"><Input type="number" value={monthlyLeaseRent} onChange={e => setMonthlyLeaseRent(Number(e.target.value))} /></Field>
              <Field label="Lease Start">
                <Input type="date" value={leaseStartDate} onChange={e => { setLeaseStartDate(e.target.value); setLeaseDateError(''); }} />
              </Field>
              <Field label="Lease End" hint={leaseDateError || undefined}>
                <Input type="date" value={leaseEndDate} onChange={e => { setLeaseEndDate(e.target.value); setLeaseDateError(''); }} />
              </Field>
            </>
          )}
        </div>
      </div>

      <ErrorNotice message={saveError} onClose={() => setSaveError(null)} className="mt-4" />

      <div className="flex justify-end gap-3 pt-4">
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton
          disabled={!name || !categoryId || !locationId || !departmentId || (ownershipType === 'Owned' && purchaseCost <= 0) || !!depError}
          onClick={handleSave}
        >
          Create Asset
        </PrimaryButton>
      </div>
    </Modal>
  );
};

export default AssetRegister;
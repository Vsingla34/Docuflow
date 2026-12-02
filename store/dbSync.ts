/**
 * Database persistence for the application state.
 *
 *  - Master data (categories, variants, locations, departments, vendors, employees, custom
 *    roles) is written directly by the save* functions in AssetStore, each to its own dedicated
 *    table.
 *  - Everything else (assets, requisitions, POs, GRNs, transfers, gate passes, AMC, tickets,
 *    replacements, disposals, DOA, audits, projects, components, activity, counters, asset
 *    history) is persisted by this engine: every change to the in-memory state is detected
 *    and written to Supabase (`assets` table for assets, `app_records` for the rest).
 *
 * Custom roles (`customRoles`) were moved OUT of this generic app_records engine and into their
 * own `custom_roles` table (see AssetStore's saveCustomRole/deleteCustomRole): `user_companies.
 * custom_role_id` and `create_app_user`'s p_custom_role_id both carry a foreign key to
 * `custom_roles.id`, which a JSON blob living in app_records could never satisfy — assigning a
 * role to a user would either never actually persist or fail outright.
 *
 * Nothing is stored in localStorage.
 */
import { supabase } from '../lib/supabase';
import { Asset, AssetState, Disposal, Grn, PurchaseOrder } from '../types';
// AUDIT fix D7 (Code Review and Change Report, Phase 3): "... error tracking, a failed-write
// queue view, and retry visibility." recordError feeds every hard failure and conflict this
// engine hits into the shared in-app error log (see lib/errorLog.ts for the full writeup and the
// scope note on what "error tracking" means here); the failed-write queue itself (failedOps,
// getFailedWrites, retryFailedWrites below) is new state on this class.
import { recordError } from '../lib/errorLog';
import { friendlyDbMessage } from '../lib/dbErrors';
// AUDIT fix A7 (Code Review and Change Report, Phase 2): "Whole-record last-write-wins sync" --
// see supabase/25_optimistic_concurrency.sql and lib/sync.ts for the full writeup. Both
// app_records and assets now carry a `version` column; writes go through the versioned
// save_app_records/save_assets RPCs instead of a plain `.upsert()`, and a write whose expected
// version no longer matches the database is reported as a conflict rather than overwriting it.
import { SaveResult, describeConflicts, partitionSaveResults } from '../lib/sync';

/** State collections stored one-row-per-record in `app_records`. */
// Note: 'activity' is deliberately NOT in this list. The activity log is now its own append-only
// `activity_log` table (see supabase/19_immutable_activity_log.sql, code review finding A2) --
// loaded and written through dedicated calls in store/AssetStore.tsx, not this generic,
// freely-editable JSON-blob mechanism (the whole point of A2 was to stop it being editable).
//
// AUDIT fix D1 (Code Review and Change Report, Phase 2): 'purchaseOrders', 'grns' and 'disposals'
// are deliberately NOT in this list. Each of the three now has its own typed table(s) and its
// own dedicated load/scan/write path below, mirroring how `assets` is handled:
//   - purchaseOrders: purchase_orders/purchase_order_lines, supabase/27_typed_purchase_orders.sql,
//     registerPurchaseOrder, the `state.purchaseOrders` loop in scan(), save_purchase_orders in
//     send().
//   - grns: grns/grn_lines, supabase/28_typed_grns_and_disposals.sql, registerGrn, the
//     `state.grns` loop in scan(), save_grns in send().
//   - disposals: disposals/disposal_lines, supabase/28_typed_grns_and_disposals.sql,
//     registerDisposal, the `state.disposals` loop in scan(), save_disposals in send().
// This finishes code review finding D1 as its own fix text described it ("starting with POs,
// GRNs and disposals") -- Requisitions, transfers, gate passes, AMC, tickets, replacements, DOA,
// audits, projects and budgets remain generic JSON here; migrating those was never in scope for
// D1's own fix text and is unscheduled follow-up work.
export const DOC_COLLECTIONS = [
  'components', 'requisitions', 'transfers', 'gatePasses',
  'amcContracts', 'amcVisits', 'serviceTickets', 'replacements',
  'doaRules', 'delegations', 'auditPlans', 'projects', 'budgets',
  // AUDIT fix B2: the GST tax code master -- a small admin-configured list of records, same
  // shape of problem as doaRules/budgets above, so it gets the same generic treatment rather
  // than a dedicated table.
  'taxCodes',
  // AUDIT fix C9 ("insurance details and claims"): same reasoning as taxCodes/doaRules/budgets
  // above -- a per-company list of records, nowhere near D1's typed-table volume threshold.
  'insuranceClaims',
  // AUDIT fix C9 ("impairment and revaluation"): unlike insuranceClaims, this one carries a DOA
  // `approvals` chain (like transfers/replacements above) -- see
  // supabase/35_asset_revaluation_doctype.sql for the matching act_on_document() branch.
  'assetRevaluations',
  // AUDIT fix C9 ("consumables and low-value items"): same reasoning as insuranceClaims above --
  // no DOA approval chain either (there's no internal sign-off to model, just a stock ledger).
  'consumables',
  // AUDIT fix C9 ("meter or usage readings"): a per-asset reading log, same "small list of
  // records, no DOA chain" reasoning as consumables above.
  'meterReadings',
  // AUDIT fix C9 ("preventive maintenance without AMC"): a per-asset completed-visit log, same
  // reasoning as meterReadings above.
  'pmVisits',
  // AUDIT fix C9 ("vendor quotations"): a per-requisition quote log, same "small list of
  // records, no DOA chain" reasoning as meterReadings/pmVisits above. See lib/vendorQuotations.ts.
  'vendorQuotations',
  // AUDIT fix C9 ("reservation or check-out"): a per-asset booking log, same "small list of
  // records, no DOA chain" reasoning as meterReadings/pmVisits/vendorQuotations above. See
  // lib/assetReservations.ts.
  'assetReservations',
  // Inventory: received goods waiting to be assigned (see lib/inventory.ts). A per-company list,
  // generic JSON like consumables; gated by the 'grns' module (supabase/49_inventory_items.sql).
  'inventoryItems',
  // Custody acknowledgements with e-signature (see lib/custody.ts). Gated by the 'transfers' module
  // (supabase/50_custody_acknowledgements.sql), which Employees may already edit.
  'custodyAcks',
] as const;
export type DocCollection = typeof DOC_COLLECTIONS[number];

export const COUNTERS_COLLECTION = 'counters';
export const ASSET_META_COLLECTION = 'assetMeta';
/** Admin-configured prefix/suffix numbering rules (Settings page) — a single JSON-blob doc,
 * persisted and synced exactly like `counters` above (same reasons: it's one small object, not
 * a list of records, so a dedicated table/row-per-record would be overkill). */
export const NUMBERING_RULES_COLLECTION = 'numberingRules';

export const isUuid = (id?: string | null): id is string =>
  !!id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

const uuidOrNull = (id?: string | null) => (isUuid(id) ? id : null);

// ---------------------------------------------------------------------------
// Asset <-> `assets` row mapping
// ---------------------------------------------------------------------------

export function assetToRow(a: Asset, companyId: string) {
  return {
    id: a.id,
    company_id: companyId,
    name: a.name,
    asset_tag: a.assetTag,
    category_id: a.categoryId,
    variant_id: uuidOrNull(a.variantId),
    serial_number: a.serialNumber || null,
    status: a.status,
    condition: a.condition,
    criticality: a.criticality,
    custodian_id: uuidOrNull(a.custodianId),
    department_id: a.departmentId,
    location_id: a.locationId,
    sub_location: a.subLocation || null,
    vendor_id: uuidOrNull(a.vendorId),
    po_no: a.poNo || null,
    grn_no: a.grnNo || null,
    invoice_no: a.invoiceNo || null,
    purchase_date: a.purchaseDate,
    capitalized_on: a.capitalizedOn || a.purchaseDate,
    purchase_cost: a.purchaseCost,
    warranty_expiry: a.warrantyExpiry || null,
    useful_life_years: a.usefulLifeYears,
    salvage_value_pct: a.salvageValuePct,
    depreciation_method: a.depreciationMethod,
    amc_contract_id: uuidOrNull(a.amcContractId),
    parent_asset_id: uuidOrNull(a.parentAssetId),
    insurance_policy_no: a.insurancePolicyNo || null,
    insurance_expiry: a.insuranceExpiry || null,
    last_verified_on: a.lastVerifiedOn || null,
    last_verified_by: a.lastVerifiedBy || null,
    remarks: a.remarks || null,
    upload_id: uuidOrNull(a.uploadId),
    // AUDIT fix C7: needs supabase/26_asset_archive.sql's new columns.
    archived_on: a.archivedOn || null,
    archived_by: a.archivedBy || null,
    archived_reason: a.archivedReason || null,
    // AUDIT fix C9 ("leased-in and loaned-out assets"): needs supabase/
    // 36_asset_ownership_and_carrying_value.sql's new columns.
    ownership_type: a.ownershipType || null,
    lessor_name: a.lessorName || null,
    lease_start_date: a.leaseStartDate || null,
    lease_end_date: a.leaseEndDate || null,
    monthly_lease_rent: a.monthlyLeaseRent ?? null,
    // AUDIT fix C9 ("impairment and revaluation"): also needs that same migration -- this column
    // was missed when that earlier finding shipped (see the migration's own header for why).
    carrying_value_adjustment: a.carryingValueAdjustment ?? null,
    // AUDIT fix C9 ("meter or usage readings"): needs supabase/37_asset_meter_readings.sql's new
    // columns. The readings log itself is a separate 'meterReadings' app_records collection, not
    // part of this row -- see that migration's header.
    meter_type: a.meterType || null,
    meter_unit: a.meterUnit || null,
    latest_meter_reading: a.latestMeterReading ?? null,
    latest_meter_reading_on: a.latestMeterReadingOn || null,
    // AUDIT fix C9 ("preventive maintenance without AMC"): needs supabase/
    // 38_asset_preventive_maintenance.sql's new columns. The completed-visit log itself is a
    // separate 'pmVisits' app_records collection, not part of this row -- see that migration's
    // header.
    pm_interval_days: a.pmIntervalDays ?? null,
    pm_next_due_on: a.pmNextDueOn || null,
    pm_last_done_on: a.pmLastDoneOn || null,
    // AUDIT fix C9 ("asset split or merge"): needs supabase/40_asset_split_merge.sql's new
    // columns. split_into_asset_ids/merged_from_asset_ids are stored as a JSON array of uuids
    // (not a Postgres uuid[]) purely so they round-trip through this same JSON-passthrough
    // mapping as every other array-ish field here, with no separate array marshalling.
    split_into_asset_ids: a.splitIntoAssetIds && a.splitIntoAssetIds.length ? a.splitIntoAssetIds : null,
    merged_from_asset_ids: a.mergedFromAssetIds && a.mergedFromAssetIds.length ? a.mergedFromAssetIds : null,
    merged_into_asset_id: uuidOrNull(a.mergedIntoAssetId),
  };
}

export function rowToAsset(a: any): Asset {
  return {
    id: a.id,
    assetTag: a.asset_tag || '',
    name: a.name,
    categoryId: a.category_id,
    variantId: a.variant_id || undefined,
    serialNumber: a.serial_number || '',
    status: a.status,
    condition: a.condition,
    criticality: a.criticality,
    custodianId: a.custodian_id || undefined,
    departmentId: a.department_id,
    locationId: a.location_id,
    subLocation: a.sub_location || undefined,
    vendorId: a.vendor_id || undefined,
    poNo: a.po_no || undefined,
    grnNo: a.grn_no || undefined,
    invoiceNo: a.invoice_no || undefined,
    purchaseDate: a.purchase_date,
    capitalizedOn: a.capitalized_on,
    purchaseCost: Number(a.purchase_cost),
    warrantyExpiry: a.warranty_expiry || undefined,
    usefulLifeYears: Number(a.useful_life_years),
    salvageValuePct: Number(a.salvage_value_pct),
    depreciationMethod: a.depreciation_method,
    amcContractId: a.amc_contract_id || undefined,
    parentAssetId: a.parent_asset_id || undefined,
    insurancePolicyNo: a.insurance_policy_no || undefined,
    insuranceExpiry: a.insurance_expiry || undefined,
    lastVerifiedOn: a.last_verified_on || undefined,
    lastVerifiedBy: a.last_verified_by || undefined,
    remarks: a.remarks || undefined,
    uploadId: a.upload_id || undefined,
    // AUDIT fix C7:
    archivedOn: a.archived_on || undefined,
    archivedBy: a.archived_by || undefined,
    archivedReason: a.archived_reason || undefined,
    // AUDIT fix C9 ("leased-in and loaned-out assets"):
    ownershipType: a.ownership_type || undefined,
    lessorName: a.lessor_name || undefined,
    leaseStartDate: a.lease_start_date || undefined,
    leaseEndDate: a.lease_end_date || undefined,
    monthlyLeaseRent: a.monthly_lease_rent != null ? Number(a.monthly_lease_rent) : undefined,
    // AUDIT fix C9 ("impairment and revaluation"): see assetToRow's matching comment above.
    carryingValueAdjustment: a.carrying_value_adjustment != null ? Number(a.carrying_value_adjustment) : undefined,
    // AUDIT fix C9 ("meter or usage readings"): see assetToRow's matching comment above.
    meterType: a.meter_type || undefined,
    meterUnit: a.meter_unit || undefined,
    latestMeterReading: a.latest_meter_reading != null ? Number(a.latest_meter_reading) : undefined,
    latestMeterReadingOn: a.latest_meter_reading_on || undefined,
    // AUDIT fix C9 ("preventive maintenance without AMC"): see assetToRow's matching comment above.
    pmIntervalDays: a.pm_interval_days != null ? Number(a.pm_interval_days) : undefined,
    pmNextDueOn: a.pm_next_due_on || undefined,
    pmLastDoneOn: a.pm_last_done_on || undefined,
    // AUDIT fix C9 ("asset split or merge"): see assetToRow's matching comment above.
    splitIntoAssetIds: Array.isArray(a.split_into_asset_ids) && a.split_into_asset_ids.length ? a.split_into_asset_ids : undefined,
    mergedFromAssetIds: Array.isArray(a.merged_from_asset_ids) && a.merged_from_asset_ids.length ? a.merged_from_asset_ids : undefined,
    mergedIntoAssetId: a.merged_into_asset_id || undefined,
    history: [],
  };
}

/** Parts of an asset that have no column in `assets` (history timeline, disposal outcome, the B1
 *  cost-component breakdown behind purchase_cost). */
export const buildAssetMeta = (a: Asset) => ({
  id: a.id,
  history: a.history || [],
  ...(a.disposal ? { disposal: a.disposal } : {}),
  ...(a.amcContractId ? { amcContractId: a.amcContractId } : {}),
  ...(a.costBreakdown ? { costBreakdown: a.costBreakdown } : {}),
});

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

// AUDIT fix A7: carries the row's `version` so the caller can register the exact baseline it
// read (see store/AssetStore.tsx's load effect -> syncEngine.registerDoc/registerAssetRow/
// registerAssetMeta), which is what the next write's optimistic-concurrency check compares
// against.
export interface AppRecordRow { collection: string; id: string; data: any; version: number }

/** Reads every `app_records` row of a company (newest first), paging past the 1000-row API cap. */
export async function fetchAppRecords(companyId: string): Promise<{ rows: AppRecordRow[]; error: any }> {
  const rows: AppRecordRow[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('app_records')
      .select('collection,id,data,version')
      .eq('company_id', companyId)
      .order('seq', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) return { rows, error };
    rows.push(...((data as AppRecordRow[]) || []));
    if (!data || data.length < PAGE) break;
  }
  return { rows, error: null };
}

// ---------------------------------------------------------------------------
// Write-through engine
// ---------------------------------------------------------------------------

// AUDIT fix A7: the database checks `expectedVersion` before applying a write. `null` means "I
// believe this record doesn't exist in the database yet" (a plain insert, which fails as a
// conflict if the row is already there); a number means "apply this only if the row's current
// version still equals this" (a versioned UPDATE, which fails as a conflict if someone else's
// write already moved the version on). `docDelete` deliberately carries no version check -- see
// the scope note at the top of supabase/25_optimistic_concurrency.sql for why deletion races are
// left as before.
//
// BUG FIX (found via a user report: a CWIP project's expenditure entry -- "add the PO" --
// recorded right after creating the project would show up in the UI but never actually reach
// the database): `expectedVersion` used to be baked into the Op at enqueue time, i.e. read from
// `this.versions` the moment scan() detected the change. That's wrong whenever a SECOND edit to
// the same record is enqueued after the FIRST edit's flush has already been sent but before its
// RPC response has come back (e.g. create a project, then immediately add an entry to it --
// completely ordinary, fast usage, not a multi-tab conflict). The second op was built with
// whatever `this.versions` said BEFORE the first write's response updated it -- typically still
// `null`, "doesn't exist yet" -- even though by the time it's actually sent (strictly after the
// first, since sends are chained through `this.chain`) the row already exists at version 1. The
// server then does the `expectedVersion IS NULL` insert branch, finds the row already there via
// `ON CONFLICT ... DO NOTHING`, and reports a false conflict against the record's OWN prior
// write. `conflict()` deliberately never advances `known`/`versions` on a real conflict (correct
// for an actual two-user collision), so this record was then only retried on the next call to
// scan() for ANY reason -- and if nothing else changed state afterward, it just silently never
// got saved, exactly matching the symptom reported ("looks right on screen, isn't in the
// database"). Fix: `expectedVersion` is no longer carried on the Op at all -- `send()` now reads
// `this.versions` fresh, immediately before building each RPC payload. Because `this.chain`
// guarantees sends for the same key never run concurrently, by the time a later send for a key
// actually executes, `this.versions` already reflects every earlier write's real outcome for
// that key, so the version it checks against is always the one the server is really at.
// AUDIT fix D1 (scoped to Purchase Orders): a PO's "row" is just the PurchaseOrder object
// itself (header fields + its nested `lines` array) -- unlike assets, there's no separate
// snake_case column mapping needed on the client side, because save_purchase_orders() (see
// supabase/27_typed_purchase_orders.sql) accepts the same camelCase JSON shape the client
// already works with and does the column mapping itself, server-side. This keeps `known`/
// `versions` comparisons automatically covering line-level edits too, since `lines` is part
// of the JSON being diffed.
// AUDIT fix D1 (GRNs and Disposals): same reasoning as the 'po' kind above -- grns/disposals are
// each just the full Grn/Disposal object (header + nested `lines`); save_grns()/save_disposals()
// (supabase/28_typed_grns_and_disposals.sql) accept that same camelCase JSON shape and do the
// column mapping themselves, server-side.
export type Op =
  | { kind: 'doc'; key: string; collection: string; id: string; data: any; json: string }
  | { kind: 'docDelete'; key: string; collection: string; id: string }
  | { kind: 'asset'; key: string; id: string; row: any; json: string }
  | { kind: 'po'; key: string; id: string; data: PurchaseOrder; json: string }
  | { kind: 'poDelete'; key: string; id: string }
  | { kind: 'grn'; key: string; id: string; data: Grn; json: string }
  | { kind: 'grnDelete'; key: string; id: string }
  | { kind: 'disposal'; key: string; id: string; data: Disposal; json: string }
  | { kind: 'disposalDelete'; key: string; id: string };

// AUDIT fix D7: one entry in the failed-write queue the UI shows (SyncIssuesPanel). Deliberately
// carries no raw Op/Supabase error -- just enough to render a readable row and let the user ask
// for a retry by key.
export interface FailedWriteInfo {
  key: string;
  /** e.g. "Asset", "Purchase Order", "Document (requisitions)". */
  label: string;
  /** The record's own id, for display (e.g. "a1b2c3..." truncated by the UI if needed). */
  recordId: string;
  message: string;
  /** epoch ms of the most recent failure for this key. */
  failedAt: number;
  /** How many consecutive times this key has failed without an intervening success. */
  attempts: number;
}

/** Human label + record id for one Op, for the failed-write queue (AUDIT fix D7). Pure and
 *  exported so it's unit-testable without touching Supabase or the rest of SyncEngine -- see
 *  tests/dbSync.test.ts. */
export function describeOp(op: Op): { label: string; recordId: string } {
  switch (op.kind) {
    case 'doc': return { label: `Document (${op.collection})`, recordId: op.id };
    case 'docDelete': return { label: `Delete document (${op.collection})`, recordId: op.id };
    case 'asset': return { label: 'Asset', recordId: op.id };
    case 'po': return { label: 'Purchase Order', recordId: op.id };
    case 'poDelete': return { label: 'Delete Purchase Order', recordId: op.id };
    case 'grn': return { label: 'GRN', recordId: op.id };
    case 'grnDelete': return { label: 'Delete GRN', recordId: op.id };
    case 'disposal': return { label: 'Disposal', recordId: op.id };
    case 'disposalDelete': return { label: 'Delete Disposal', recordId: op.id };
  }
}

const docKey = (collection: string, id: string) => `d|${collection}|${id}`;
const assetKey = (id: string) => `a|${id}`;
const poKey = (id: string) => `po|${id}`;
const grnKey = (id: string) => `grn|${id}`;
const disposalKey = (id: string) => `dsp|${id}`;
const COUNTERS_KEY = `d|${COUNTERS_COLLECTION}|main`;
const NUMBERING_RULES_KEY = `d|${NUMBERING_RULES_COLLECTION}|main`;
const CHUNK = 200;
const PENDING_DELETE = Symbol('pending-delete');
const DEBOUNCE_MS = 350;

export class SyncEngine {
  /** Scanning is disabled until the initial load from the database has completed. */
  loaded = false;

  /** key -> JSON of what the database currently holds. */
  private known = new Map<string, string>();
  /** key -> version of what the database currently holds (AUDIT fix A7). Absent means "never
   *  registered from the database and never confirmed by a successful write" -- i.e. as far as
   *  this engine knows, the record doesn't exist server-side yet. */
  private versions = new Map<string, number>();
  /** key -> object last seen in React state (cheap change detection). */
  private refs = new Map<string, unknown>();
  private pending = new Map<string, Op>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  // AUDIT fix D7: key -> last-known-failed Op + metadata. Separate from `pending` (which is
  // writes waiting for the NEXT debounced flush) -- this is writes that already had a flush
  // attempt and it came back a hard failure (not a conflict; see the `conflict()` vs `fail()`
  // distinction below). Kept until either a later write for the same key succeeds (success
  // branches below delete the key) or the user asks to retry it (retryFailedWrites re-enqueues
  // the stored Op and flushes immediately, rather than waiting for the next unrelated state
  // change to accidentally re-trigger it via scan()).
  private failedOps = new Map<string, { op: Op; message: string; failedAt: number; attempts: number }>();

  constructor(
    public readonly companyId: string,
    private onStatus: (error: string | null) => void,
    // AUDIT fix D7: optional so every existing call site/test (`new SyncEngine(id, cb)`) keeps
    // compiling unchanged -- a caller that doesn't care about the failed-write queue just never
    // gets notified of it, exactly as before this fix existed.
    private onFailedWritesChange?: (list: FailedWriteInfo[]) => void,
    // Phase 2.6: called once per batch with the keys of every record that lost an optimistic-
    // concurrency check. The owner is expected to reload the server copy (so the loser sees the
    // winning data and the engine holds the real versions) instead of conflicting on every retry
    // until a manual page refresh. Optional so existing `new SyncEngine(id, cb)` call sites and
    // tests keep working unchanged.
    private onServerWins?: (keys: string[]) => void,
  ) { }

  /** Snapshot of the current failed-write queue, newest-first -- same shape the UI renders
   *  (SyncIssuesPanel), so a caller can read it directly instead of only reacting to the
   *  onFailedWritesChange callback (useful right after construction, before any write has
   *  failed yet, when the callback hasn't fired at all). */
  getFailedWrites(): FailedWriteInfo[] {
    return Array.from(this.failedOps.entries())
      .map(([key, f]) => ({ key, ...describeOp(f.op), message: f.message, failedAt: f.failedAt, attempts: f.attempts }))
      .sort((a, b) => b.failedAt - a.failedAt);
  }

  private notifyFailedWrites() {
    this.onFailedWritesChange?.(this.getFailedWrites());
  }

  /** Re-enqueues every currently-failed write (or just the given keys) and flushes immediately,
   *  instead of waiting for some unrelated state change to incidentally retry it via scan(). The
   *  "retry visibility" half of AUDIT fix D7 -- the user can see the queue AND act on it, rather
   *  than a failed write only ever being retried silently as a side effect of something else. */
  retryFailedWrites(keys?: string[]): void {
    const targets = keys ?? Array.from(this.failedOps.keys());
    for (const key of targets) {
      const entry = this.failedOps.get(key);
      if (entry) this.pending.set(key, entry.op);
    }
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    void this.flush();
  }

  // -- registration of data that came FROM the database (so it is not written back) -------

  registerDoc(collection: string, id: string, item: unknown, version = 1) {
    const key = docKey(collection, id);
    this.known.set(key, JSON.stringify(item));
    this.versions.set(key, version);
  }
  registerAssetRow(asset: Asset, version = 1) {
    const key = assetKey(asset.id);
    this.known.set(key, JSON.stringify(assetToRow(asset, this.companyId)));
    this.versions.set(key, version);
  }
  registerAssetMeta(asset: Asset, version = 1) {
    const key = docKey(ASSET_META_COLLECTION, asset.id);
    this.known.set(key, JSON.stringify(buildAssetMeta(asset)));
    this.versions.set(key, version);
  }
  // AUDIT fix D1 (scoped to Purchase Orders): mirrors registerAssetRow -- called once at load
  // time with the exact row/version just read from purchase_orders/purchase_order_lines, so the
  // first edit's optimistic-concurrency check compares against the truth, not a default of 1.
  registerPurchaseOrder(po: PurchaseOrder, version = 1) {
    const key = poKey(po.id);
    this.known.set(key, JSON.stringify(po));
    this.versions.set(key, version);
  }
  // AUDIT fix D1 (GRNs and Disposals): same purpose as registerPurchaseOrder, for grns/grn_lines
  // and disposals/disposal_lines respectively.
  registerGrn(grn: Grn, version = 1) {
    const key = grnKey(grn.id);
    this.known.set(key, JSON.stringify(grn));
    this.versions.set(key, version);
  }
  registerDisposal(disposal: Disposal, version = 1) {
    const key = disposalKey(disposal.id);
    this.known.set(key, JSON.stringify(disposal));
    this.versions.set(key, version);
  }

  // -- change detection -------------------------------------------------------------------

  scan(state: AssetState) {
    if (!this.loaded) return;
    const present = new Set<string>();

    for (const c of DOC_COLLECTIONS) {
      const list = ((state as any)[c] as Array<{ id: string }> | undefined) || [];
      for (const item of list) {
        if (!item || !item.id) continue;
        const key = docKey(c, item.id);
        present.add(key);
        if (this.refs.get(key) === item) continue;
        this.refs.set(key, item);
        const json = JSON.stringify(item);
        if (this.known.get(key) !== json) {
          this.enqueue({ kind: 'doc', key, collection: c, id: item.id, data: item, json });
        } else {
          this.pending.delete(key);
        }
      }
    }

    // records removed from state -> delete from the database
    for (const key of Array.from(this.refs.keys())) {
      if (!key.startsWith('d|') || present.has(key)) continue;
      const [, collection, id] = key.split('|');
      this.refs.delete(key);
      if (this.known.has(key)) this.enqueue({ kind: 'docDelete', key, collection, id });
      else this.pending.delete(key);
    }

    // counters (document numbering)
    if (state.counters && this.refs.get(COUNTERS_KEY) !== state.counters) {
      this.refs.set(COUNTERS_KEY, state.counters);
      const json = JSON.stringify(state.counters);
      if (this.known.get(COUNTERS_KEY) !== json) {
        this.enqueue({ kind: 'doc', key: COUNTERS_KEY, collection: COUNTERS_COLLECTION, id: 'main', data: state.counters, json });
      }
    }

    // numbering rules (Settings page prefix/suffix config)
    if (state.numberingRules && this.refs.get(NUMBERING_RULES_KEY) !== state.numberingRules) {
      this.refs.set(NUMBERING_RULES_KEY, state.numberingRules);
      const json = JSON.stringify(state.numberingRules);
      if (this.known.get(NUMBERING_RULES_KEY) !== json) {
        this.enqueue({ kind: 'doc', key: NUMBERING_RULES_KEY, collection: NUMBERING_RULES_COLLECTION, id: 'main', data: state.numberingRules, json });
      }
    }

    // assets (+ their history timeline)
    for (const a of state.assets || []) {
      const key = assetKey(a.id);
      if (this.refs.get(key) === a) continue;
      this.refs.set(key, a);

      const row = assetToRow(a, this.companyId);
      const json = JSON.stringify(row);
      if (this.known.get(key) !== json) {
        if (isUuid(row.id) && isUuid(row.category_id) && isUuid(row.department_id) && isUuid(row.location_id)) {
          this.enqueue({ kind: 'asset', key, id: a.id, row, json });
        } else {
          console.warn('Asset not saved to database: it references a category/location/department that is not in the database.', a);
        }
      }

      const meta = buildAssetMeta(a);
      const mjson = JSON.stringify(meta);
      const mkey = docKey(ASSET_META_COLLECTION, a.id);
      if (this.known.get(mkey) !== mjson) {
        this.enqueue({ kind: 'doc', key: mkey, collection: ASSET_META_COLLECTION, id: a.id, data: meta, json: mjson });
      }
    }

    // AUDIT fix D1 (scoped to Purchase Orders): POs have their own typed tables and their own
    // dedicated RPC (save_purchase_orders, see supabase/27_typed_purchase_orders.sql) -- same
    // "detect change, enqueue, write" shape as the assets loop above, but 'purchaseOrders' no
    // longer appears in DOC_COLLECTIONS so it isn't also picked up by the generic doc loop.
    const poPresent = new Set<string>();
    for (const po of state.purchaseOrders || []) {
      if (!po || !po.id) continue;
      const key = poKey(po.id);
      poPresent.add(key);
      if (this.refs.get(key) === po) continue;
      this.refs.set(key, po);
      const json = JSON.stringify(po);
      if (this.known.get(key) !== json) {
        this.enqueue({ kind: 'po', key, id: po.id, data: po, json });
      } else {
        this.pending.delete(key);
      }
    }
    // POs removed from state -> delete from the database (purchase_order_lines cascades).
    for (const key of Array.from(this.refs.keys())) {
      if (!key.startsWith('po|') || poPresent.has(key)) continue;
      const id = key.slice(3);
      this.refs.delete(key);
      if (this.known.has(key)) this.enqueue({ kind: 'poDelete', key, id });
      else this.pending.delete(key);
    }

    // AUDIT fix D1 (GRNs): same shape as the purchaseOrders loop above -- grns/grn_lines, via
    // save_grns (supabase/28_typed_grns_and_disposals.sql). 'grns' no longer appears in
    // DOC_COLLECTIONS so it isn't also picked up by the generic doc loop.
    const grnPresent = new Set<string>();
    for (const grn of state.grns || []) {
      if (!grn || !grn.id) continue;
      const key = grnKey(grn.id);
      grnPresent.add(key);
      if (this.refs.get(key) === grn) continue;
      this.refs.set(key, grn);
      const json = JSON.stringify(grn);
      if (this.known.get(key) !== json) {
        this.enqueue({ kind: 'grn', key, id: grn.id, data: grn, json });
      } else {
        this.pending.delete(key);
      }
    }
    // GRNs removed from state -> delete from the database (grn_lines cascades).
    for (const key of Array.from(this.refs.keys())) {
      if (!key.startsWith('grn|') || grnPresent.has(key)) continue;
      const id = key.slice(4);
      this.refs.delete(key);
      if (this.known.has(key)) this.enqueue({ kind: 'grnDelete', key, id });
      else this.pending.delete(key);
    }

    // AUDIT fix D1 (Disposals): same shape again -- disposals/disposal_lines, via save_disposals
    // (supabase/28_typed_grns_and_disposals.sql). 'disposals' no longer appears in
    // DOC_COLLECTIONS so it isn't also picked up by the generic doc loop.
    const disposalPresent = new Set<string>();
    for (const disposal of state.disposals || []) {
      if (!disposal || !disposal.id) continue;
      const key = disposalKey(disposal.id);
      disposalPresent.add(key);
      if (this.refs.get(key) === disposal) continue;
      this.refs.set(key, disposal);
      const json = JSON.stringify(disposal);
      if (this.known.get(key) !== json) {
        this.enqueue({ kind: 'disposal', key, id: disposal.id, data: disposal, json });
      } else {
        this.pending.delete(key);
      }
    }
    // Disposals removed from state -> delete from the database (disposal_lines cascades).
    for (const key of Array.from(this.refs.keys())) {
      if (!key.startsWith('dsp|') || disposalPresent.has(key)) continue;
      const id = key.slice(4);
      this.refs.delete(key);
      if (this.known.has(key)) this.enqueue({ kind: 'disposalDelete', key, id });
      else this.pending.delete(key);
    }
  }

  private enqueue(op: Op) {
    this.pending.set(op.key, op);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, DEBOUNCE_MS);
  }

  // -- writing ----------------------------------------------------------------------------

  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.pending.size === 0) return this.chain;
    const ops = Array.from(this.pending.values());
    this.pending.clear();
    // Bug fix (audit finding A2): an exception thrown while sending (network drop, RPC throw) used
    // to be swallowed here, leaving the change neither saved nor visible in the failed-write queue.
    // Now every op in the batch is recorded as failed so SyncIssuesPanel shows it and it can be
    // retried, and the next scan() re-enqueues it.
    this.chain = this.chain.then(() => this.send(ops)).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      recordError('sync', `Unexpected failure while saving: ${message}`, err instanceof Error ? err.stack : undefined);
      for (const op of ops) {
        const existing = this.failedOps.get(op.key);
        this.failedOps.set(op.key, { op, message, failedAt: Date.now(), attempts: (existing?.attempts ?? 0) + 1 });
        if (op.kind === 'docDelete' || op.kind === 'poDelete' || op.kind === 'grnDelete' || op.kind === 'disposalDelete') this.refs.set(op.key, PENDING_DELETE);
        else this.refs.delete(op.key);
      }
      this.onStatus(`Some changes could not be saved to the database: ${message}`);
      this.notifyFailedWrites();
    });
    return this.chain;
  }

  private async send(ops: Op[]) {
    const errors: string[] = [];
    const allConflicts: SaveResult[] = [];
    const conflictKeys = new Set<string>();
    const fail = (list: Op[], message: string, err: unknown) => {
      console.error('Failed to save to database:', message, err);
      // Phase 1.2: show the user a plain-language reason for known database rules (duplicate
      // number, permission, bad value); the raw technical text still goes to the error log below.
      const friendly = friendlyDbMessage(message, err);
      errors.push(friendly);
      // AUDIT fix D7: record it in the shared error log (visible in the SyncIssuesPanel's "App
      // errors" tab, not just the browser console) and add every op in this batch to the
      // failed-write queue, so it shows up as its own row with a Retry button instead of only
      // ever being silently retried as a side effect of some unrelated later state change.
      recordError('sync', message, err instanceof Error ? err.stack : undefined);
      for (const op of list) {
        const existing = this.failedOps.get(op.key);
        this.failedOps.set(op.key, { op, message: friendly, failedAt: Date.now(), attempts: (existing?.attempts ?? 0) + 1 });
      }
      // forget what we saw so the next state change re-detects and retries these records
      for (const op of list) {
        if (op.kind === 'docDelete' || op.kind === 'poDelete' || op.kind === 'grnDelete' || op.kind === 'disposalDelete') this.refs.set(op.key, PENDING_DELETE); // stays in `refs` but absent from state -> delete retried
        else this.refs.delete(op.key);
      }
    };
    // AUDIT fix A7: a conflict is NOT a transient error -- the write genuinely did not apply
    // because the record changed server-side since this client last read it. Forget what we
    // saw (so a fresh edit is retried) but deliberately do NOT advance `known`/`versions`: the
    // client has no idea what the winning write's content was, so it must not guess. The record
    // keeps conflicting on every retry until a page reload re-registers the real current data
    // and version -- which is exactly the point (surface it, don't silently discard either
    // side), per the scope note in supabase/25_optimistic_concurrency.sql.
    const conflict = (op: Op, result: SaveResult) => {
      // DIAGNOSTIC (added while chasing a persistent "N records changed by someone else" report):
      // describeConflicts() only ever shows a count, by design (see its own comment -- the UI
      // deliberately doesn't name records to a user who may not have access to all of them). That
      // makes a *recurring* conflict impossible to pin down from the UI alone. Logging the
      // collection/id and the version this client expected vs. what the server says is now
      // current, every time, means the next occurrence can be diagnosed from the browser console
      // without guessing. Safe to leave in permanently -- it's a console.warn, not user-visible.
      const idOf = (o: Op) => ('id' in o ? o.id : '(unknown)');
      const conflictMessage =
        `[SyncEngine] Conflict saving ${op.kind} ${idOf(op)} (key=${op.key}): ` +
        `client expected version ${this.versions.get(op.key) ?? '(none -- treated as new)'}, ` +
        `server reports ${result.serverVersion == null ? 'record deleted' : `version ${result.serverVersion}`}.`;
      console.warn(conflictMessage);
      // AUDIT fix D7: a conflict is NOT added to the failed-write queue (retrying it with the
      // same content would just conflict again -- per the comment above, the only real fix is a
      // reload), but it's still an error worth having in the shared log for "error tracking"
      // purposes, e.g. to see how often a given record keeps colliding.
      recordError('sync: conflict', conflictMessage);
      allConflicts.push(result);
      conflictKeys.add(op.key);
      this.refs.delete(op.key);
    };

    // 1. assets -- versioned upsert via the save_assets() RPC (AUDIT fix A7).
    const assetOps = ops.filter((o): o is Extract<Op, { kind: 'asset' }> => o.kind === 'asset');
    for (let i = 0; i < assetOps.length; i += CHUNK) {
      const part = assetOps.slice(i, i + CHUNK);
      // Read `this.versions` NOW, not whatever was true when this op was enqueued -- see the bug-
      // fix comment on the Op type above. `this.chain` guarantees no earlier send() for this key
      // is still in flight at this point, so this is always the real, current expectation.
      const { data, error } = await supabase.rpc('save_assets', {
        p_company_id: this.companyId,
        p_assets: part.map(o => ({ id: o.id, data: o.row, expectedVersion: this.versions.get(o.key) ?? null })),
      });
      if (error) { fail(part, `assets: ${error.message}`, error); continue; }
      const byId = new Map<string, any>((data || []).map((r: any) => [r.id, r]));
      for (const op of part) {
        const r = byId.get(op.id);
        if (!r) { fail([op], `assets: no result returned for ${op.id}`, null); continue; }
        if (r.ok) { this.known.set(op.key, op.json); this.versions.set(op.key, r.version); this.failedOps.delete(op.key); }
        else conflict(op, { key: op.key, ok: false, conflict: !!r.conflict, serverVersion: r.serverVersion, error: r.error });
      }
    }

    // 2. documents -- versioned upsert via the save_app_records() RPC (AUDIT fix A7).
    const docOps = ops.filter((o): o is Extract<Op, { kind: 'doc' }> => o.kind === 'doc');
    for (let i = 0; i < docOps.length; i += CHUNK) {
      const part = docOps.slice(i, i + CHUNK);
      // Same reason as save_assets above: read `this.versions` fresh, right before the call.
      const { data, error } = await supabase.rpc('save_app_records', {
        p_company_id: this.companyId,
        p_records: part.map(o => ({ collection: o.collection, id: o.id, data: o.data, expectedVersion: this.versions.get(o.key) ?? null })),
      });
      if (error) { fail(part, `${error.message}`, error); continue; }
      const byKey = new Map<string, any>((data || []).map((r: any) => [docKey(r.collection, r.id), r]));
      for (const op of part) {
        const r = byKey.get(op.key);
        if (!r) { fail([op], `no result returned for ${op.collection}/${op.id}`, null); continue; }
        if (r.ok) { this.known.set(op.key, op.json); this.versions.set(op.key, r.version); this.failedOps.delete(op.key); }
        else if (r.conflict) conflict(op, { key: op.key, ok: false, conflict: true, serverVersion: r.serverVersion });
        else fail([op], r.error || `${op.collection}/${op.id}: save rejected`, r);
      }
    }

    // 3. purchase orders -- versioned upsert via the save_purchase_orders() RPC (AUDIT fix D1,
    // scoped to Purchase Orders). Same "read this.versions fresh right before the call" pattern
    // as assets/documents above, for the same reason (see the bug-fix comment on the Op type).
    const poOps = ops.filter((o): o is Extract<Op, { kind: 'po' }> => o.kind === 'po');
    for (let i = 0; i < poOps.length; i += CHUNK) {
      const part = poOps.slice(i, i + CHUNK);
      const { data, error } = await supabase.rpc('save_purchase_orders', {
        p_company_id: this.companyId,
        p_pos: part.map(o => ({ id: o.id, data: o.data, expectedVersion: this.versions.get(o.key) ?? null })),
      });
      if (error) { fail(part, `purchase orders: ${error.message}`, error); continue; }
      const byId = new Map<string, any>((data || []).map((r: any) => [r.id, r]));
      for (const op of part) {
        const r = byId.get(op.id);
        if (!r) { fail([op], `purchase orders: no result returned for ${op.id}`, null); continue; }
        if (r.ok) { this.known.set(op.key, op.json); this.versions.set(op.key, r.version); this.failedOps.delete(op.key); }
        else conflict(op, { key: op.key, ok: false, conflict: !!r.conflict, serverVersion: r.serverVersion, error: r.error });
      }
    }

    // 4. purchase order deletions -- plain delete; purchase_order_lines cascades via its own FK.
    // Same "not version-checked" reasoning as the generic doc deletions below.
    const poDelOps = ops.filter((o): o is Extract<Op, { kind: 'poDelete' }> => o.kind === 'poDelete');
    for (let i = 0; i < poDelOps.length; i += CHUNK) {
      const part = poDelOps.slice(i, i + CHUNK);
      const { error } = await supabase.from('purchase_orders').delete()
        .eq('company_id', this.companyId).in('id', part.map(o => o.id));
      if (error) fail(part, `${error.message}`, error);
      else part.forEach(o => { this.known.delete(o.key); this.versions.delete(o.key); this.failedOps.delete(o.key); });
    }

    // 5. GRNs -- versioned upsert via the save_grns() RPC (AUDIT fix D1).
    const grnOps = ops.filter((o): o is Extract<Op, { kind: 'grn' }> => o.kind === 'grn');
    for (let i = 0; i < grnOps.length; i += CHUNK) {
      const part = grnOps.slice(i, i + CHUNK);
      const { data, error } = await supabase.rpc('save_grns', {
        p_company_id: this.companyId,
        // `depreciation` on a line is a form-time choice already baked into the created assets;
        // it is not a column, so it is not sent to the typed RPC.
        p_grns: part.map(o => ({ id: o.id, data: o.data && Array.isArray(o.data.lines) ? { ...o.data, lines: o.data.lines.map(({ depreciation: _d, ...rest }: any) => rest) } : o.data, expectedVersion: this.versions.get(o.key) ?? null })),
      });
      if (error) { fail(part, `grns: ${error.message}`, error); continue; }
      const byId = new Map<string, any>((data || []).map((r: any) => [r.id, r]));
      for (const op of part) {
        const r = byId.get(op.id);
        if (!r) { fail([op], `grns: no result returned for ${op.id}`, null); continue; }
        if (r.ok) { this.known.set(op.key, op.json); this.versions.set(op.key, r.version); this.failedOps.delete(op.key); }
        else conflict(op, { key: op.key, ok: false, conflict: !!r.conflict, serverVersion: r.serverVersion, error: r.error });
      }
    }

    // 6. GRN deletions -- plain delete; grn_lines cascades via its own FK.
    const grnDelOps = ops.filter((o): o is Extract<Op, { kind: 'grnDelete' }> => o.kind === 'grnDelete');
    for (let i = 0; i < grnDelOps.length; i += CHUNK) {
      const part = grnDelOps.slice(i, i + CHUNK);
      const { error } = await supabase.from('grns').delete()
        .eq('company_id', this.companyId).in('id', part.map(o => o.id));
      if (error) fail(part, `${error.message}`, error);
      else part.forEach(o => { this.known.delete(o.key); this.versions.delete(o.key); this.failedOps.delete(o.key); });
    }

    // 7. Disposals -- versioned upsert via the save_disposals() RPC (AUDIT fix D1).
    const disposalOps = ops.filter((o): o is Extract<Op, { kind: 'disposal' }> => o.kind === 'disposal');
    for (let i = 0; i < disposalOps.length; i += CHUNK) {
      const part = disposalOps.slice(i, i + CHUNK);
      const { data, error } = await supabase.rpc('save_disposals', {
        p_company_id: this.companyId,
        p_disposals: part.map(o => ({ id: o.id, data: o.data, expectedVersion: this.versions.get(o.key) ?? null })),
      });
      if (error) { fail(part, `disposals: ${error.message}`, error); continue; }
      const byId = new Map<string, any>((data || []).map((r: any) => [r.id, r]));
      for (const op of part) {
        const r = byId.get(op.id);
        if (!r) { fail([op], `disposals: no result returned for ${op.id}`, null); continue; }
        if (r.ok) { this.known.set(op.key, op.json); this.versions.set(op.key, r.version); this.failedOps.delete(op.key); }
        else conflict(op, { key: op.key, ok: false, conflict: !!r.conflict, serverVersion: r.serverVersion, error: r.error });
      }
    }

    // 8. Disposal deletions -- plain delete; disposal_lines cascades via its own FK.
    const disposalDelOps = ops.filter((o): o is Extract<Op, { kind: 'disposalDelete' }> => o.kind === 'disposalDelete');
    for (let i = 0; i < disposalDelOps.length; i += CHUNK) {
      const part = disposalDelOps.slice(i, i + CHUNK);
      const { error } = await supabase.from('disposals').delete()
        .eq('company_id', this.companyId).in('id', part.map(o => o.id));
      if (error) fail(part, `${error.message}`, error);
      else part.forEach(o => { this.known.delete(o.key); this.versions.delete(o.key); this.failedOps.delete(o.key); });
    }

    // 9. deletions -- unchanged; see the scope note in supabase/25_optimistic_concurrency.sql
    // for why delete races are not covered by this fix.
    const delOps = ops.filter((o): o is Extract<Op, { kind: 'docDelete' }> => o.kind === 'docDelete');
    const byCollection = new Map<string, Array<Extract<Op, { kind: 'docDelete' }>>>();
    delOps.forEach(o => byCollection.set(o.collection, [...(byCollection.get(o.collection) || []), o]));
    for (const [collection, list] of byCollection) {
      for (let i = 0; i < list.length; i += CHUNK) {
        const part = list.slice(i, i + CHUNK);
        const { error } = await supabase.from('app_records').delete()
          .eq('company_id', this.companyId).eq('collection', collection).in('id', part.map(o => o.id));
        if (error) fail(part, `${error.message}`, error);
        else part.forEach(o => { this.known.delete(o.key); this.versions.delete(o.key); this.failedOps.delete(o.key); });
      }
    }

    const { conflicted } = partitionSaveResults(allConflicts);
    const messages = [
      ...(errors.length ? [`Some changes could not be saved to the database: ${errors[0]}`] : []),
      ...(conflicted.length ? [describeConflicts(conflicted, !!this.onServerWins) as string] : []),
    ];
    this.onStatus(messages.length ? messages.join(' ') : null);
    // Phase 2.6: hand the losing keys to the owner so it can load the winning copy.
    if (conflictKeys.size > 0) this.onServerWins?.(Array.from(conflictKeys));
    // AUDIT fix D7: one notification per batch (not per op) covers every failedOps add/delete
    // this send() call made, whether triggered by an explicit retryFailedWrites() or an ordinary
    // scan()-detected change.
    this.notifyFailedWrites();
  }
}
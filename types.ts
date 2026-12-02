// ---------------------------------------------------------------------------
// Identity & access
// ---------------------------------------------------------------------------

/**
 * The four personas the brief calls for. Screens and the DOA matrix key off
 * this enum; Employee is the default persona for anyone without elevated
 * access (they still see their own assigned assets and can raise requests).
 */
export enum UserRole {
  SUPERADMIN = 'Superadmin',
  ADMIN = 'Admin',
  MANAGEMENT = 'Management',
  EMPLOYEE = 'Employee',
  AUDITOR = 'Auditor',
}

/** The signed-in session user. Most people also have an Employee master record. */
export interface User {
  id: string;
  name: string;
  role: UserRole;
  customRoleId?: string;
  employeeId?: string;
  /** True when this account must set its own password before using the app — e.g. it was
   *  created with a system-generated temporary password. See AUDIT fix BUG-02. */
  mustChangePassword?: boolean;
  /** True when this account has at least one verified TOTP factor enrolled with Supabase Auth.
   *  Drives both the mandatory-MFA gate for Superadmin/Admin and the voluntary setup entry other
   *  roles see in the header. See lib/mfa.ts and AUDIT backlog item "MFA". */
  mfaEnrolled?: boolean;
}

/**
 * One access-control module per real page a custom role can be scoped to (see
 * components/layout/nav.ts's PAGE_PERMISSION_MODULE for the page <-> module mapping). This
 * replaced an earlier, much coarser set of 7 "section-level" modules (e.g. a single "movement"
 * toggle covering both Transfers and Gate Passes) that gave admins almost no real control over
 * what a custom role could actually touch. Dashboard, Tag/QR Lookup, Employees & Users, User
 * Management, Company Management and Custom Roles itself are intentionally NOT modules here —
 * those stay governed purely by the account's base UserRole (see PAGE_ROLES in nav.ts).
 */
export const PERMISSION_MODULES = [
  'assets', 'categories', 'projects',
  'requisitions', 'purchaseOrders', 'grns',
  'transfers', 'gatePasses',
  'amc', 'serviceTickets', 'replacements', 'disposals',
  'audits', 'doa', 'budgets',
  'masters', 'masterUploads', 'activity',
  // AUDIT fix C9 ("insurance details and claims").
  'insuranceClaims',
  // AUDIT fix C9 ("impairment and revaluation").
  'assetRevaluations',
  // AUDIT fix C9 ("consumables and low-value items").
  'consumables',
] as const;
// AUDIT fix C9 ("meter or usage readings"): deliberately has NO entry in PERMISSION_MODULES
// above, nor a nav.ts page of its own -- it is Asset Register functionality (a new drawer
// section plus edit-form fields), gated the exact same way Component tracking and the
// Attachments & Photos slice already are: by the existing 'assets' module's own edit
// permission, not a brand-new module. See pages/AssetRegister.tsx's recordMeterReading call site.
//
// AUDIT fix C9 ("preventive maintenance without AMC"): same reasoning, same gate -- see
// pages/AssetRegister.tsx's schedulePmMaintenance/recordPmVisit call sites.

export type PermissionModule = typeof PERMISSION_MODULES[number];

export type Permissions = Record<PermissionModule, { view: boolean; edit: boolean }>;

export interface CustomRole {
  id: string;
  name: string;
  description: string;
  permissions: Permissions;
}

export interface Company {
  id: string;
  name: string;
  code: string;
  displayId?: string;
  logoUrl?: string;
  // AUDIT fix C8 ("Notifications are in-app only"): per-company opt-in for the email/WhatsApp
  // expiry-alert digest. Off by default -- see supabase/31_notification_alerts.sql.
  alertEmailEnabled?: boolean;
  alertWhatsappEnabled?: boolean;
  alertWhatsappNumbers?: string[];
  // AUDIT fix D8 (Code Review and Change Report, Phase 3): "Fixed financial-year rule (Low).
  // fiscalYear assumes an April start. Fix: company-level fiscal calendar setting." 1-12
  // (1 = January). Undefined is treated as 4 (April) everywhere this is read -- see
  // lib/format.ts's DEFAULT_FISCAL_YEAR_START_MONTH -- so a company that never visits
  // Settings > Fiscal Year keeps exactly the behaviour every FY label and locked depreciation
  // period already has on disk today. See supabase/34_company_fiscal_calendar.sql.
  fiscalYearStartMonth?: number;
}

// ---------------------------------------------------------------------------
// Organisation masters
// ---------------------------------------------------------------------------

export enum EmployeeStatus {
  Active = 'Active',
  OnLeave = 'On Leave',
  Exited = 'Exited',
}

export interface Employee {
  id: string;
  code: string;
  name: string;
  email: string;
  phone?: string;
  designation: string;
  grade: string;
  departmentId: string;
  locationId: string;
  reportsTo?: string;
  role: UserRole;
  customRoleId?: string;
  status: EmployeeStatus;
  joinedOn: string;
  // Who to contact if something happens to this employee on the job -- optional, filled in as
  // HR collects it rather than required up front.
  emergencyContactName?: string;
  emergencyContactPhone?: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  costCenter: string;
  headEmployeeId?: string;
}

export enum LocationType {
  HeadOffice = 'Head Office',
  Branch = 'Branch',
  Warehouse = 'Warehouse / Store',
  Plant = 'Plant',
  ClientSite = 'Client Site',
  Remote = 'Remote / WFH',
}

export interface AssetLocation {
  id: string;
  code: string;
  name: string;
  type: LocationType;
  parentId?: string;
  address: string;
  city: string;
  state: string;
  /** Phase 3.8: two-digit GST state code ("27" = Maharashtra). Preferred over the free-text
   *  `state` when working out the place of supply. Set by supabase/47_gst_state_codes.sql. */
  gstStateCode?: string;
}

export enum VendorStatus {
  Active = 'Active',
  Blacklisted = 'Blacklisted',
  Inactive = 'Inactive',
}

export interface Vendor {
  id: string;
  code: string;
  name: string;
  gstin: string;
  contactPerson: string;
  email: string;
  phone: string;
  address: string;
  /** AUDIT fix B2: the vendor's GST place-of-supply state, used to decide whether a PO against
   *  them is intra-state (CGST+SGST) or inter-state (IGST) by comparing it to the delivery
   *  location's own state. Optional so a vendor set up before this fix still loads -- place-of-
   *  supply logic treats a missing state as "unknown" and falls back to intra-state/no-split
   *  rather than guessing, see lib/gst.ts's isInterState. */
  state?: string;
  services: string[];
  isAmcPartner: boolean;
  rating: number;
  status: VendorStatus;
  // Payment details, used when settling POs/AMC invoices against this vendor. All optional --
  // most vendors are set up long before anyone has the bank slip in hand.
  bankAccountName?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
}

// ---------------------------------------------------------------------------
// Tax Code Master (Settings page) -- AUDIT fix B2
// ---------------------------------------------------------------------------

/**
 * A row in the GST tax code master: one HSN/SAC-coded rate, with whether its tax is eligible to
 * be claimed as an Input Tax Credit. Replaces the previous hard-coded 18% flat rate on every PO
 * line. An ineligible code's tax portion is NOT a recoverable receivable -- it has to be
 * capitalised into the acquired asset's cost instead (see AUDIT fix B1's `ineligibleTax` cost
 * component, which this feeds on a GRN -- lib/gst.ts is the glue between the two).
 */
export interface TaxCode {
  id: string;
  code: string;
  description: string;
  hsnSac: string;
  ratePercent: number;
  /** False for tax that can never be claimed as Input Tax Credit (e.g. motor vehicles, employee
   *  welfare items blocked under Section 17(5) of the CGST Act) -- its amount is capitalised into
   *  the asset's cost rather than treated as recoverable. */
  itcEligible: boolean;
  /** At most one tax code should have this set at a time -- convertRequisitionToPo uses it to
   *  pick a rate automatically when converting a Requisition (which has no per-line tax code of
   *  its own) into a PO, since that conversion has no form step of its own to ask the user. */
  isDefault: boolean;
  active: boolean;
}

// ---------------------------------------------------------------------------
// Asset masters: categories, variants, components
// ---------------------------------------------------------------------------

export enum DepreciationMethod {
  SLM = 'Straight Line (SLM)',
  WDV = 'Written Down Value (WDV)',
  None = 'Not Depreciated',
}

// ---------------------------------------------------------------------------
// Numbering / prefix-suffix rules (Settings page)
// ---------------------------------------------------------------------------

/** Every ID-like code in the app that an admin can attach an auto prefix/suffix to. */
export type NumberingEntityKind = 'assetTag' | 'employee' | 'category' | 'location' | 'department' | 'vendor';

export interface NumberingRule {
  /** Text stuck on the front of whatever the user types, e.g. "EMP-". */
  prefix: string;
  /** Text stuck on the end, e.g. "-HQ". */
  suffix: string;
  /** If >0 and the user's input is purely numeric, it is zero-padded to this many digits. 0 = no padding. */
  padDigits: number;
}

export type NumberingRules = Record<NumberingEntityKind, NumberingRule>;

// ---------------------------------------------------------------------------
// Depreciation Rate Master (Settings page) — centrally managed rates that can
// override whatever is stored on an individual category/asset when the Reports
// page calculates depreciation, so updating one row retroactively re-prices
// every asset in that category instead of requiring each asset to be re-saved.
// ---------------------------------------------------------------------------

/** Which statutory basis a Depreciation Rate Master row applies to. Companies Act rates are the
 *  ones that drive the book Net Book Value shown everywhere in the app (Asset Register, Dashboard,
 *  Disposals, Reports); Income Tax rates are a second, parallel set kept purely for the Reports
 *  page's Income Tax NBV column (same SLM/WDV calculation engine, just a separate figure) --
 *  this does NOT implement actual Income Tax Act block-of-assets rules (rate slabs, the 180-day
 *  half-year rule, block additions/deletions), which is a materially different calculation. */
export enum DepreciationRateType {
  CompaniesAct = 'CompaniesAct',
  IncomeTax = 'IncomeTax',
}

/** Depreciation settings chosen for one asset on its creation form. */
export interface DepreciationInput {
  method: DepreciationMethod;
  usefulLifeYears: number;
  salvageValuePct: number;
}

export interface DepreciationRateRule {
  id: string;
  categoryId: string;
  rateType: DepreciationRateType;
  method: DepreciationMethod;
  usefulLifeYears: number;
  salvageValuePct: number;
  /** AUDIT fix B5: the date this rate took effect. Saving the Settings page's Depreciation Rate
   *  Master form no longer overwrites the one row a category had — it creates a new row effective
   *  from today, leaving every earlier row (and every closed period computed against it) alone.
   *  lib/depreciation.ts's findDepreciationOverride picks whichever row was effective as of the
   *  date being computed, which is exactly what stops "editing the master re-prices closed
   *  years" (the bug this field exists to fix) — a report for a past date keeps using the rate
   *  that applied back then, however many times the master has been edited since. A row saved
   *  before this fix has no effectiveFrom of its own; treat it as having applied from the
   *  beginning of time (always eligible), matching its old all-the-time behaviour. */
  effectiveFrom?: string;
  /** AUDIT fix B5: an explicit statutory WDV rate (e.g. 15% under Schedule II for plant &
   *  machinery, 40% for computers), used directly instead of the rate computeDepreciation would
   *  otherwise derive from cost/salvage/life. Ignored for SLM. Leave unset to keep the derived
   *  rate — this does not by itself implement the Income Tax Act's block-of-assets rules (rate
   *  slabs, the 180-day half-year rule, block additions/deletions); it only lets a real statutory
   *  percentage be entered and used verbatim where that's all that's needed. */
  wdvRatePercent?: number;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Depreciation Run / Ledger -- AUDIT fix B5
// ---------------------------------------------------------------------------

/** How often a depreciation run posts charges: once a year (the Indian financial year, Apr-Mar)
 *  or once a month. */
export type DepreciationPeriodType = 'Monthly' | 'Yearly';

/**
 * One row = one period that has been run and LOCKED. Its mere existence in this table (loaded
 * from the database, never constructed client-side except as the return value of a successful
 * run) is what "locked" means — there is deliberately no "Open" status and no way to unlock one
 * through the app: public.run_depreciation_period (SECURITY DEFINER) refuses to run a period
 * that already has a row here, and nothing in the app issues an UPDATE or DELETE against this
 * table at all. See supabase/23_depreciation_run.sql.
 */
export interface DepreciationPeriod {
  id: string;
  rateType: DepreciationRateType;
  periodType: DepreciationPeriodType;
  /** Human label: a financial year like "2025-26" for a Yearly run, or "2025-04" for a Monthly
   *  one. Unique per company + rateType — this is what a second run attempt for the same period
   *  collides against. */
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  lockedAt: string;
  lockedBy: string;
}

/** One row per asset actually charged in a locked period (an asset not yet capitalised by the
 *  period's end, or already fully depreciated with nothing left to charge, has no row). Once its
 *  parent DepreciationPeriod exists, this row is immutable — the same RLS/RPC design as the
 *  period itself. */
export interface DepreciationLedgerEntry {
  id: string;
  periodId: string;
  assetId: string;
  method: DepreciationMethod;
  openingValue: number;
  charge: number;
  closingValue: number;
}

export interface AssetCategory {
  id: string;
  code: string;
  name: string;
  parentId?: string;
  description: string;
  depreciationMethod: DepreciationMethod;
  usefulLifeYears: number;
  salvageValuePct: number;
  capitalizationThreshold: number;
  requiresAmc: boolean;
  requiresSerialNumber: boolean;
  trackComponents: boolean;
  active: boolean;
  // AUDIT fix B11 ("No accounting integration ... No GL account mapping per category"): the
  // ledger account codes a locked depreciation period's journal export (lib/glJournal.ts) posts
  // this category's charge against. All optional and blank by default -- a category with no
  // mapping set just doesn't appear in the export (see buildDepreciationJournal's
  // `unmappedCategories`), rather than the export failing outright.
  glAssetAccount?: string;
  glDepreciationExpenseAccount?: string;
  glAccumulatedDepreciationAccount?: string;
}

export interface Specification {
  label: string;
  value: string;
}

/** A purchasable model/configuration under a category (e.g. "ThinkPad T14 / i7 / 16GB"). */
export interface AssetVariant {
  id: string;
  categoryId: string;
  code: string;
  name: string;
  manufacturer: string;
  modelNumber: string;
  specifications: Specification[];
  standardCost: number;
  warrantyMonths: number;
  uom: string;
  active: boolean;
}

export enum ComponentStatus {
  Installed = 'Installed',
  Removed = 'Removed',
  Faulty = 'Faulty',
  Replaced = 'Replaced',
}

/** A sub-part fitted into an asset (RAM, SSD, battery, tyre, compressor...). */
export interface AssetComponent {
  id: string;
  assetId: string;
  name: string;
  partNumber?: string;
  serialNumber?: string;
  categoryId?: string;
  cost: number;
  installedOn: string;
  removedOn?: string;
  status: ComponentStatus;
  warrantyExpiry?: string;
  replacedByComponentId?: string;
  source: 'Purchase' | 'Repair' | 'Transfer' | 'Manual';
  remarks?: string;
}

// AUDIT fix C9 ("Missing lifecycle capabilities" -- Attachments & Photos slice): a file or photo
// attached to an asset, stored in the 'asset-attachments' Supabase Storage bucket (see
// supabase/32_asset_attachments.sql). Loaded per-asset from the asset_attachments table, not kept
// on the Asset object itself -- same reasoning as components (AssetComponent above).
export interface AssetAttachment {
  id: string;
  assetId: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'photo' | 'document';
  caption?: string;
  uploadedByName?: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// The asset itself
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Inventory: goods received on a GRN wait here, NOT in the Asset Register, until they are assigned
// to an employee or a department. Assignment is what turns a unit into an asset (capitalised,
// depreciating from the assignment date). See lib/inventory.ts.
// ---------------------------------------------------------------------------
export enum InventoryStatus {
  InInventory = 'In Inventory',
  Assigned = 'Assigned',
}

export type CustodyAckStatus = 'Pending' | 'Signed' | 'Declined' | 'Withdrawn';

/** An employee's acknowledgement that an asset is in their custody, with their e-signature. */
export interface CustodyAck {
  id: string;
  ackNo: string;
  assetId: string;
  /** Snapshots, so the record still reads correctly if the asset or person is later renamed. */
  assetTag: string;
  assetName: string;
  serialNumber?: string;
  conditionAtHandover?: string;
  employeeId: string;
  employeeName: string;
  /** Why it was asked for: 'Assigned', 'Transferred', 'Periodic check', 'Requested'. */
  reason: string;
  refNo?: string;
  statement: string;
  status: CustodyAckStatus;
  requestedOn: string;
  requestedBy: string;
  signedOn?: string;
  typedName?: string;
  /** PNG data URL of the drawn signature. */
  signatureData?: string;
  /** SHA-256 over the signed content; lets anyone check the record has not been altered. */
  signatureHash?: string;
  remarks?: string;
  declinedReason?: string;
  withdrawnReason?: string;
}

export interface InventoryItem {
  id: string;
  /** Issued at GRN time from the asset-tag series and kept unchanged when the unit becomes an asset. */
  itemTag: string;
  name: string;
  categoryId: string;
  variantId?: string;
  serialNumber: string;
  vendorId?: string;
  poNo?: string;
  grnNo: string;
  grnId: string;
  invoiceNo?: string;
  /** Where the goods physically are (the GRN's receiving location). */
  locationId: string;
  /** The department named on the GRN; the assignment may choose a different one. */
  departmentId: string;
  receivedOn: string;
  /** Final per-unit cost (price plus allocated freight/duty/etc.). Becomes the asset's purchase cost. */
  purchaseCost: number;
  costBreakdown?: AssetCostBreakdown;
  usefulLifeYears: number;
  salvageValuePct: number;
  depreciationMethod: DepreciationMethod;
  status: InventoryStatus;
  /** Set once assigned. */
  assetId?: string;
  assignedOn?: string;
  assignedToEmployeeId?: string;
  assignedToDepartmentId?: string;
  /** Set when this record was created by moving an existing In-Store asset into Inventory. That asset
   *  is archived (not deleted) and restored, with its original id/history, when the unit is assigned. */
  legacyAssetId?: string;
}

export enum AssetStatus {
  InStore = 'In Store',
  InUse = 'In Use',
  UnderRepair = 'Under Repair',
  InTransit = 'In Transit',
  IssuedOut = 'Issued Out',
  AwaitingDisposal = 'Awaiting Disposal',
  Sold = 'Sold',
  Scrapped = 'Scrapped',
  WrittenOff = 'Written Off',
  Lost = 'Lost / Stolen',
  Retired = 'Retired',
  // AUDIT fix C9 ("leased-in and loaned-out assets"): distinct from the generic IssuedOut every
  // other Gate Pass purpose (repair/demo/WFH/inter-branch) already uses, so an asset loaned to a
  // third party is visibly distinguishable in the register, in filters, and in reports from one
  // merely out for repair or on a WFH gate pass. Set by issueGatePass when the pass's purpose is
  // GatePassPurpose.Loan (store/AssetStore.tsx); cleared back to InUse/InStore by returnGatePass,
  // exactly like any other Returnable gate pass.
  OnLoan = 'On Loan',
  // AUDIT fix C9 ("asset split or merge"): set on the ORIGINAL asset once splitAsset divides it
  // into two or more new child assets (see Asset.splitIntoAssetIds below) -- the original record
  // stops representing a single physical unit at that point, so (like Retired) it drops out of
  // LIVE_ASSET_STATUSES below and is no longer auditable/depreciated in its own right; its cost
  // now lives on the children instead.
  Split = 'Split',
  // AUDIT fix C9 ("asset split or merge"): set on each SOURCE asset once mergeAssets combines it
  // and at least one other asset into a new single asset (see Asset.mergedIntoAssetId below) --
  // same reasoning as Split above, just the other direction.
  Merged = 'Merged',
}

export const LIVE_ASSET_STATUSES: AssetStatus[] = [
  AssetStatus.InStore,
  AssetStatus.InUse,
  AssetStatus.UnderRepair,
  AssetStatus.InTransit,
  AssetStatus.IssuedOut,
  AssetStatus.AwaitingDisposal,
  AssetStatus.OnLoan,
];

export enum AssetCondition {
  New = 'New',
  Good = 'Good',
  Fair = 'Fair',
  Poor = 'Poor',
  Unserviceable = 'Unserviceable',
}

export enum Criticality {
  High = 'High',
  Medium = 'Medium',
  Low = 'Low',
}

export enum AssetEventType {
  Created = 'Created',
  Received = 'Received',
  Assigned = 'Assigned',
  Transferred = 'Transferred',
  Returned = 'Returned',
  RepairRaised = 'Repair Raised',
  RepairCompleted = 'Repair Completed',
  ComponentAdded = 'Component Added',
  ComponentRemoved = 'Component Removed',
  AmcLinked = 'AMC Linked',
  GatePassIssued = 'Gate Pass Issued',
  GatePassReturned = 'Gate Pass Returned',
  Replaced = 'Replaced',
  Disposed = 'Disposed',
  Verified = 'Verified',
  Updated = 'Updated',
  /** AUDIT fix B10: a change to a locked financial field (cost, capitalisation date, useful
   *  life, salvage %, depreciation method, cost breakdown) -- distinct from the generic
   *  `Updated` event so the before/after values this carries are easy to find in the timeline. */
  FinancialFieldsChanged = 'Financial Fields Changed',
  /** AUDIT fix B12: the Approved/Rejected decision on a service ticket's queued capital-upgrade
   *  classification (see decideCapitalUpgrade in store/AssetStore.tsx) -- distinct from
   *  RepairCompleted (raised when the ticket closes, before this decision exists) and from the
   *  generic FinancialFieldsChanged (this is a cost ADDITION from a repair, not an edit to an
   *  existing field's value). */
  CapitalUpgradeDecided = 'Capital Upgrade Decided',
  // AUDIT fix C9 (Code Review and Change Report, Phase 3): "Missing lifecycle capabilities ...
  // insurance details and claims ... Fix: build in the priority order given in section 5." This
  // is the first capability in that order (after Attachments & Photos, shipped earlier). See
  // lib/insuranceClaims.ts and store/AssetStore.tsx's fileInsuranceClaim/
  // updateInsuranceClaimStatus for the full writeup and disclosed scope.
  InsuranceClaimFiled = 'Insurance Claim Filed',
  InsuranceClaimStatusChanged = 'Insurance Claim Status Changed',
  // AUDIT fix C9 ("impairment and revaluation"): logged once, when an approved
  // AssetRevaluation is actually applied (see store/AssetStore.tsx's applyAssetRevaluation) --
  // not at request or approval time, the same "log the actual event, not the paperwork around
  // it" convention completeDisposal's AssetEventType.Disposed already follows.
  AssetValueAdjusted = 'Asset Value Adjusted',
  // AUDIT fix C9 ("meter or usage readings"): logged every time a reading is recorded, so the
  // asset's own Timeline shows usage history alongside everything else, not just the dedicated
  // Usage section -- see store/AssetStore.tsx's recordMeterReading.
  MeterReadingRecorded = 'Meter Reading Recorded',
  // AUDIT fix C9 ("preventive maintenance without AMC"): logged when the schedule itself is set,
  // changed or cleared, and separately when a visit against it is completed -- see
  // store/AssetStore.tsx's schedulePmMaintenance/recordPmVisit.
  PmScheduleUpdated = 'Preventive Maintenance Schedule Updated',
  PmVisitRecorded = 'Preventive Maintenance Completed',
  // AUDIT fix C9 ("asset split or merge"): AssetSplit is logged on the original asset (and,
  // identically, on each new child via the generic Created event -- see store/AssetStore.tsx's
  // splitAsset); AssetMerged is logged on each source asset (the new merged asset itself also
  // gets a Created event, same convention). Kept distinct from Created/Updated so a split or
  // merge is easy to spot in an asset's own Timeline rather than reading like an ordinary edit.
  AssetSplit = 'Asset Split',
  AssetMerged = 'Asset Merged',
  // AUDIT fix C9 ("reservation or check-out"): logged on the asset for every stage of a
  // reservation's life -- see store/AssetStore.tsx's reserveAsset/checkOutReservation/
  // checkInReservation/cancelReservation.
  AssetReserved = 'Asset Reserved',
  AssetCheckedOut = 'Asset Checked Out',
  AssetCheckedIn = 'Asset Checked In',
  ReservationCancelled = 'Reservation Cancelled',
}

export interface AssetEvent {
  id: string;
  date: string;
  type: AssetEventType;
  title: string;
  detail: string;
  actor: string;
  refNo?: string;
}

/**
 * Incidental acquisition costs beyond the bare unit price that accounting standards require to
 * be capitalised into an asset's cost rather than expensed: freight/carriage to bring the asset
 * to its location, installation/commissioning, customs duty, any other directly-attributable
 * cost, and GST or other input tax that cannot be claimed as an input tax credit (so it sticks
 * to the asset instead of being a recoverable receivable). See AUDIT fix B1.
 */
export interface CostComponents {
  freight: number;
  installation: number;
  duty: number;
  other: number;
  ineligibleTax: number;
}

export const emptyCostComponents = (): CostComponents => ({
  freight: 0,
  installation: 0,
  duty: 0,
  other: 0,
  ineligibleTax: 0,
});

/** The full breakdown behind one asset's `purchaseCost`: its base (ex-incidental) unit price,
 *  plus its allocated share of every GRN-level cost component. `baseCost` plus every field in
 *  `CostComponents` sums to `purchaseCost` on the asset that carries this. See AUDIT fix B1 and
 *  `lib/costAllocation.ts`, which computes this allocation. */
export interface AssetCostBreakdown extends CostComponents {
  baseCost: number;
  /** Phase 3.7: GST credit (Input Tax Credit) claimed on this asset when it was received. Absent
   *  means "not recorded", which is different from 0 ("no credit was claimed"). Needed to work out
   *  the reversal when the asset is sold or written off within five years (CGST Act s.18(6),
   *  Rule 44). Stored with the cost breakdown, so no extra database column is involved. */
  itcAvailed?: number;
  itcAvailedOn?: string;
}

export interface Asset {
  id: string;
  assetTag: string;
  name: string;
  categoryId: string;
  variantId?: string;
  serialNumber: string;
  status: AssetStatus;
  condition: AssetCondition;
  criticality: Criticality;

  custodianId?: string;
  departmentId: string;
  locationId: string;
  subLocation?: string;

  vendorId?: string;
  poNo?: string;
  grnNo?: string;
  invoiceNo?: string;

  purchaseDate: string;
  capitalizedOn: string;
  purchaseCost: number;
  /** How `purchaseCost` breaks down (base unit price + allocated freight/installation/duty/
   *  other/ineligible-tax). Only set for assets capitalised via a GRN after AUDIT fix B1; assets
   *  created manually, by bulk upload, or by an older GRN posted before this fix have no
   *  breakdown on record — `purchaseCost` is still correct, there's just no component-level
   *  detail behind it. */
  costBreakdown?: AssetCostBreakdown;
  warrantyExpiry?: string;

  usefulLifeYears: number;
  salvageValuePct: number;
  depreciationMethod: DepreciationMethod;

  amcContractId?: string;
  /** AUDIT fix C9 ("asset split or merge"): set on a new asset created by splitAsset to the
   *  original (now AssetStatus.Split) asset it was split from -- see
   *  Asset.splitIntoAssetIds/mergedFromAssetIds/mergedIntoAssetId below for the other direction
   *  on each flow, and lib/assetSplitMerge.ts for the full writeup. Pre-existed this fix (wired
   *  through store/dbSync.ts already) but nothing ever set or read it until now. */
  parentAssetId?: string;
  /** AUDIT fix C9 ("asset split or merge"): set on the original asset once it's been divided
   *  into these new child assets by splitAsset -- each child's own parentAssetId (above) points
   *  back here. Undefined on every asset that hasn't been split. */
  splitIntoAssetIds?: string[];
  /** AUDIT fix C9 ("asset split or merge"): set on a newly created asset to the source assets
   *  mergeAssets combined to create it. Undefined on every asset that isn't the result of a
   *  merge. */
  mergedFromAssetIds?: string[];
  /** AUDIT fix C9 ("asset split or merge"): set on a SOURCE asset once mergeAssets has combined
   *  it (and at least one other) into this new asset -- the mirror of mergedFromAssetIds above.
   *  Undefined on every asset that hasn't been merged away. */
  mergedIntoAssetId?: string;

  insurancePolicyNo?: string;
  insuranceExpiry?: string;

  /** AUDIT fix C9 ("leased-in and loaned-out assets"): undefined/'Owned' on every asset that
   *  predates this fix and on every asset created the normal way (manually or via GRN receipt) --
   *  behaviourally identical to before. 'Leased' marks an asset the company does not own but uses
   *  (rented/leased in from a lessor), tracked here for custody, location and physical-audit
   *  purposes alongside owned assets, WITHOUT being depreciated as one -- see lib/assetOwnership.ts
   *  for the full scope writeup, and the ManualAssetModal/EditAssetModal forms in
   *  pages/AssetRegister.tsx for where these fields are entered. */
  ownershipType?: 'Owned' | 'Leased';
  lessorName?: string;
  leaseStartDate?: string;
  leaseEndDate?: string;
  monthlyLeaseRent?: number;

  /** AUDIT fix C9 ("meter or usage readings"): undefined on every asset that predates this fix
   *  and on any asset nobody has chosen to usage-track -- the Usage section in the Asset
   *  Register's detail drawer (and the Meter Tracking fields in the edit form) only appear once
   *  this is set. meterUnit is only meaningful (and only ever set) when meterType is 'Other'; for
   *  every other MeterType the unit is implied by the label itself. latestMeterReading/
   *  latestMeterReadingOn are a maintained cache of the newest MeterReading for this asset (see
   *  store/AssetStore.tsx's recordMeterReading) -- never edited directly, so the drawer can show
   *  the current reading without loading the full history. See lib/meterReadings.ts. */
  meterType?: MeterType;
  meterUnit?: string;
  latestMeterReading?: number;
  latestMeterReadingOn?: string;

  /** AUDIT fix C9 ("preventive maintenance without AMC"): undefined on every asset that predates
   *  this fix, on any asset still covered by an active AMC contract (see lib/
   *  preventiveMaintenance.ts's isUnderAmc -- AMC's own preventiveVisitsPerYear/visits already
   *  schedule PM for those), and on any asset nobody has put on a maintenance schedule.
   *  pmNextDueOn/pmLastDoneOn are a maintained cache (same pattern as latestMeterReading/
   *  latestMeterReadingOn above) -- never edited directly; see store/AssetStore.tsx's
   *  schedulePmMaintenance/recordPmVisit. See lib/preventiveMaintenance.ts. */
  pmIntervalDays?: number;
  pmNextDueOn?: string;
  pmLastDoneOn?: string;

  lastVerifiedOn?: string;
  lastVerifiedBy?: string;

  disposal?: {
    mode: DisposalMode; date: string; realisedValue: number; refNo: string;
    /** Phase 3.7: GST credit to pay back on this disposal (CGST Act s.18(6)). Absent when the
     *  credit availed was not recorded for the asset. */
    itcReversal?: number;
  };
  remarks?: string;
  /** Set when this asset was created by a bulk-upload CSV, so deleting that upload from Asset
   *  Upload History can cascade-delete every asset it created (see supabase/15_asset_uploads.sql). */
  uploadId?: string;
  /** AUDIT fix C7 ("Assets are hard deleted ... deleteAsset removes the row and history. Fix:
   *  soft delete or archive after capitalisation, and allow hard delete only for never-
   *  capitalised drafts"): set when this asset has been archived (soft-deleted) instead of
   *  permanently removed -- see lib/assetArchive.ts. Undefined/absent means active, which is the
   *  state of every asset created before this fix and the default for every new one. Archiving
   *  does not change `status`; it is a separate, orthogonal "removed from active circulation"
   *  flag, restorable via restoreAsset. Needs a SQL migration -- see
   *  supabase/26_asset_archive.sql. */
  archivedOn?: string;
  archivedBy?: string;
  archivedReason?: string;
  history: AssetEvent[];
  /** AUDIT fix C9 ("impairment and revaluation"): cumulative net adjustment from every COMPLETED
   *  AssetRevaluation record against this asset (negative = net impairment write-down to date,
   *  positive = net revaluation surplus). Undefined/0 on every asset that predates this fix, or
   *  that has never had one applied -- behaviourally identical to before. See lib/revaluation.ts's
   *  own header for exactly what this does and does not feed into (computeDepreciation itself is
   *  unchanged; this is added on top, as a separate "Adjusted Book Value" display figure only). */
  carryingValueAdjustment?: number;
  /** Phase 3.2: dated changes to what the asset is carried at (capitalisation, capital upgrade,
   *  impairment, revaluation). Read by lib/depreciationRollForward.ts. Absent on every asset until
   *  supabase/46_asset_cost_events.sql is applied and the events are loaded; the roll-forward
   *  engine then falls back to a single Capitalisation event for purchaseCost. */
  costEvents?: CostEvent[];
}

export type CostEventKind = 'Capitalisation' | 'CapitalUpgrade' | 'Impairment' | 'Revaluation' | 'PriorPeriodAdj';

/** One dated change to an asset's carrying amount. `amount` is signed: positive adds to what the
 *  asset is carried at (cost, upgrade, revaluation surplus), negative writes it down (impairment). */
export interface CostEvent {
  id?: string;
  kind: CostEventKind;
  eventDate: string;
  amount: number;
  note?: string;
}

// ---------------------------------------------------------------------------
// Delegation of Authority (DOA)
// ---------------------------------------------------------------------------

export enum ApprovalDocType {
  Requisition = 'Purchase Requisition',
  PurchaseOrder = 'Purchase Order',
  Transfer = 'Asset Transfer',
  GatePass = 'Gate Pass',
  AmcContract = 'AMC Contract',
  ServiceTicket = 'Repair / Service',
  Replacement = 'Asset Replacement',
  Disposal = 'Disposal / Sale',
  // AUDIT fix C9 ("impairment and revaluation"): see lib/revaluation.ts's header for why this
  // one (unlike Insurance Claims) goes through the normal DOA chain.
  AssetRevaluation = 'Asset Revaluation',
}

export enum ApprovalStatus {
  Pending = 'Pending',
  Approved = 'Approved',
  Rejected = 'Rejected',
  Skipped = 'Skipped',
}

/**
 * AUDIT fix A3 (Code Review and Change Report, Phase 2): "Seed rules use titles such as
 * Department Manager and Chief Financial Officer, but both map to the single Management role,
 * so any Management user can approve any department's requisition or a CFO-level step.
 * Employee.reportsTo and Department.headEmployeeId are stored but never used for routing ...
 * Fix: approver types: named user, custom role, requester's manager, department head."
 * `Role` is the original (and still default) behaviour: any user holding `approverRole` may
 * act. Every other value narrows a step to one specific person or custom role, resolved by
 * lib/doa.ts's resolveApprovalChain at submission time (see ApprovalStep.approverEmployeeId /
 * approverCustomRoleId below) -- not re-resolved later, so a department head change mid-flight
 * never reassigns an already-pending step.
 */
export enum ApproverType {
  Role = 'Role',
  NamedUser = 'Named User',
  CustomRole = 'Custom Role',
  RequesterManager = "Requester's Manager",
  DepartmentHead = 'Department Head',
}

/** One row of the authority matrix: who signs off on what, within which value band. */
export interface DoaRule {
  id: string;
  docType: ApprovalDocType;
  level: number;
  approverTitle: string;
  approverRole: UserRole;
  /** AUDIT fix A3: how this rule's approver is resolved at submission. Undefined/omitted means
   *  `ApproverType.Role` -- every rule saved before this fix keeps working exactly as before. */
  approverType?: ApproverType;
  /** Employee id, required (and only meaningful) when approverType is NamedUser. */
  approverUserId?: string;
  /** CustomRole id, required (and only meaningful) when approverType is CustomRole. */
  approverCustomRoleId?: string;
  minAmount: number;
  /** null means "and above" */
  maxAmount: number | null;
  categoryIds: string[];
  locationIds: string[];
  active: boolean;
  effectiveFrom: string;
  notes?: string;
}

/** Temporary hand-over of signing authority while an approver is away. */
export interface DoaDelegation {
  id: string;
  fromEmployeeId: string;
  toEmployeeId: string;
  docTypes: ApprovalDocType[];
  fromDate: string;
  toDate: string;
  reason: string;
  active: boolean;
}

export interface ApprovalStep {
  level: number;
  ruleId: string;
  approverTitle: string;
  approverRole: UserRole;
  /** AUDIT fix A3: set when this step was resolved to one specific person (a NamedUser rule, or
   *  a RequesterManager/DepartmentHead rule that successfully resolved) -- canAct then requires
   *  exactly this employee (or someone they delegated to), ignoring approverRole entirely. */
  approverEmployeeId?: string;
  /** AUDIT fix A3: set when this step was resolved from a CustomRole rule -- canAct then
   *  requires the acting user's own customRoleId to match, ignoring approverRole entirely. */
  approverCustomRoleId?: string;
  status: ApprovalStatus;
  actedBy?: string;
  actedOn?: string;
  remarks?: string;
  onBehalfOf?: string;
}

/** Common shape every approvable document shares. */
export interface Approvable {
  id: string;
  status: DocStatus;
  approvals: ApprovalStep[];
}

// ---------------------------------------------------------------------------
// Workflow statuses (shared across document types)
// ---------------------------------------------------------------------------

export enum DocStatus {
  Draft = 'Draft',
  PendingApproval = 'Pending Approval',
  Approved = 'Approved',
  Rejected = 'Rejected',
  Cancelled = 'Cancelled',
  PartiallyReceived = 'Partially Received',
  Received = 'Received',
  Closed = 'Closed',
  InTransit = 'In Transit',
  Completed = 'Completed',
  Issued = 'Issued',
  Returned = 'Returned',
  Overdue = 'Overdue',
  Active = 'Active',
  Expired = 'Expired',
  Terminated = 'Terminated',
  Renewed = 'Renewed',
  Open = 'Open',
  InProgress = 'In Progress',
  SentToVendor = 'Sent to Vendor',
  Posted = 'Posted',
  Planned = 'Planned',
  SignedOff = 'Signed Off',
  Converted = 'Converted to PO',
  // AUDIT fix C9 (insurance details and claims): a claim's own small lifecycle. Deliberately
  // NOT routed through the DOA approval chain every other money-moving document here uses (see
  // lib/insuranceClaims.ts's own header comment for why) -- these four are only ever set by
  // updateInsuranceClaimStatus, validated against CLAIM_STATUS_TRANSITIONS.
  Filed = 'Filed',
  UnderReview = 'Under Review',
  Settled = 'Settled',
  Withdrawn = 'Withdrawn',
}

// ---------------------------------------------------------------------------
// Procurement: requisition -> purchase order -> GRN
// ---------------------------------------------------------------------------

export interface RequisitionLine {
  id: string;
  categoryId: string;
  variantId?: string;
  description: string;
  quantity: number;
  estimatedUnitCost: number;
  forEmployeeId?: string;
}

export interface Requisition extends Approvable {
  prNo: string;
  requestedById: string;
  departmentId: string;
  locationId: string;
  requiredBy: string;
  justification: string;
  lines: RequisitionLine[];
  estimatedValue: number;
  createdOn: string;
  poId?: string;
  poNo?: string;
  /** AUDIT fix C9 ("capex budget check at requisition"): a snapshot, taken once at submission
   *  time (see store/AssetStore.tsx's submitRequisition and lib/budgets.ts's
   *  checkRequisitionBudget), of whether this requisition would push spend past any matching
   *  Budget allocation(s) for its department/category -- frozen at that moment rather than
   *  re-derived every time the record is viewed, the same reasoning InsuranceClaim.policyNo
   *  snapshots the policy number at filing time. Undefined on every requisition that predates
   *  this fix, on a draft (saveRequisitionDraft never runs this check), and on any requisition
   *  with no matching Budget allocation in the first place -- there's nothing to flag. Advisory
   *  only: see lib/budgets.ts's own header for why this never blocks submission. */
  overBudget?: boolean;
  overBudgetDetail?: string;
}

export interface PurchaseOrderLine {
  id: string;
  categoryId: string;
  variantId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  /** The effective GST rate applied to this line. When `taxCodeId` is set, this mirrors that
   *  code's `ratePercent` (kept alongside it so totals can be computed without a lookup, and so a
   *  PO still displays correctly if its tax code is later edited or deactivated). When
   *  `taxCodeId` is unset, this is a free-typed rate exactly as before AUDIT fix B2 -- kept for
   *  backward compatibility with POs created before the tax code master existed. */
  taxPercent: number;
  /** AUDIT fix B2: which row of the tax code master (HSN/SAC, rate, ITC eligibility) this line's
   *  tax comes from. Optional -- a line can still be a free-typed rate with no code attached. */
  taxCodeId?: string;
  receivedQty: number;
}

export interface PurchaseOrder extends Approvable {
  poNo: string;
  prId?: string;
  prNo?: string;
  /** True when this PO was raised without a source Requisition under the emergency-purchase
   *  exception. Must always be accompanied by emergencyJustification. See AUDIT fix PROC-01:
   *  a PO must otherwise always originate from an approved, unconverted Requisition. */
  isEmergencyPurchase?: boolean;
  /** Required, non-empty when isEmergencyPurchase is true. Free-text reason an approver and
   *  later an auditor can read to understand why the normal PR→PO control was bypassed. */
  emergencyJustification?: string;
  vendorId: string;
  orderDate: string;
  expectedDeliveryDate: string;
  deliverToLocationId: string;
  departmentId: string;
  lines: PurchaseOrderLine[];
  subTotal: number;
  taxTotal: number;
  grandTotal: number;
  /** AUDIT fix B2: place-of-supply outcome -- true when the vendor and the delivery location are
   *  in different states (IGST applies to the whole of taxTotal), false when they're in the same
   *  state (taxTotal splits evenly into CGST + SGST). Computed once when the PO is created/
   *  converted, from lib/gst.ts's isInterState, and stored rather than re-derived on every render
   *  so a later change to the vendor's or location's state never silently re-labels an already-
   *  raised PO. Optional so a PO raised before this fix still loads (treated as intra-state). */
  interState?: boolean;
  /** AUDIT fix B2: taxTotal split per lib/gst.ts's splitTax, stored for the PO print/export and
   *  for GST return reporting. cgstTotal + sgstTotal + igstTotal always equals taxTotal. */
  cgstTotal?: number;
  sgstTotal?: number;
  igstTotal?: number;
  paymentTerms: string;
  warrantyTerms: string;
  createdById: string;
  remarks?: string;
  /** AUDIT fix C9 ("vendor quotations"): which VendorQuotation (see below) this PO's price was
   *  converted from. Set whenever convertRequisitionToPo runs its quotation gate (every PO going
   *  forward, since that gate now requires at least one quotation to exist) -- undefined only on
   *  a PO raised before this fix, or an emergency PO (isEmergencyPurchase), which this gate
   *  deliberately exempts the same way it's always been exempt from the normal PR-origin rule. */
  vendorQuotationId?: string;
  /** Required, non-empty, only when the chosen vendorQuotationId was not the cheapest quotation
   *  recorded for this requisition -- see lib/vendorQuotations.ts's checkVendorSelection. Free
   *  text explaining why a costlier vendor was chosen (e.g. lead time, quality, an existing
   *  relationship) for an auditor reading the PO later. */
  quotationJustification?: string;
}

// ---------------------------------------------------------------------------
// Vendor quotations (AUDIT fix C9, "vendor quotations")
//
// Before this fix, converting an approved Requisition into a Purchase Order
// never required that any quotation be obtained or recorded at all -- a
// requester's chosen vendor and price went straight onto the PO with nothing
// to show competing prices were even considered. A VendorQuotation is a
// typed-amount quote from one vendor against one Requisition, recorded before
// conversion; convertRequisitionToPo (see store/AssetStore.tsx) now refuses to
// convert unless at least one quotation exists for that requisition, refuses
// unless the chosen vendor is one of the quoted vendors, and requires a typed
// quotationJustification (above) whenever the chosen vendor isn't the
// cheapest one quoted. Persisted via the generic app_records mechanism, same
// reasoning as meterReadings/pmVisits above -- a per-requisition quote log,
// nowhere near D1's typed-table volume threshold. See lib/vendorQuotations.ts.
//
// Disclosed scope cuts: no RFQ broadcast/vendor portal (a quotation is simply
// recorded by whoever is working the requisition, the same manual-entry
// pattern this app already uses for meter readings/PM visits); no minimum
// number of quotations required (one is enough to satisfy the gate -- the
// finding is that quotes were never required or tied to the PO at all, not
// that competitive bidding with N quotes must be enforced); no attachment
// upload for the quotation document itself (a typed amount + remarks, not a
// scanned PDF -- consistent with this engagement's existing C9 slices).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Asset reservations / check-out (AUDIT fix C9, "reservation or check-out", the tenth and final
// capability on the report's own C9 list).
//
// Context: there was no way to book a shared asset ahead of time (so two people don't both plan
// on the same projector for the same week) or to see, at a glance, who currently has a pooled
// asset checked out and when it's due back. An AssetReservation is a lightweight booking against
// one asset for a date range, moved through Reserved -> CheckedOut -> Returned (or Cancelled
// instead, from Reserved only -- a reservation already checked out is ended via check-in, not
// cancellation). See lib/assetReservations.ts for the conflict-detection and validation logic.
//
// Disclosed scope cuts: this deliberately does NOT touch Asset.status or Asset.custodianId --
// the existing Gate Pass flow (AssetStatus.IssuedOut/OnLoan) and Transfer flow are still how a
// formal custody change actually happens; this fix is the missing "can I book this ahead of time,
// and who has it checked out right now" visibility layered alongside them, not a replacement for
// either. No separate approval chain -- gated purely by the calling page's own canEdit, the same
// "operational telemetry" convention Meter Readings/Preventive Maintenance already use (not the
// OPS-role-gated convention Budgets/Vendor Quotations/Split-or-Merge use), since reserving or
// checking out an asset you're already allowed to edit is an operational action, not a
// records-management or financial decision. Persisted via the generic app_records mechanism,
// same reasoning as meterReadings/pmVisits -- a per-asset booking log, nowhere near a typed-table
// volume threshold.
// ---------------------------------------------------------------------------

export enum ReservationStatus {
  Reserved = 'Reserved',
  CheckedOut = 'Checked Out',
  Returned = 'Returned',
  Cancelled = 'Cancelled',
}

export interface AssetReservation {
  id: string;
  assetId: string;
  reservedForId: string;
  startDate: string;
  endDate: string;
  purpose?: string;
  status: ReservationStatus;
  checkedOutOn?: string;
  returnedOn?: string;
  /** Asset status / custodian captured at check-out, restored on check-in. */
  previousStatus?: AssetStatus;
  previousCustodianId?: string;
  createdById: string;
  createdOn: string;
}

export interface VendorQuotation {
  id: string;
  requisitionId: string;
  vendorId: string;
  quotedAmount: number;
  quotedOn: string;
  /** Optional -- how long the vendor's quoted price is good for. Purely informational; nothing
   *  here currently refuses conversion against an expired quotation, since the finding is about
   *  quotes being required/tied to the PO at all, not about expiry enforcement. */
  validUntil?: string;
  remarks?: string;
  recordedById: string;
  recordedOn: string;
}

/** AUDIT fix B9 ("Rejected quantity has no follow-up"): what's happening about a GRN line's
 *  rejected units. Pending = rejected at inspection, nothing done yet (the old, only state this
 *  app ever reached); the other three are the actual follow-up actions a rejected-goods
 *  workflow needs -- the units were physically handed back, or a debit note was raised against
 *  the vendor for their value, or the matter is closed out some other way (replaced free of
 *  charge, written off, etc., recorded in rejectionRemarks). */
export type RejectionStatus = 'Pending' | 'ReturnedToVendor' | 'DebitNoteRaised' | 'Resolved';

export interface GrnLine {
  id: string;
  poLineId: string;
  categoryId: string;
  variantId?: string;
  description: string;
  orderedQty: number;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  unitPrice: number;
  /** AUDIT fix B2: carried straight over from the source PO line (pages/Grns.tsx copies them
   *  when the GRN is built) so postGrn can compute the ITC-ineligible GST on this line's accepted
   *  units and feed it into AUDIT fix B1's `ineligibleTax` cost component automatically, instead
   *  of requiring whoever is posting the GRN to work that figure out and type it in by hand.
   *  AUDIT fix B9 also uses it to compute the expected invoice tax for the three-way match. */
  taxCodeId?: string;
  taxPercent?: number;
  /** Depreciation chosen on the GRN form for the assets this line creates. Used by postGrn only;
   *  not sent to the database (the created assets carry the values). Omitted = category default. */
  depreciation?: DepreciationInput;
  serialNumbers: string[];
  remarks?: string;
  /** AUDIT fix B9: rejected-goods follow-up for this line's rejectedQty. Undefined/omitted on a
   *  line with no rejection, or one posted before this fix. */
  rejectionStatus?: RejectionStatus;
  debitNoteNo?: string;
  rejectionRemarks?: string;
  rejectionResolvedOn?: string;
}

export interface Grn {
  id: string;
  grnNo: string;
  poId: string;
  poNo: string;
  vendorId: string;
  receivedOn: string;
  receivedById: string;
  locationId: string;
  departmentId: string;
  invoiceNo: string;
  invoiceDate: string;
  /** AUDIT fix B9 ("No three-way match: invoice value is auto-summed from accepted quantity
   *  times price instead of entered and compared"): now the actual value printed on the
   *  vendor's invoice, typed in by whoever is posting the GRN -- postGrn matches it against what
   *  the PO price times the accepted quantity implies it should be (see lib/grnControls.ts) and
   *  refuses to post outside tolerance, instead of silently trusting a number the app computed
   *  for itself and therefore could never actually catch a mismatch with. */
  invoiceValue: number;
  /** AUDIT fix B9: the tax amount on the vendor's invoice, matched the same way against what the
   *  PO lines' tax codes imply it should be. Optional so a GRN posted before this fix (or one
   *  against a PO with no tax codes at all) still loads and displays cleanly. */
  invoiceTaxAmount?: number;
  lines: GrnLine[];
  status: DocStatus;
  inspectionRemarks?: string;
  createdAssetIds: string[];
  /** AUDIT fix B1: freight, installation, duty, other and non-creditable-tax costs entered once
   *  for the whole receipt (they apply to the shipment, not any one line) and allocated across
   *  every accepted line's units by `lib/costAllocation.ts` when the GRN is posted. Optional so a
   *  GRN posted before this fix still loads cleanly — treat a missing value as all-zero. */
  costComponents?: CostComponents;
}

// ---------------------------------------------------------------------------
// Movement: transfers, issues and gate passes
// ---------------------------------------------------------------------------

export enum TransferType {
  Custodian = 'Issue / Custodian Change',
  Location = 'Location Transfer',
  Department = 'Department Transfer',
  InterBranch = 'Inter-Branch Transfer',
  ReturnToStore = 'Return to Store',
}

export interface Transfer extends Approvable {
  transferNo: string;
  type: TransferType;
  assetIds: string[];
  fromLocationId: string;
  toLocationId: string;
  fromDepartmentId: string;
  toDepartmentId: string;
  fromCustodianId?: string;
  toCustodianId?: string;
  requestedById: string;
  reason: string;
  requiresGatePass: boolean;
  gatePassId?: string;
  gatePassNo?: string;
  createdOn: string;
  dispatchedOn?: string;
  receivedOn?: string;
  acknowledgedById?: string;
  acknowledgementRemarks?: string;
  value: number;
}

export enum GatePassType {
  Returnable = 'Returnable',
  NonReturnable = 'Non-Returnable',
}

export enum GatePassPurpose {
  Repair = 'Sent for Repair',
  Demo = 'Demo / Exhibition',
  WorkFromHome = 'Work From Home',
  Transfer = 'Inter-Branch Transfer',
  Sale = 'Sale / Handover to Buyer',
  Disposal = 'Scrap / Disposal',
  // AUDIT fix C9 ("leased-in and loaned-out assets"): a Gate Pass already captures everything a
  // "loaned out" record would otherwise duplicate (issuedToType/Name/Contact, expectedReturnDate,
  // the existing gate-pass-overdue notification digest) -- this just gives that specific purpose
  // its own label and its own AssetStatus.OnLoan (see issueGatePass), instead of lumping it under
  // "Other" indistinguishably from every other loose-end gate pass.
  Loan = 'Loan to Third Party',
  Other = 'Other',
}

export interface GatePass extends Approvable {
  gatePassNo: string;
  type: GatePassType;
  purpose: GatePassPurpose;
  assetIds: string[];
  issuedToType: 'Employee' | 'Vendor' | 'External';
  issuedToEmployeeId?: string;
  issuedToVendorId?: string;
  issuedToName: string;
  issuedToContact?: string;
  fromLocationId: string;
  destination: string;
  carrierName?: string;
  vehicleNo?: string;
  issuedById: string;
  issueDate: string;
  expectedReturnDate?: string;
  actualReturnDate?: string;
  linkedRefType?: string;
  linkedRefNo?: string;
  securityRemarks?: string;
  value: number;
  createdOn: string;
}

// ---------------------------------------------------------------------------
// Maintenance: AMC, repairs, replacements
// ---------------------------------------------------------------------------

export enum AmcType {
  Comprehensive = 'Comprehensive AMC',
  NonComprehensive = 'Non-Comprehensive AMC',
  WarrantyExtension = 'Extended Warranty',
  ServiceContract = 'Service Contract',
}

export enum PaymentFrequency {
  Monthly = 'Monthly',
  Quarterly = 'Quarterly',
  HalfYearly = 'Half-Yearly',
  Annual = 'Annual',
  OneTime = 'One-Time',
}

export interface AmcVisit {
  id: string;
  scheduledOn: string;
  completedOn?: string;
  type: 'Preventive' | 'Breakdown';
  technician?: string;
  remarks?: string;
}

export interface AmcContract extends Approvable {
  contractNo: string;
  vendorId: string;
  type: AmcType;
  assetIds: string[];
  startDate: string;
  endDate: string;
  contractValue: number;
  paymentFrequency: PaymentFrequency;
  slaResponseHours: number;
  preventiveVisitsPerYear: number;
  visits: AmcVisit[];
  coverageNotes: string;
  ownerId: string;
  renewedFromId?: string;
  renewalReminderDays: number;
  createdOn: string;
  /** When true, a renewal draft for this contract is created automatically (same shape as the
   *  manual "Draft Renewal" action) once it's within `renewalReminderDays` of `endDate`, instead
   *  of waiting for someone to notice the expiry alert and click the button. The draft still goes
   *  through the normal DOA approval chain — this only automates *drafting*, never approval. */
  autoRenew?: boolean;
}

export enum TicketType {
  Breakdown = 'Breakdown',
  Preventive = 'Preventive Maintenance',
  Inspection = 'Inspection',
  Upgrade = 'Upgrade',
}

export enum TicketPriority {
  Critical = 'Critical',
  High = 'High',
  Medium = 'Medium',
  Low = 'Low',
}

export interface PartReplacement {
  id: string;
  componentName: string;
  oldSerial?: string;
  newSerial?: string;
  cost: number;
  warrantyMonths: number;
}

export interface ServiceTicket extends Approvable {
  ticketNo: string;
  assetId: string;
  type: TicketType;
  priority: TicketPriority;
  reportedById: string;
  reportedOn: string;
  faultDescription: string;
  underAmc: boolean;
  amcContractId?: string;
  vendorId?: string;
  estimatedCost: number;
  actualCost?: number;
  assignedTo?: string;
  gatePassId?: string;
  gatePassNo?: string;
  downtimeStart?: string;
  downtimeEnd?: string;
  resolution?: string;
  partsReplaced: PartReplacement[];
  recommendReplacement: boolean;
  replacementNo?: string;
  closedOn?: string;
  // AUDIT fix B12 ("Repairs and AMC cost treatment ... No capital improvement versus revenue
  // expense classification ... Fix: classify at ticket close, add capital upgrades to cost with
  // approval"): set when the ticket is closed. 'Revenue' is a routine repair expense -- nothing
  // on the asset changes beyond the RepairCompleted history event already showing the cost.
  // 'Capital' means this spend should be added to the asset's cost basis, but only once a
  // separate Admin/Management/Superadmin decision approves it -- closing the ticket never
  // capitalises anything by itself. See lib/repairCapitalization.ts.
  costClassification?: 'Revenue' | 'Capital';
  /** Only meaningful when costClassification is 'Capital'. Mirrors VerificationLine's
   *  correctionStatus field from AUDIT fix C5's analogous "approval before the register/cost
   *  actually changes" pattern. */
  capitalizationStatus?: 'Pending' | 'Approved' | 'Rejected';
  capitalizationDecidedBy?: string;
  capitalizationDecidedOn?: string;
  capitalizationReason?: string;
}

export enum ReplacementReason {
  BeyondRepair = 'Beyond Economic Repair',
  Obsolete = 'Obsolete / End of Life',
  Upgrade = 'Performance Upgrade',
  Damaged = 'Damaged',
  Lost = 'Lost / Stolen',
  Warranty = 'Warranty Replacement',
}

export interface Replacement extends Approvable {
  replacementNo: string;
  oldAssetId: string;
  newAssetId?: string;
  newAssetSource: 'From Store' | 'New Purchase' | 'Vendor Buyback' | 'Vendor Warranty';
  reason: ReplacementReason;
  requestedById: string;
  requestedOn: string;
  oldAssetDisposition: 'Return to Store' | 'Scrap' | 'Sell' | 'Return to Vendor' | 'Write-Off (Lost/Stolen)';
  estimatedCost: number;
  ticketNo?: string;
  completedOn?: string;
  remarks?: string;
  /** AUDIT fix C4 ("Replacement does not derecognise the old asset"): the realised value (sale
   *  proceeds or vendor credit) captured when the replacement is completed -- 0 for a
   *  disposition with no consideration (Scrap, Write-Off, or Return to Store, which doesn't
   *  derecognise the asset at all). Feeds the auto-created linked disposal below. */
  realisedValue?: number;
  /** AUDIT fix C4: the disposal auto-created on completion to actually derecognise the old
   *  asset (every disposition except "Return to Store", which keeps the asset on the register).
   *  Completing a replacement used to just flip the old asset's status -- no linked disposal, no
   *  gain/loss, no vendor credit captured anywhere. */
  linkedDisposalId?: string;
  linkedDisposalNo?: string;
}

// ---------------------------------------------------------------------------
// Disposal / sale / write-off
// ---------------------------------------------------------------------------

export enum DisposalMode {
  Sale = 'Sale',
  Scrap = 'Scrap',
  Donation = 'Donation',
  WriteOff = 'Write-Off',
  Buyback = 'Vendor Buyback',
  TradeIn = 'Trade-In',
  Lost = 'Lost / Stolen',
}

export interface DisposalLine {
  assetId: string;
  /** Net book value. On the open request this is a request-time estimate (as of today); AUDIT
   *  fix B6 recomputes it as of the actual disposalDate the moment the disposal is completed, so
   *  the figure that's actually derecognised is never a stale snapshot from whenever the request
   *  happened to be raised. */
  bookValue: number;
  /** AUDIT fix B6: the other two legs of the derecognition entry, alongside bookValue --
   *  recomputed at completion the same way. Together, grossCost - accumulatedDepreciation =
   *  bookValue is the actual amount being written off the fixed asset register for this line. */
  grossCost?: number;
  accumulatedDepreciation?: number;
  realisedValue: number;
  /** AUDIT fix B6: GST charged on the sale consideration (see Disposal.taxCodeId) -- separate
   *  from realisedValue, which stays the pre-tax sale amount gainLoss is measured against. */
  taxAmount?: number;
  remarks?: string;
}

export interface Disposal extends Approvable {
  disposalNo: string;
  mode: DisposalMode;
  lines: DisposalLine[];
  buyerName?: string;
  buyerContact?: string;
  /** AUDIT fix B6: GST tax code applied to the sale consideration (for a Sale / Vendor Buyback /
   *  Trade-In -- there's no GST on scrapping, donating, writing off or losing an asset). See
   *  lib/gst.ts and Settings -> Tax Code Master (the same master GRNs use for inward tax, B2). */
  taxCodeId?: string;
  totalBookValue: number;
  /** AUDIT fix B6: the gross cost and accumulated depreciation legs behind totalBookValue --
   *  see DisposalLine. Absent on a disposal completed before this fix (there's nothing to
   *  recompute retroactively); present and recomputed as of disposalDate on every completion
   *  from here on. */
  totalGrossCost?: number;
  totalAccumulatedDepreciation?: number;
  totalRealisedValue: number;
  /** AUDIT fix B6: total GST on the sale (sum of DisposalLine.taxAmount). The buyer actually
   *  pays totalRealisedValue + totalTaxAmount; gainLoss is measured on the pre-tax
   *  totalRealisedValue only, since GST collected is a liability to the tax authority, not
   *  proceeds of the sale. */
  totalTaxAmount?: number;
  gainLoss: number;
  reason: string;
  requestedById: string;
  requestedOn: string;
  disposalDate?: string;
  invoiceNo?: string;
  gatePassId?: string;
  gatePassNo?: string;
}

// ---------------------------------------------------------------------------
// Insurance claims (AUDIT fix C9 -- "insurance details and claims", the first of C9's ten
// remaining capabilities per the report's own priority order; see lib/insuranceClaims.ts and
// store/AssetStore.tsx's fileInsuranceClaim/updateInsuranceClaimStatus).
//
// "Insurance details" themselves already existed before this fix (Asset.insurancePolicyNo /
// insuranceExpiry, plus the expiry-alert digest AUDIT fix C8 already built on top of them) --
// what was genuinely missing, and what this adds, is "claims": a record of an actual incident
// (damage, theft, fire, ...) and the process of recovering money for it from the insurer.
// ---------------------------------------------------------------------------

/** What kind of incident the claim is for. A plain string union (not an enum) to match this
 *  codebase's existing convention for a small, closed, UI-only set of choices that don't need
 *  Supabase enum/CHECK-constraint treatment (see e.g. ServiceTicket.costClassification). */
export type InsuranceClaimIncidentType = 'Damage' | 'Theft' | 'Fire' | 'Natural Calamity' | 'Other';

export interface InsuranceClaim {
  id: string;
  claimNo: string;
  assetId: string;
  /** Snapshot of Asset.insurancePolicyNo at the moment the claim was filed -- so the claim still
   *  shows the right policy even if the asset's own policy is later renewed/changed. */
  policyNo?: string;
  incidentType: InsuranceClaimIncidentType;
  incidentDate: string;
  description: string;
  claimedAmount: number;
  /** Filed -> Under Review -> Approved -> Settled, or Rejected/Withdrawn at the points
   *  CLAIM_STATUS_TRANSITIONS (lib/insuranceClaims.ts) allows. Reuses the shared DocStatus enum
   *  (Approved/Rejected already exist there) rather than a claim-only enum, plus four new
   *  members (Filed/UnderReview/Settled/Withdrawn) added to it for this fix. */
  status: DocStatus;
  insurerName?: string;
  insurerReference?: string;
  /** Only set once status reaches Settled -- see lib/insuranceClaims.ts's validateSettlement. */
  settledAmount?: number;
  settledOn?: string;
  /** Only set when status is Rejected. */
  rejectionReason?: string;
  filedById: string;
  filedOn: string;
}

// ---------------------------------------------------------------------------
// Impairment & revaluation (AUDIT fix C9 -- "impairment and revaluation", the third of C9's
// remaining capabilities; see lib/revaluation.ts for the disclosed scope on exactly what
// applying one of these does and does not change).
// ---------------------------------------------------------------------------

/** The two directions of the same underlying action: impairment only ever writes the carrying
 *  value down, revaluation can move it either way. One record type with a `type` flag, rather
 *  than two separate document types, since the fields and the approval/apply lifecycle are
 *  identical either way. */
export type RevaluationType = 'Impairment' | 'Revaluation';

export interface AssetRevaluation extends Approvable {
  id: string;
  revaluationNo: string;
  assetId: string;
  type: RevaluationType;
  valuationDate: string;
  reason: string;
  /** Estimate as of request time (same "working estimate" convention Disposal.totalBookValue
   *  uses before AUDIT fix B6-style recomputation) -- RECOMPUTED as of valuationDate when the
   *  adjustment is actually applied (see applyAssetRevaluation), not trusted as-is from request
   *  time, since approval can take weeks. */
  bookValueBefore: number;
  revisedValue: number;
  /** revisedValue - bookValueBefore, signed. Recomputed alongside bookValueBefore at apply time. */
  adjustmentAmount: number;
  valuerName?: string;
  valuerReference?: string;
  requestedById: string;
  requestedOn: string;
  /** Set once Approved -> Completed, i.e. once the adjustment has actually been posted to the
   *  asset's carryingValueAdjustment (see applyAssetRevaluation). */
  appliedOn?: string;
}

// ---------------------------------------------------------------------------
// Meter / usage readings (AUDIT fix C9 -- "meter or usage readings", the sixth of C9's remaining
// capabilities; see lib/meterReadings.ts for the full writeup and disclosed scope).
//
// Unlike Insurance Claims/Impairment & Revaluation/Consumables above, this is NOT a standalone
// document type with its own list page -- it's per-asset operational telemetry (an odometer, an
// hour meter, a page counter, ...), so it lives in the Asset Register's own detail drawer, the
// same way the Attachments & Photos slice (C9's first) does.
// ---------------------------------------------------------------------------

/** A small, closed, UI-only set (pages/AssetRegister.tsx's METER_TYPES) -- matches this
 *  codebase's existing convention for a choice that doesn't need its own enum/CHECK constraint
 *  (see e.g. InsuranceClaimIncidentType). 'Other' is the escape hatch for a unit this list
 *  doesn't name -- see Asset.meterUnit above. */
export type MeterType = 'Odometer (km)' | 'Odometer (mi)' | 'Running Hours' | 'Page Count' | 'Cycle Count' | 'Other';

export interface MeterReading {
  id: string;
  assetId: string;
  /** Snapshot of Asset.meterType (and, when 'Other', Asset.meterUnit) at the moment this reading
   *  was recorded -- so a reading taken before a later change to the asset's configured meter
   *  still shows the unit it was actually read in, the same reasoning InsuranceClaim.policyNo
   *  snapshots the policy number at filing time. */
  meterType: MeterType;
  meterUnit?: string;
  readingValue: number;
  readingDate: string;
  /** True only when this reading is deliberately lower than the previous one (a meter reset or
   *  replacement, e.g. a new odometer after an engine swap) -- see lib/meterReadings.ts's
   *  validateMeterReading, which otherwise refuses a reading that goes backward. */
  isReset?: boolean;
  remarks?: string;
  recordedById: string;
  recordedOn: string;
}

// ---------------------------------------------------------------------------
// Preventive maintenance without AMC (AUDIT fix C9 -- the seventh of C9's remaining capabilities;
// see lib/preventiveMaintenance.ts for the full writeup and disclosed scope).
//
// Like Meter/Usage Readings above, this is per-asset operational data living in the Asset
// Register's own detail drawer (a new "Preventive Maintenance" section plus a Maintenance
// Schedule field on the edit form) -- not a standalone document type with its own page --
// offered only once an asset is NOT already covered by an active AMC contract (see
// lib/preventiveMaintenance.ts's isUnderAmc).
// ---------------------------------------------------------------------------

export interface PmVisit {
  id: string;
  assetId: string;
  completedOn: string;
  technician?: string;
  cost?: number;
  remarks?: string;
  recordedById: string;
  recordedOn: string;
}

// ---------------------------------------------------------------------------
// Consumables & low-value items (AUDIT fix C9 -- "consumables and low-value items", the fifth of
// C9's remaining capabilities; see lib/consumables.ts for the full writeup and disclosed scope).
//
// A lightweight, separate quantity ledger for items belowCapitalizationThreshold refuses to let
// into the Fixed Asset Register (lib/capitalization.ts) -- no asset tag, no depreciation, no
// per-unit custodian; stock is tracked as a QUANTITY on hand, moved by a small set of transaction
// types, not as individually tracked units the way an Asset is.
// ---------------------------------------------------------------------------

export enum ConsumableTxnType {
  Received = 'Received',
  Issued = 'Issued',
  /** A correction (e.g. a physical recount) -- see lib/consumables.ts's consumableTxnDelta for
   *  why this is the one type whose own `quantity` is signed rather than a positive magnitude. */
  Adjusted = 'Adjusted',
  WrittenOff = 'Written Off',
}

export interface ConsumableTxn {
  id: string;
  type: ConsumableTxnType;
  /** A positive magnitude for Received/Issued/WrittenOff (direction is implied by `type`); signed
   *  for Adjusted (see the enum comment above). Never zero -- lib/consumables.ts's
   *  validateConsumableTxn refuses that before it's ever appended here. */
  quantity: number;
  date: string;
  /** Who the stock was issued to -- only meaningful (and only ever set) for an Issued transaction. */
  issuedToId?: string;
  /** Required for Adjusted/WrittenOff, optional (and rarely used) for Received/Issued. */
  reason?: string;
  /** Free-text reference, e.g. a GRN/invoice number for a Received transaction. */
  refNo?: string;
  actor: string;
}

export interface ConsumableItem {
  id: string;
  /** e.g. CSM/2026-27/0001 -- drawn the same way every other document number in this app is
   *  (lib/numbering.ts's SERIES.consumable + drawDocNo), even though this is a stock item rather
   *  than an approval document, purely so it has a short, unique, human-readable label. */
  itemCode: string;
  name: string;
  /** A small, closed, UI-only set (pages/Consumables.tsx's CONSUMABLE_CATEGORIES) -- matches this
   *  codebase's existing convention for a choice that doesn't need its own enum/CHECK constraint
   *  (see e.g. InsuranceClaimIncidentType above). */
  category: string;
  /** Free text, e.g. "Nos", "Box", "Ltr", "Pack" -- deliberately not a closed list, since the
   *  unit a company tracks a given consumable in is open-ended. */
  unit: string;
  locationId: string;
  departmentId?: string;
  unitCost: number;
  /** Below (or at) this, pages/Consumables.tsx flags the item as low stock -- display only, see
   *  lib/consumables.ts's isLowStock. Undefined/0 never flags. */
  reorderLevel?: number;
  /** Maintained alongside `transactions` by every store action that appends one (recomputed via
   *  lib/consumables.ts's recomputeQuantityOnHand, never trusted as a separately-edited field). */
  quantityOnHand: number;
  remarks?: string;
  createdById: string;
  createdOn: string;
  transactions: ConsumableTxn[];
}

// ---------------------------------------------------------------------------
// Audit: physical verification and activity trail
// ---------------------------------------------------------------------------

export enum VerificationResult {
  Pending = 'Pending',
  Found = 'Found',
  NotFound = 'Not Found',
  LocationMismatch = 'Location Mismatch',
  CustodianMismatch = 'Custodian Mismatch',
  ConditionIssue = 'Condition Issue',
}

export interface VerificationLine {
  assetId: string;
  expectedLocationId: string;
  expectedCustodianId?: string;
  result: VerificationResult;
  actualLocationId?: string;
  actualCustodianId?: string;
  condition?: AssetCondition;
  remarks?: string;
  verifiedOn?: string;
  /** AUDIT fix C5 ("Audit does not act on findings"): a required note backing up any
   *  non-Found result -- the disclosed, text-only stand-in for "no photo evidence" (see
   *  lib/audit.ts's header for why real photo capture is out of scope for this pass). */
  evidenceNote?: string;
  /** AUDIT fix C5: Location/Custodian/Condition findings no longer overwrite the register
   *  immediately at sign-off -- they queue here for a separate, role-gated decision (see
   *  decideAuditCorrection in store/AssetStore.tsx and lib/audit.ts's canDecideAuditCorrection). */
  correctionStatus?: 'Pending' | 'Approved' | 'Rejected';
  correctionDecidedBy?: string;
  correctionDecidedOn?: string;
  correctionReason?: string;
  /** AUDIT fix C5: a Not Found result auto-raises a write-off Disposal (DisposalMode.Lost) at
   *  sign-off requiring the normal DOA chain, instead of doing nothing -- mirrors Replacement's
   *  linkedDisposalId/No from AUDIT fix C4. Absent if one couldn't be raised (the asset was
   *  already claimed by another open document -- see lib/assetLock.ts -- or had already been
   *  disposed through some other flow by the time sign-off happened). */
  linkedDisposalId?: string;
  linkedDisposalNo?: string;
}

export interface AuditPlan {
  id: string;
  auditNo: string;
  title: string;
  scopeType: 'Location' | 'Department' | 'Category' | 'All';
  scopeIds: string[];
  plannedFrom: string;
  plannedTo: string;
  auditorId: string;
  status: DocStatus;
  lines: VerificationLine[];
  observations?: string;
  signedOffBy?: string;
  signedOffOn?: string;
  createdOn: string;
}

export interface ActivityEntry {
  id: string;
  timestamp: string;
  actor: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  entityNo?: string;
  summary: string;
  severity: 'info' | 'warning' | 'critical';
}

// ---------------------------------------------------------------------------
// Projects (CWIP)
// ---------------------------------------------------------------------------

export enum ProjectStatus {
  Draft = 'Draft',
  InProgress = 'In Progress',
  Completed = 'Completed',
  Cancelled = 'Cancelled',
}

export interface ProjectEntry {
  id: string;
  date: string;
  description: string;
  amount: number;
  recordedBy: string;
  /** AUDIT fix B8 ("CWIP is thin ... Entries are manual only (no link to PO, GRN or
   *  invoices)"): an entry can now be sourced from an existing Purchase Order instead of being
   *  typed in by hand. Optional/undefined on every entry recorded before this fix, or on a
   *  plain manual entry -- treat a missing value as 'Manual'. Scope note: this covers the PO
   *  half of the finding's "link entries to documents" fix text only -- GRN and invoice linking
   *  are not implemented (see lib/projects.ts's header comment for why). */
  source?: 'Manual' | 'PurchaseOrder';
  poId?: string;
  poNo?: string;
}

export interface Project {
  id: string;
  projectNo: string;
  title: string;
  description: string;
  status: ProjectStatus;
  startDate: string;
  endDate?: string;
  budget: number;
  entries: ProjectEntry[];
  totalSpent: number;
  managerId: string;
  locationId: string;
  createdOn: string;
  completedOn?: string;
  /** @deprecated kept for records capitalised before AUDIT fix B8's "split into multiple assets"
   *  slice -- still set alongside resultAssetIds (to the first asset) on every new completion, so
   *  nothing reading only this field breaks. Read resultAssetIds for the full list. */
  resultAssetId?: string;
  /** AUDIT fix B8 ("One project becomes exactly one asset ... Fix: ... split into multiple
   *  assets"): every asset this project was capitalised into, in the order entered on the
   *  Complete & Capitalise form. Undefined on a project completed before this fix -- treat as
   *  `[resultAssetId]` if resultAssetId is set, otherwise as not yet completed. */
  resultAssetIds?: string[];
}

// ---------------------------------------------------------------------------
// Department / category budgets (roadmap item 7)
//
// A Budget is an allocation for one fiscal year (same "YYYY-YY" label the
// Reports page already uses, Apr-Mar) scoped to a department, a category, or
// both together. At least one of departmentId/categoryId must be set --
// leaving one blank means "all departments" / "all categories" within the
// other dimension. Spend against a budget is never stored here: it's
// recomputed on the fly from Purchase Order lines (see lib/budgets.ts) so it
// always reflects the live PO data instead of drifting out of sync with it.
// ---------------------------------------------------------------------------

export interface Budget {
  id: string;
  fiscalYear: string;
  /** Omitted = all departments. */
  departmentId?: string;
  /** Omitted = all categories. */
  categoryId?: string;
  amount: number;
  notes?: string;
  createdOn: string;
}

// ---------------------------------------------------------------------------
// Root state
// ---------------------------------------------------------------------------

export interface AssetState {
  employees: Employee[];
  departments: Department[];
  locations: AssetLocation[];
  vendors: Vendor[];
  categories: AssetCategory[];
  variants: AssetVariant[];
  assets: Asset[];
  components: AssetComponent[];
  requisitions: Requisition[];
  purchaseOrders: PurchaseOrder[];
  grns: Grn[];
  transfers: Transfer[];
  gatePasses: GatePass[];
  amcContracts: AmcContract[];
  amcVisits: AmcVisit[];
  serviceTickets: ServiceTicket[];
  replacements: Replacement[];
  disposals: Disposal[];
  doaRules: DoaRule[];
  delegations: DoaDelegation[];
  auditPlans: AuditPlan[];
  projects: Project[];
  customRoles: CustomRole[];
  activity: ActivityEntry[];
  budgets: Budget[];
  counters: Record<string, number>;
  numberingRules: NumberingRules;
  depreciationRateRules: DepreciationRateRule[];
  /** AUDIT fix B2: GST tax code master (HSN/SAC, rate, ITC eligibility). Stored via the generic
   *  app_records mechanism like doaRules/budgets/components -- a small admin-configured list of
   *  records, not large or relational enough to warrant its own dedicated Supabase table. */
  taxCodes: TaxCode[];
  /** AUDIT fix B5: every period that has been run and locked, and the per-asset ledger rows
   *  charged within them. Loaded from dedicated tables (see supabase/23_depreciation_run.sql),
   *  the same reasoning as depreciationRateRules above -- genuinely relational, and immutability
   *  is enforced at the database layer, which a JSON blob in app_records could never guarantee. */
  depreciationPeriods: DepreciationPeriod[];
  depreciationLedger: DepreciationLedgerEntry[];
  /** AUDIT fix C9 ("insurance details and claims"). Persisted via the generic app_records
   *  mechanism like requisitions/transfers/budgets above -- a per-company list of records with
   *  no need for its own typed table (claims are nowhere near the volume that justified D1's
   *  typed tables for POs/GRNs/disposals). See store/dbSync.ts's DOC_COLLECTIONS. */
  insuranceClaims: InsuranceClaim[];
  /** AUDIT fix C9 ("impairment and revaluation"). Persisted via the generic app_records
   *  mechanism, same reasoning as insuranceClaims above -- but, unlike insuranceClaims, this one
   *  DOES carry an `approvals` chain (see store/dbSync.ts's DOC_COLLECTIONS and
   *  supabase/35_asset_revaluation_doctype.sql), so it's handled by the same generic
   *  act_on_document() path as transfers/replacements/etc. rather than insuranceClaims' own
   *  direct status-transition path. */
  assetRevaluations: AssetRevaluation[];
  /** AUDIT fix C9 ("consumables and low-value items"). Persisted via the generic app_records
   *  mechanism, same reasoning as insuranceClaims/assetRevaluations above -- a per-company list
   *  of records nowhere near D1's typed-table volume threshold, with each item's own transaction
   *  history embedded on the record rather than a separate collection. See lib/consumables.ts. */
  consumables: ConsumableItem[];
  /** Goods received on a GRN and not yet assigned (and assigned history). Persisted via the generic
   *  app_records mechanism like consumables. See lib/inventory.ts. */
  inventoryItems: InventoryItem[];
  /** Custody acknowledgements: an employee's signed confirmation that they hold an asset. Persisted
   *  via the generic app_records mechanism (gated like Transfers, which employees may already edit).
   *  See lib/custody.ts. */
  custodyAcks: CustodyAck[];
  /** AUDIT fix C9 ("meter or usage readings"). Persisted via the generic app_records mechanism,
   *  same reasoning as consumables/insuranceClaims above -- a per-asset reading log, nowhere near
   *  D1's typed-table volume threshold, kept as its own flat collection (rather than embedded on
   *  Asset, which lives in a typed table) so a long-lived, heavily-read asset's history doesn't
   *  grow the `assets` row itself. See lib/meterReadings.ts. */
  meterReadings: MeterReading[];
  /** AUDIT fix C9 ("preventive maintenance without AMC"). Persisted via the generic app_records
   *  mechanism, same reasoning as meterReadings above -- a per-asset completed-visit log, kept as
   *  its own flat collection rather than embedded on Asset. See lib/preventiveMaintenance.ts. */
  pmVisits: PmVisit[];
  /** AUDIT fix C9 ("vendor quotations"). Persisted via the generic app_records mechanism, same
   *  reasoning as meterReadings/pmVisits above -- a per-requisition quote log, kept as its own
   *  flat collection rather than embedded on Requisition. See lib/vendorQuotations.ts. */
  vendorQuotations: VendorQuotation[];
  /** AUDIT fix C9 ("reservation or check-out"). Persisted via the generic app_records mechanism,
   *  same reasoning as meterReadings/pmVisits/vendorQuotations above -- a per-asset booking log,
   *  kept as its own flat collection rather than embedded on Asset. See lib/assetReservations.ts. */
  assetReservations: AssetReservation[];
}
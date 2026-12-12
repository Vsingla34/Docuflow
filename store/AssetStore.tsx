import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityEntry,
  AmcContract,
  AmcVisit,
  ApprovalDocType,
  ApprovalStatus,
  Asset,
  AssetCategory,
  AssetComponent,
  AssetCondition,
  AssetEvent,
  AssetEventType,
  AssetLocation,
  AssetReservation,
  AssetState,
  AssetStatus,
  LIVE_ASSET_STATUSES,
  AssetVariant,
  AuditPlan,
  Budget,
  ComponentStatus,
  Criticality,
  CustomRole,
  Department,
  DepreciationMethod,
  Disposal,
  DisposalMode,
  DoaDelegation,
  DoaRule,
  DepreciationRateRule,
  DepreciationRateType,
  DepreciationPeriod,
  DepreciationLedgerEntry,
  DepreciationPeriodType,
  DocStatus,
  Employee,
  EmployeeStatus,
  Grn,
  GrnLine,
  GatePass,
  InsuranceClaim,
  InsuranceClaimIncidentType,
  AssetRevaluation,
  RevaluationType,
  ConsumableItem,
  ConsumableTxnType,
  MeterReading,
  MeterType,
  PmVisit,
  NumberingRules,
  PartReplacement,
  PurchaseOrder,
  Replacement,
  ReplacementReason,
  Requisition,
  ReservationStatus,
  RejectionStatus,
  ServiceTicket,
  TaxCode,
  Transfer,
  Project,
  ProjectEntry,
  ProjectStatus,
  User,
  UserRole,
  Vendor,
  VendorQuotation,
  VerificationLine,
  VerificationResult,
  Company
} from '../types';
import type { CostEventKind, CustodyAck, InventoryItem } from '../types';
import { InventoryStatus } from '../types';
import { parseFlexibleDate } from '../lib/dateInput';
import { applyDecision, chainOutcome, forceTopLevelStep, hasActiveRulesFor, resolveApprovalChain } from '../lib/doa';
import { transferNeedsApproval } from '../lib/transferPolicy';
import { normaliseTag, tagChangeSummary, validateTag } from '../lib/assetTag';
// AUDIT fix C1 (Code Review and Change Report, Phase 2): "One asset in several open documents."
import { activeReservationFor, describeLock, findFirstLockedAsset, findOpenDocumentRefs } from '../lib/assetLock';
// AUDIT fix C6 (Code Review and Change Report, Phase 3): "No employee exit control."
import { upsertById } from '../lib/collection';
import { useMastersSlice } from './slices/useMastersSlice';
import { useNumbering } from './slices/useNumbering';
import { ASSET_TAG_SEQUENCE_KEY, mergeNumberingRules, applyNumberingRule, DEFAULT_NUMBERING_RULES, counterKeyForSeries, formatDocNo, SeriesKey } from '../lib/numbering';
import { addDays, addMonths, daysBetween, daysFromToday, DEFAULT_FISCAL_YEAR_START_MONTH, formatCurrency, nowStamp, today, uid } from '../lib/format';
import { belowCapitalizationThreshold } from '../lib/capitalization';
import { allocateGrnCosts } from '../lib/costAllocation';
import { buildDepreciationRun, latestLockedPeriodEnd, monthlyPeriod, validatePeriodContiguity, yearlyPeriod } from '../lib/depreciationRun';
import { canCompleteDisposal, disposalApprovalBasis, isDisposableStatus, itcReversalOnDisposal, linkedDisposalRealisedValue, recomputeDerecognition, replacementDispositionToDisposalMode } from '../lib/disposal';
// AUDIT fix C5 (Code Review and Change Report, Phase 2): "Audit does not act on findings."
import { buildCorrectionPatch, canDecideAuditCorrection, isAuditableStatus, resultNeedsCorrectionApproval, resultNeedsWriteOff } from '../lib/audit';
import { canDecideCapitalUpgrade, describeCapitalDecision, describeRepairCompletion, RepairCostClassification } from '../lib/repairCapitalization';
import { canManageInsuranceClaims, canTransitionClaimStatus, describeClaimFiled, describeClaimStatusChange, validateClaimStatusChange } from '../lib/insuranceClaims';
import { adjustedBookValue, canManageAssetRevaluation, describeRevaluationApplied, describeRevaluationRequested, validateRevaluationDraft } from '../lib/revaluation';
import { canManageConsumables, describeConsumableTxn, recomputeQuantityOnHand, validateConsumableItemDraft, validateConsumableTxn } from '../lib/consumables';
import { describeMeterReading, validateMeterReading } from '../lib/meterReadings';
import { computeNextPmDue, describePmVisit, isUnderAmc, validatePmInterval } from '../lib/preventiveMaintenance';
import { checkRequisitionBudget, describeBudgetBreach } from '../lib/budgets';
import { cheapestQuotationFromVendor, checkConversionVendor, validateQuotationDraft } from '../lib/vendorQuotations';
import {
  allocateSplitCost, describeChildCreated, describeMerge, describeMergeResultCreated, describeSplit,
  isSplittableOrMergeable, mergedCost, SplitPartDraft, validateMergeDraft, validateSplitDraft,
} from '../lib/assetSplitMerge';
import { describeReservation, findConflictingReservation, validateReservationDraft } from '../lib/assetReservations';
import { computeDepreciation } from '../lib/depreciation';
// AUDIT fix B8 ("CWIP is thin ... Entries are manual only"): a CWIP expenditure entry can now
// be linked to the Purchase Order it came from.
import {
  isPoAlreadyLinked, wouldExceedBudget, validateCapitalizationDate, validateAssetAllocations, AssetAllocation,
} from '../lib/projects';
// AUDIT fix C7 ("Assets are hard deleted"): deleteAsset now archives an asset with real history
// instead of permanently removing it, and only truly deletes a never-touched record.
import { canHardDelete, isArchived } from '../lib/assetArchive';
import { findDuplicateSerial, matchInvoiceTax, matchInvoiceValue, validateSerialNumbers } from '../lib/grnControls';
import { buildFinancialFieldChangeSummary, financialFieldsInPatch, guardFinancialFieldEdit } from '../lib/assetFieldLock';
import { defaultTaxCode, findTaxCode, ineligibleTaxForLine, isInterState, itcAvailedPerUnit, placeOfSupplyBlock, splitTax } from '../lib/gst';
import { recordError } from '../lib/errorLog';
import { perfStart, perfEnd } from '../lib/perf';
import { friendlyDbMessage } from '../lib/dbErrors';
import { ackFor, buildAck, signAck, SignInput, validateDecline, validateSigning } from '../lib/custody';
import { AssignmentInput, assetFromInventory, canMoveToInventory, inventoryItemFromAsset, isInInventory, markAssigned, resolveAssignmentDepartment, validateAssignment } from '../lib/inventory';
import { resolveDepreciation, validateDepreciationInput } from '../lib/depreciationInput';
import { hasVerifiedTotpFactor } from '../lib/mfa';
import { normalizePermissions } from '../lib/permissions';
import { supabase } from '../lib/supabase';
import {
  ASSET_META_COLLECTION, COUNTERS_COLLECTION, NUMBERING_RULES_COLLECTION, DOC_COLLECTIONS, DocCollection, SyncEngine,
  fetchAppRecords, isUuid, rowToAsset, assetToRow, FailedWriteInfo,
} from './dbSync';

// ---------------------------------------------------------------------------
// Persistence
//
// All business data lives in Supabase (see store/dbSync.ts). The only thing read from the
// browser is the *selected company* (a UI preference) -- and Supabase's own auth session.
// ---------------------------------------------------------------------------

function readStored<T>(key: string, defaultValue: T): T {
  try {
    const stored = localStorage.getItem(key);
    if (stored === 'undefined') return defaultValue;
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && defaultValue && typeof defaultValue === 'object' && !Array.isArray(defaultValue)) {
        return { ...defaultValue, ...parsed } as T;
      }
      return parsed as T;
    }
    return defaultValue;
  } catch {
    return defaultValue;
  }
}

/**
 * localStorage-backed state that is bound to `key`. When `key` changes (e.g. the
 * user switches company) the value for the NEW key is loaded immediately, so data
 * stored under one key can never be shown, mutated or written under another key.
 */
function usePersistentState<T>(key: string, defaultValue: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [slot, setSlot] = useState<{ key: string; value: T }>(() => ({ key, value: readStored(key, defaultValue) }));

  // Key changed: re-hydrate synchronously during render (before children see stale data).
  let current = slot;
  if (slot.key !== key) {
    current = { key, value: readStored(key, defaultValue) };
    setSlot(current);
  }

  const setAndPersist: React.Dispatch<React.SetStateAction<T>> = useCallback(
    value => {
      setSlot(prev => {
        // Ignore updates queued against a previous key (stale closure after a company switch).
        if (prev.key !== key) return prev;
        const next = typeof value === 'function' ? (value as (p: T) => T)(prev.value) : value;
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* storage full or unavailable; keep working in-memory */
        }
        return { key, value: next };
      });
    },
    [key],
  );
  return [current.value, setAndPersist];
}

/**
 * In-memory state that is bound to `key`. When `key` changes (e.g. the user switches company)
 * the value is reset immediately, so data of one company can never be shown, mutated or
 * written under another. Persistence to the database is handled by SyncEngine.
 */
function useScopedState<T>(key: string, defaultValue: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [slot, setSlot] = useState<{ key: string; value: T }>(() => ({ key, value: defaultValue }));

  let current = slot;
  if (slot.key !== key) {
    current = { key, value: defaultValue };
    setSlot(current);
  }

  const set: React.Dispatch<React.SetStateAction<T>> = useCallback(
    value => {
      setSlot(prev => {
        // Ignore updates queued against a previous key (stale closure after a company switch).
        if (prev.key !== key) return prev;
        const next = typeof value === 'function' ? (value as (p: T) => T)(prev.value) : value;
        return { key, value: next };
      });
    },
    [key],
  );
  return [current.value, set];
}

const stateKeyFor = (companyId: string | undefined | null) => `company-state:${companyId ?? 'none'}`;

const EMPTY_STATE: AssetState = {
  counters: { asset: 1, requisition: 1, purchaseOrder: 1, grn: 1, transfer: 1, gatePass: 1, amc: 1, serviceTicket: 1, replacement: 1, disposal: 1, audit: 1, project: 1 },
  numberingRules: DEFAULT_NUMBERING_RULES,
  depreciationRateRules: [],
  categories: [], variants: [], locations: [], departments: [], vendors: [], employees: [],
  assets: [], components: [], requisitions: [], purchaseOrders: [], grns: [],
  transfers: [], gatePasses: [], amcContracts: [], amcVisits: [], serviceTickets: [],
  replacements: [], disposals: [], doaRules: [], delegations: [], auditPlans: [], projects: [], customRoles: [], activity: [], budgets: [],
  taxCodes: [], // AUDIT fix B2
  depreciationPeriods: [], depreciationLedger: [], // AUDIT fix B5
  insuranceClaims: [], // AUDIT fix C9
  assetRevaluations: [], // AUDIT fix C9
  consumables: [], // AUDIT fix C9 ("consumables and low-value items")
  inventoryItems: [], // goods received and awaiting assignment
  custodyAcks: [], // employees' signed custody acknowledgements
  meterReadings: [], // AUDIT fix C9 ("meter or usage readings")
  pmVisits: [], // AUDIT fix C9 ("preventive maintenance without AMC")
  vendorQuotations: [], // AUDIT fix C9 ("vendor quotations")
  assetReservations: [], // AUDIT fix C9 ("reservation or check-out")
};

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

const activityEntry = (
  partial: Omit<ActivityEntry, 'id' | 'timestamp'>,
): ActivityEntry => ({ id: uid('act'), timestamp: nowStamp(), ...partial });

const pushHistory = (asset: Asset, event: Omit<AssetEvent, 'id'>): Asset => ({
  ...asset,
  history: [...asset.history, { id: uid('evt'), ...event }],
});

// AUDIT fix B3/D3: belowCapitalizationThreshold now lives in lib/capitalization.ts, pulled out
// of this file so it can be unit tested (see tests/capitalization.test.ts) without importing this
// whole component module. Imported below alongside the rest of this file's lib imports.

/** Terminal DisposalMode -> AssetStatus mapping used once a disposal is completed. */
const DISPOSAL_STATUS: Record<DisposalMode, AssetStatus> = {
  [DisposalMode.Sale]: AssetStatus.Sold,
  [DisposalMode.Buyback]: AssetStatus.Sold,
  [DisposalMode.TradeIn]: AssetStatus.Sold,
  [DisposalMode.Scrap]: AssetStatus.Scrapped,
  [DisposalMode.Donation]: AssetStatus.Scrapped,
  [DisposalMode.WriteOff]: AssetStatus.WrittenOff,
  [DisposalMode.Lost]: AssetStatus.Lost,
};

// ---------------------------------------------------------------------------
// Context shape
// ---------------------------------------------------------------------------

interface AssetContextValue {
  state: AssetState;
  currentUser: User;
  /** True until currentUser.role has been confirmed from the database. Role-gated UI (sidebar,
   *  Switch-workspace button, page guards) must show a loading state instead of reading
   *  currentUser.role while this is true. */
  profileLoading: boolean;
  /** Non-null when the role could not be verified after a retry. The app should show a blocking
   *  retry screen instead of the signed-in experience while this is set. */
  profileError: string | null;
  retryProfileLoad: () => void;
  /** Sets the signed-in user's new password (via Supabase Auth) and clears must_change_password.
   *  Returns ok:false with a message on failure so the forced-reset screen can show it inline. */
  completePasswordReset: (newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  /** True until currentUser.mfaEnrolled has been confirmed against Supabase Auth's own factor
   *  list for this account (MFA status is never stored in `profiles` — it only ever lives in
   *  Auth). The mandatory-MFA gate (App.tsx) must treat this the same way it already treats
   *  profileLoading: don't render the enrollment screen OR the signed-in app while this is true,
   *  or a Superadmin whose factor check is still in flight would flash as "not enrolled" on
   *  every reload. See AUDIT backlog item "MFA". */
  mfaStatusLoading: boolean;
  /** Re-checks Supabase Auth's factor list and updates currentUser.mfaEnrolled — called after a
   *  successful enrollment or an unenroll, so the gate clears without a full reload. */
  refreshMfaStatus: () => Promise<void>;
  currentCompany: Company | null;
  users: User[];
  setCurrentUser: (user: User) => void;
  setCurrentCompany: (company: Company | null) => void;
  me: Employee | undefined;

  // Masters
  saveCategory: (category: AssetCategory) => Promise<void>;
  saveVariant: (variant: AssetVariant) => Promise<void>;
  saveLocation: (location: AssetLocation) => Promise<void>;
  saveDepartment: (department: Department) => Promise<void>;
  saveVendor: (vendor: Vendor) => Promise<void>;
  saveEmployee: (employee: Employee) => Promise<{ ok: boolean; error?: string }>;
  deleteEmployee: (id: string) => Promise<{ ok: boolean; error?: string }>;
  deleteCategory: (id: string) => Promise<{ ok: boolean; error?: string }>;
  deleteLocation: (id: string) => Promise<{ ok: boolean; error?: string }>;
  deleteVendor: (id: string) => Promise<{ ok: boolean; error?: string }>;
  deleteDepartment: (id: string) => Promise<{ ok: boolean; error?: string }>;

  // Asset register
  createAssetManually: (draft: Omit<Asset, 'id' | 'history'>) => Promise<{ ok: boolean; id?: string; error?: string }>;
  bulkUploadAssets: (drafts: Omit<Asset, 'id' | 'history'>[], fileName?: string) => Promise<{ ok: boolean; error?: string }>;
  // AUDIT fix C9 ("asset split or merge"). See lib/assetSplitMerge.ts for the full writeup.
  splitAsset: (parentId: string, parts: SplitPartDraft[]) => Promise<{ ok: boolean; error?: string; childIds?: string[] }>;
  mergeAssets: (sourceIds: string[], draft: { assetTag: string; name?: string }) => Promise<{ ok: boolean; error?: string; id?: string }>;
  // AUDIT fix C9 ("reservation or check-out"). See lib/assetReservations.ts for the full writeup.
  reserveAsset: (assetId: string, reservedForId: string, startDate: string, endDate: string, purpose?: string) => { ok: boolean; error?: string };
  checkOutReservation: (reservationId: string) => { ok: boolean; error?: string };
  checkInReservation: (reservationId: string) => { ok: boolean; error?: string };
  cancelReservation: (reservationId: string) => { ok: boolean; error?: string };
  // AUDIT fix C7: archives an asset with real history instead of deleting it; only an asset with
  // no history beyond its own creation is actually, permanently removed (see
  // lib/assetArchive.ts's canHardDelete). `reason` is required for an archive, ignored for a
  // true hard delete (there is nothing for a reason to explain -- the record never did anything).
  deleteAsset: (id: string, reason?: string) => Promise<{ ok: boolean; archived?: boolean; error?: string }>;
  restoreAsset: (id: string) => Promise<{ ok: boolean; error?: string }>;
  deleteAssetUploadBatch: (uploadId: string) => Promise<{ ok: boolean; error?: string }>;
  addComponent: (assetId: string, component: Omit<AssetComponent, 'id' | 'assetId'>) => void;
  retireComponent: (assetId: string, componentId: string, status: ComponentStatus.Removed | ComponentStatus.Faulty) => void;
  // AUDIT fix B10: a 4th `reason` param, required whenever `patch` touches a locked financial
  // field (see lib/assetFieldLock.ts); the return value lets callers show the guard's error
  // instead of assuming the edit always goes through.
  updateAssetFields: (assetId: string, patch: Partial<Asset>, note?: string, reason?: string) => { ok: boolean; error?: string };

  // Procurement
  submitRequisition: (draft: Omit<Requisition, 'id' | 'prNo' | 'status' | 'approvals' | 'createdOn'>) => Promise<string>;
  saveRequisitionDraft: (draft: Omit<Requisition, 'id' | 'prNo' | 'status' | 'approvals' | 'createdOn'>) => Promise<string>;
  actOnRequisition: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  // AUDIT fix C9 ("vendor quotations"): recordVendorQuotation logs a vendor's quoted price
  // against a requisition (no role-check function of its own, same convention as
  // recordMeterReading/recordPmVisit above -- gated purely by the calling page's own canEdit,
  // see lib/vendorQuotations.ts's canRecordVendorQuotations for the OPS-role boundary the page
  // actually applies it with). convertRequisitionToPo now REFUSES (throws) instead of silently
  // creating the PO when checkConversionVendor's hard gate fails -- see that function's own doc
  // for exactly what it checks; the new optional quotationJustification parameter is required
  // only when the chosen vendor isn't the cheapest one quoted.
  recordVendorQuotation: (
    requisitionId: string,
    vendorId: string,
    quotedAmount: number,
    details?: { quotedOn?: string; validUntil?: string; remarks?: string },
  ) => { ok: boolean; error?: string };
  convertRequisitionToPo: (prId: string, vendorId: string, expectedDeliveryDate: string, quotationJustification?: string) => Promise<string>;
  createPurchaseOrder: (draft: Omit<PurchaseOrder, 'id' | 'poNo' | 'status' | 'approvals'>) => Promise<string>;
  actOnPurchaseOrder: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  postGrn: (draft: Omit<Grn, 'id' | 'grnNo' | 'status' | 'createdAssetIds'>) => Promise<{ ok: boolean; id?: string; createdAssetIds?: string[]; error?: string }>;
  // AUDIT fix B9 ("Rejected quantity has no follow-up"): records what happened about a GRN
  // line's rejected units -- returned to the vendor, a debit note raised, or otherwise resolved.
  updateGrnLineRejection: (
    grnId: string,
    lineId: string,
    patch: { status: RejectionStatus; debitNoteNo?: string; remarks?: string },
  ) => { ok: boolean; error?: string };

  // Movement
  createTransfer: (draft: Omit<Transfer, 'id' | 'transferNo' | 'status' | 'approvals' | 'createdOn'>) => Promise<string>;
  actOnTransfer: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  dispatchTransfer: (id: string) => { ok: boolean; error?: string };
  receiveTransfer: (id: string, remarks?: string) => void;

  createGatePass: (draft: Omit<GatePass, 'id' | 'gatePassNo' | 'status' | 'approvals' | 'createdOn'>) => Promise<string>;
  actOnGatePass: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  issueGatePass: (id: string) => { ok: boolean; error?: string };
  returnGatePass: (id: string, remarks?: string) => void;

  // Maintenance
  createAmcContract: (draft: Omit<AmcContract, 'id' | 'contractNo' | 'status' | 'approvals' | 'createdOn'>) => Promise<string>;
  actOnAmc: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  logAmcVisit: (id: string, visit: Omit<AmcVisit, 'id'>) => void;
  renewAmcContract: (id: string, updates: { startDate: string; endDate: string; contractValue: number }) => Promise<string>;
  setAmcAutoRenew: (id: string, autoRenew: boolean) => void;

  createServiceTicket: (draft: Omit<ServiceTicket, 'id' | 'ticketNo' | 'status' | 'approvals' | 'partsReplaced'>) => Promise<string>;
  actOnServiceTicket: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  startServiceTicket: (id: string) => void;
  // AUDIT fix B12: now also takes the Revenue/Capital classification decided at close. A
  // 'Capital' classification does not change the asset's cost itself -- it only queues
  // ServiceTicket.capitalizationStatus = 'Pending' for the separate, role-gated decision below.
  closeServiceTicket: (id: string, resolution: string, actualCost: number, partsReplaced: PartReplacement[], recommendReplacement: boolean, costClassification: RepairCostClassification) => { ok: boolean; error?: string };
  // AUDIT fix B12: applies (or discards) a single queued capital-upgrade -- the separate,
  // role-gated decision that adds a ticket's actualCost to the asset's purchaseCost, mirroring
  // decideAuditCorrection's exact pattern above.
  decideCapitalUpgrade: (ticketId: string, decision: 'Approved' | 'Rejected', reason: string) => { ok: boolean; error?: string };

  // AUDIT fix C9 ("insurance details and claims"). See lib/insuranceClaims.ts.
  fileInsuranceClaim: (draft: {
    assetId: string;
    incidentType: InsuranceClaimIncidentType;
    incidentDate: string;
    description: string;
    claimedAmount: number;
    insurerName?: string;
    insurerReference?: string;
  }) => Promise<{ ok: boolean; error?: string; id?: string }>;
  updateInsuranceClaimStatus: (
    id: string,
    to: DocStatus,
    details?: { settledAmount?: number; settledOn?: string; rejectionReason?: string; insurerReference?: string },
  ) => { ok: boolean; error?: string };

  // AUDIT fix C9 ("impairment and revaluation"). See lib/revaluation.ts.
  createAssetRevaluation: (
    draft: Omit<AssetRevaluation, 'id' | 'revaluationNo' | 'status' | 'approvals' | 'adjustmentAmount' | 'appliedOn'>,
  ) => Promise<{ ok: boolean; error?: string; id?: string }>;
  actOnAssetRevaluation: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  applyAssetRevaluation: (id: string) => { ok: boolean; error?: string };

  // AUDIT fix C9 ("consumables and low-value items"). See lib/consumables.ts.
  createConsumableItem: (draft: {
    name: string;
    category: string;
    unit: string;
    locationId: string;
    departmentId?: string;
    unitCost: number;
    reorderLevel?: number;
    remarks?: string;
  }) => Promise<{ ok: boolean; error?: string; id?: string }>;
  updateConsumableItem: (id: string, patch: {
    name?: string; category?: string; unit?: string; locationId?: string; departmentId?: string;
    unitCost?: number; reorderLevel?: number; remarks?: string;
  }) => { ok: boolean; error?: string };
  recordConsumableTxn: (
    itemId: string,
    type: ConsumableTxnType,
    quantity: number,
    details?: { issuedToId?: string; reason?: string; refNo?: string },
  ) => { ok: boolean; error?: string };

  // AUDIT fix C9 ("meter or usage readings"). See lib/meterReadings.ts.
  recordMeterReading: (
    assetId: string,
    meterType: MeterType,
    readingValue: number,
    details?: { meterUnit?: string; readingDate?: string; isReset?: boolean; remarks?: string },
  ) => { ok: boolean; error?: string };

  // AUDIT fix C9 ("preventive maintenance without AMC"). See lib/preventiveMaintenance.ts.
  schedulePmMaintenance: (assetId: string, intervalDays: number | undefined) => { ok: boolean; error?: string };
  recordPmVisit: (
    assetId: string,
    completedOn: string,
    details?: { technician?: string; cost?: number; remarks?: string },
  ) => { ok: boolean; error?: string };

  createReplacement: (draft: Omit<Replacement, 'id' | 'replacementNo' | 'status' | 'approvals'>) => Promise<string>;
  actOnReplacement: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  // AUDIT fix C4: now async (it draws a document number for the auto-created linked disposal)
  // and takes the realised value / vendor credit captured at completion.
  completeReplacement: (id: string, newAssetId: string | undefined, realisedValue?: number) => Promise<{ ok: boolean; error?: string }>;

  createDisposal: (draft: Omit<Disposal, 'id' | 'disposalNo' | 'status' | 'approvals'>) => Promise<string>;
  actOnDisposal: (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  completeDisposal: (id: string, disposalDate: string, invoiceNo?: string) => { ok: boolean; error?: string };

  // DOA
  saveDoaRule: (rule: DoaRule) => void;
  toggleDoaRule: (id: string, active: boolean) => void;
  saveDelegation: (delegation: DoaDelegation) => void;
  toggleDelegation: (id: string, active: boolean) => void;
  /** True if the DOA matrix has any active rule for this doc type at all. Submission screens
   *  must check this and block submission when false — see AUDIT fix GOV-01. */
  hasActiveDoaRules: (docType: ApprovalDocType) => boolean;

  // Tax Code Master (AUDIT fix B2)
  saveTaxCode: (code: TaxCode) => void;
  toggleTaxCode: (id: string, active: boolean) => void;

  // Audit
  createAuditPlan: (draft: Omit<AuditPlan, 'id' | 'auditNo' | 'status' | 'lines' | 'createdOn'>) => Promise<string>;
  recordVerification: (auditId: string, line: VerificationLine) => void;
  // AUDIT fix C5: now async (Not Found findings each draw a document number for their
  // auto-raised write-off disposal, like every other create* function here).
  signOffAudit: (auditId: string, observations: string) => Promise<void>;
  // AUDIT fix C5: applies (or discards) a single queued register correction -- the separate,
  // role-gated decision that replaced signOffAudit's old silent, unapproved overwrite.
  decideAuditCorrection: (auditId: string, assetId: string, decision: 'Approved' | 'Rejected', reason: string) => { ok: boolean; error?: string };

  // CWIP Projects
  createProject: (draft: Omit<Project, 'id' | 'projectNo' | 'status' | 'totalSpent' | 'entries' | 'createdOn'>) => Promise<string>;
  updateProject: (id: string, patch: Partial<Omit<Project, 'id' | 'projectNo' | 'totalSpent' | 'entries' | 'createdOn'>>) => void;
  // AUDIT fix B8: now guards against the same PO being linked to two entries on one project, so
  // it returns ok/error like every other guarded create action in this store.
  // AUDIT fix B8 ("addProjectEntry has no budget overspend check"): `force: true` proceeds past
  // the budget-overspend stop below; `overBudget: true` on a non-ok result tells the caller that
  // stop (rather than some other failure) is why, so the UI knows to offer "proceed anyway".
  addProjectEntry: (projectId: string, entry: Omit<ProjectEntry, 'id' | 'recordedBy'>, options?: { force?: boolean }) => { ok: boolean; error?: string; overBudget?: boolean };
  // AUDIT fix B8 ("Capitalisation date is forced to today" / "split into multiple assets"):
  // completeProject now takes the capitalisation date and a list of one-or-more asset
  // allocations (their combined amount must equal the project's totalSpent) instead of always
  // producing exactly one asset dated today.
  completeProject: (projectId: string, allocations: AssetAllocation[], capitalizationDate: string) => Promise<{ ok: boolean; ids?: string[]; error?: string }>;
  /** Assigns an inventory unit to an employee/department, which creates the asset (capitalised from the assignment date). */
  assignInventoryItem: (itemId: string, input: AssignmentInput) => Promise<{ ok: boolean; assetId?: string; error?: string }>;
  /** Asks the current custodian of each asset to acknowledge it. Skips assets that already have a pending or signed one. */
  requestCustodyAcks: (requests: { assetId: string; reason?: string; refNo?: string }[]) => Promise<{ ok: boolean; created: number; skipped: number; error?: string }>;
  signCustodyAck: (ackId: string, input: SignInput, remarks?: string) => Promise<{ ok: boolean; error?: string }>;
  declineCustodyAck: (ackId: string, reason: string) => { ok: boolean; error?: string };
  withdrawCustodyAck: (ackId: string, reason: string) => { ok: boolean; error?: string };
  /** One-time clean-up: moves existing unassigned In-Store assets out of the register into Inventory
   *  (the asset is archived, not deleted, and restored when the unit is assigned). */
  moveAssetsToInventory: () => { ok: boolean; moved: number; error?: string };

  // Custom Roles
  saveCustomRole: (role: CustomRole) => Promise<{ ok: boolean; error?: string }>;
  deleteCustomRole: (id: string) => Promise<{ ok: boolean; error?: string }>;

  // Settings: numbering / prefix-suffix rules + Depreciation Rate Master
  saveNumberingRules: (rules: NumberingRules) => Promise<{ ok: boolean; error?: string }>;
  saveDepreciationRateRule: (rule: Omit<DepreciationRateRule, 'id' | 'updatedAt'> & { id?: string }) => Promise<{ ok: boolean; error?: string }>;
  deleteDepreciationRateRule: (id: string) => Promise<{ ok: boolean; error?: string }>;

  // AUDIT fix C9 ("capex budget check at requisition"): these two already existed (see
  // saveBudget/deleteBudget's own comment below, "roadmap item 7") but were never actually
  // reachable from any page -- finally exposed here. See lib/budgets.ts.
  saveBudget: (draft: Omit<Budget, 'id' | 'createdOn'> & { id?: string }) => string;
  deleteBudget: (id: string) => void;
  // AUDIT fix B5: posts and locks a depreciation period. See lib/depreciationRun.ts and
  // supabase/23_depreciation_run.sql's run_depreciation_period RPC.
  runDepreciationPeriod: (
    period: { type: DepreciationPeriodType; financialYear?: string; year?: number; month?: number },
    rateType?: DepreciationRateType,
  ) => Promise<{ ok: boolean; error?: string; periodId?: string }>;

  // Company settings
  companyName: string;
  companyLogoUrl: string;
  saveCompanySettings: (settings: { companyName: string; companyLogoUrl: string }) => void;
  // AUDIT fix C8 ("Notifications are in-app only"): email/WhatsApp expiry-alert digest settings.
  saveNotificationSettings: (settings: { emailEnabled: boolean; whatsappEnabled: boolean; whatsappNumbers: string[] }) => Promise<{ ok: boolean; error?: string }>;
  // AUDIT fix D8: company-level fiscal-year start month (1-12, 1 = January). See types.ts's
  // Company.fiscalYearStartMonth and supabase/34_company_fiscal_calendar.sql.
  saveFiscalYearSettings: (startMonth: number) => Promise<{ ok: boolean; error?: string }>;

  /** Non-null when the last attempt to write to the database failed. */
  syncError: string | null;

  // AUDIT fix D7 (Code Review and Change Report, Phase 3): "... a failed-write queue view, and
  // retry visibility." syncError above only ever shows the LATEST failure as one line, with no
  // way to see what's actually still unsaved or to ask for a retry. failedWrites is the full
  // queue (see store/dbSync.ts's SyncEngine.getFailedWrites) and retryFailedWrites lets the user
  // act on it -- both consumed by components/ui/SyncIssuesPanel.tsx.
  /** Every write currently sitting in the failed-write queue (hard failures only -- not
   *  conflicts, which need a reload rather than a retry; see dbSync.ts's fail() vs conflict()).
   *  Scope note: this (and the error log in lib/errorLog.ts) covers SyncEngine's save failures --
   *  exactly what D7's fix text names ("save failures only show a banner or console log"). The
   *  various `console.error('Failed to load ...', error)` calls elsewhere in this file are a
   *  different moment (the initial per-company data load, not an ongoing write) and already have
   *  their own dedicated UX for the case that actually matters there -- a missing-table/migration
   *  error surfaced via setSyncError with instructions to run the relevant supabase/*.sql file.
   *  Folding those into this same queue/log too was considered out of scope for D7 as written. */
  failedWrites: FailedWriteInfo[];
  /** Re-attempts the given failed writes (or all of them, if omitted) immediately. */
  retryFailedWrites: (keys?: string[]) => void;
}

const AssetContext = createContext<AssetContextValue | null>(null);

export const useAssetStore = (): AssetContextValue => {
  const ctx = useContext(AssetContext);
  if (!ctx) throw new Error('useAssetStore must be used within AssetStoreProvider');
  return ctx;
};

// ---------------------------------------------------------------------------
// Provider
//
// AUDIT fix D4 (Code Review and Change Report, Phase 3): "God-file store. AssetStore.tsx is
// 2,241 lines mixing auth, masters and every workflow. Fix: split by domain with a service
// layer." This file has only grown since that line count was measured (every later AUDIT fix
// added more actions here) -- see store/slices/README.md for the full scope of what this fix
// covers, what's split out so far (Masters, document numbering), what's deliberately NOT split
// in this pass (every workflow domain: procurement, movement, maintenance, replacement,
// disposal, DOA, audit, projects, settings), and why. In short: most of the "service layer"
// half of this fix already exists, as a side effect of this whole engagement's own convention
// of putting business/validation logic in tested lib/*.ts modules and keeping this file as thin
// React-state-plus-Supabase wiring around them (lib/doa.ts, lib/assetLock.ts, lib/audit.ts,
// lib/disposal.ts, lib/projects.ts, lib/grnControls.ts, lib/gst.ts, lib/employeeExit.ts, and
// a dozen more). What's left of D4 is the FILE-level split of this Context/Provider itself,
// which has a much smaller safety margin: there is no automated test coverage of this Context
// at all (every one of this repo's 350+ tests exercises a pure lib/*.ts function, never this
// component), so splitting a workflow whose actions reach across several state slices at once
// (e.g. closeServiceTicket touches serviceTickets, components AND assets in one setState) is a
// materially higher-risk move than splitting self-contained master-data CRUD was.
// ---------------------------------------------------------------------------

export const AssetStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [syncError, setSyncError] = useState<string | null>(null);
  // AUDIT fix D7: mirrors syncEngine.getFailedWrites(), kept in React state so SyncIssuesPanel
  // re-renders whenever the queue changes.
  const [failedWrites, setFailedWrites] = useState<FailedWriteInfo[]>([]);

  const [users, setUsers] = useState<User[]>([]);
  const [currentUser, setCurrentUser] = useState<User>({ id: '', name: 'Loading...', role: UserRole.EMPLOYEE });
  // profileLoading starts true and only flips to false once the REAL role has been read back
  // from `profiles` (success or a terminal, surfaced error). Every role-gated UI element
  // (sidebar nav, the Switch-workspace button, page guards) must treat profileLoading=true as
  // "unknown yet", never fall back to reading currentUser.role, which still holds its
  // placeholder EMPLOYEE value during this window. See AUDIT fix BUG-01.
  const [profileLoading, setProfileLoading] = useState(true);
  // Non-null only when the profile could not be loaded after a retry. The app must show a
  // blocking retry screen in this state rather than guessing a role.
  const [profileError, setProfileError] = useState<string | null>(null);
  const [currentCompany, setCurrentCompany] = usePersistentState<Company | null>('af_current_company', null);

  // STRICT TENANT ISOLATION: every record the app works with (assets, requisitions, vendors,
  // employees, categories, DOA rules, activity, counters, ...) belongs to ONE company.
  // Switching company swaps the entire dataset; nothing is ever shared or merged between companies.
  const [state, setState] = useScopedState<AssetState>(stateKeyFor(currentCompany?.id), EMPTY_STATE);

  // Write-through persistence: detects every change to `state` and saves it to Supabase.
  // Phase 2.6: when a save loses an optimistic-concurrency check, reload the company's data from
  // the database (the winning copy) instead of conflicting on every retry until a page refresh.
  // A ref bridges the engine (built once per company) to the reload trigger defined below.
  const reloadFromServerRef = useRef<() => void>(() => { });
  const [reloadTick, setReloadTick] = useState(0);
  const syncEngine = useMemo(
    () => (currentCompany ? new SyncEngine(currentCompany.id, setSyncError, setFailedWrites, () => reloadFromServerRef.current()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentCompany?.id],
  );
  useEffect(() => { setSyncError(null); setFailedWrites([]); }, [syncEngine]);
  // Flush anything still queued first so the reload does not discard unrelated edits, then re-run
  // the company data load (its effect depends on reloadTick). The status banner keeps the
  // "changed by someone else" message set by the engine.
  reloadFromServerRef.current = () => { void syncEngine?.flush().then(() => setReloadTick(t => t + 1)); };
  // AUDIT fix D7: stable identity across renders (the panel can hold this in a dep array without
  // re-subscribing every render); re-attempts whatever's currently queued on the engine for the
  // active company.
  const retryFailedWrites = useCallback((keys?: string[]) => { syncEngine?.retryFailedWrites(keys); }, [syncEngine]);
  useEffect(() => { syncEngine?.scan(state); }, [state, syncEngine]);
  useEffect(() => {
    if (!syncEngine) return;
    const flushNow = () => { void syncEngine.flush(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flushNow(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushNow);
      flushNow();
    };
  }, [syncEngine]);

  // Company name / logo always come from the selected company record itself.
  const companySettings = useMemo(
    () => ({ companyName: currentCompany?.name || '', companyLogoUrl: currentCompany?.logoUrl || '' }),
    [currentCompany],
  );
  const setCompanySettings = useCallback(
    (settings: { companyName: string; companyLogoUrl: string }) =>
      setCurrentCompany(prev => (prev ? { ...prev, name: settings.companyName, logoUrl: settings.companyLogoUrl } : prev)),
    [setCurrentCompany],
  );

  React.useEffect(() => {
    let cancelled = false;

    // Fetch actual user + role (from public.profiles) from Supabase. Never assign a role by
    // guessing: until this resolves, profileLoading stays true and every role-gated component
    // must treat the app as "not yet known to be any particular role" (see profileLoading above).
    const loadProfile = async (attempt: number): Promise<void> => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) { setProfileLoading(false); return; }
      const user = session.user;

      const { data: profile, error } = await supabase
        .from('profiles')
        .select('full_name, role, is_active, must_change_password')
        .eq('id', user.id)
        .maybeSingle();
      if (cancelled) return;

      if (error) {
        // profiles table not created yet (user_management.sql not run) – this is a one-time
        // bootstrap scenario, not a normal runtime error, and must not be reachable by a plain
        // transient failure: distinguish it explicitly, and never let a generic error silently
        // demote the signed-in user to Employee.
        const tableMissing = error.code === '42P01' || error.code === 'PGRST205';
        if (tableMissing) {
          console.warn(
            '[AssetStore] profiles table does not exist yet — granting a ONE-TIME bootstrap ' +
            'Superadmin session so the first account can run user_management.sql. Run that ' +
            'migration immediately; every signed-in user is a de facto Superadmin until you do.',
          );
          setCurrentUser({ id: user.id, name: user.email || 'User', role: UserRole.SUPERADMIN, employeeId: undefined });
          setProfileLoading(false);
          return;
        }

        console.warn(`[AssetStore] Could not load profile (attempt ${attempt}):`, error.message);
        if (attempt < 2) {
          // One retry for a transient network/RLS blip before surfacing a hard error.
          await new Promise(r => setTimeout(r, 800));
          if (!cancelled) await loadProfile(attempt + 1);
          return;
        }
        // Terminal failure: do NOT guess a role (not Employee, not Superadmin). Surface it and
        // let the app render a blocking retry screen instead of the signed-in experience.
        setProfileError(
          `Could not verify your access level (${error.message}). This is a security check, so ` +
          `we won't guess your role — please retry, and contact your administrator if this persists.`,
        );
        setProfileLoading(false);
        return;
      }

      if (profile && profile.is_active === false) {
        await supabase.auth.signOut();
        setProfileLoading(false);
        return;
      }

      setCurrentUser({
        id: user.id,
        name: profile?.full_name || user.email || 'User',
        role: (profile?.role as UserRole) || UserRole.EMPLOYEE,
        employeeId: undefined,
        mustChangePassword: profile?.must_change_password === true,
      });
      setProfileError(null);
      setProfileLoading(false);

      // NOTE: Data fetching is now moved to the currentCompany useEffect
    };

    setProfileLoading(true);
    setProfileError(null);
    void loadProfile(1);

    return () => { cancelled = true; };
  }, []);

  /** Re-runs the profile fetch after a terminal profileError, e.g. from a "Retry" button. */
  const retryProfileLoad = useCallback(() => {
    setProfileLoading(true);
    setProfileError(null);
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session) { setProfileLoading(false); return; }
      const user = session.user;
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('full_name, role, is_active, must_change_password')
        .eq('id', user.id)
        .maybeSingle();
      if (error) {
        setProfileError(`Could not verify your access level (${error.message}). Please retry.`);
        setProfileLoading(false);
        return;
      }
      if (profile && profile.is_active === false) {
        await supabase.auth.signOut();
        setProfileLoading(false);
        return;
      }
      setCurrentUser({
        id: user.id,
        name: profile?.full_name || user.email || 'User',
        role: (profile?.role as UserRole) || UserRole.EMPLOYEE,
        employeeId: undefined,
        mustChangePassword: profile?.must_change_password === true,
      });
      setProfileLoading(false);
    });
  }, []);

  /**
   * Used by the forced password-change screen (App.tsx) to retire a temporary password. Sets
   * the new password via Supabase Auth, then clears the server-side flag through a narrow RPC
   * (not a general profile UPDATE — see supabase/12_force_password_reset.sql for why), then
   * updates the in-memory user so the app proceeds past the forced-reset screen without a full
   * reload. Stops at the first failure so a password-set error never silently clears the flag.
   */
  const completePasswordReset = useCallback(async (newPassword: string): Promise<{ ok: boolean; error?: string }> => {
    const { error: authError } = await supabase.auth.updateUser({ password: newPassword });
    if (authError) return { ok: false, error: authError.message };

    const { error: rpcError } = await supabase.rpc('clear_must_change_password');
    if (rpcError) return { ok: false, error: rpcError.message };

    setCurrentUser(prev => ({ ...prev, mustChangePassword: false }));
    return { ok: true };
  }, []);

  // MFA enrollment status. Supabase Auth owns this entirely (it's never a column on `profiles`),
  // so it's checked separately from the profile/role fetch above, once per signed-in user. Starts
  // true and only flips to false once the real status is known — same reasoning as profileLoading
  // (see AUDIT fix BUG-01): a role-gated "you must enroll MFA" screen must never flash based on a
  // stale or default value while the real check is still in flight.
  const [mfaStatusLoading, setMfaStatusLoading] = useState(true);
  const currentUserId = currentUser.id;
  React.useEffect(() => {
    if (profileLoading) return; // wait for the real account/role before checking its factors
    if (!currentUserId) { setMfaStatusLoading(false); return; }
    let cancelled = false;
    setMfaStatusLoading(true);
    hasVerifiedTotpFactor().then(enrolled => {
      if (cancelled) return;
      setCurrentUser(prev => (prev.id === currentUserId ? { ...prev, mfaEnrolled: enrolled } : prev));
      setMfaStatusLoading(false);
    });
    return () => { cancelled = true; };
  }, [currentUserId, profileLoading]);

  /** Re-checks Supabase Auth's factor list — called right after a successful enrollment or an
   *  unenroll so currentUser.mfaEnrolled (and any gate reading it) updates without a full reload. */
  const refreshMfaStatus = useCallback(async () => {
    const enrolled = await hasVerifiedTotpFactor();
    setCurrentUser(prev => ({ ...prev, mfaEnrolled: enrolled }));
  }, []);

  // A persisted company selection must belong to the signed-in user (the browser may have been
  // used by someone else). RLS only returns companies the user is assigned to (or all for Superadmin).
  // Also re-syncs name/logo from the database: the full Company object (not just its id) is what
  // gets cached in localStorage (see usePersistentState/'af_current_company' above), so without
  // this a browser that had the company open before someone else renamed it or changed its logo
  // elsewhere would otherwise keep showing the stale cached name/logo until a fresh pick from
  // CompanySelection.
  const currentCompanyId = currentCompany?.id;
  React.useEffect(() => {
    if (!currentCompanyId) return;
    let cancelled = false;
    // AUDIT fix D8: fiscal_year_start_month added to the select list so a browser that already
    // has a company cached (see the usePersistentState note above) picks up a Settings-page
    // change to it without needing a full re-login.
    supabase.from('companies').select('id, name, code, display_id, logo_url, alert_email_enabled, alert_whatsapp_enabled, alert_whatsapp_numbers, fiscal_year_start_month').eq('id', currentCompanyId).maybeSingle().then(({ data, error }) => {
      if (cancelled || error) return;
      if (!data) { setCurrentCompany(null); return; }
      setCurrentCompany(prev => {
        if (!prev || prev.id !== data.id) return prev;
        const nextWhatsappNumbers: string[] = data.alert_whatsapp_numbers || [];
        if (
          prev.name === data.name && prev.code === data.code && prev.displayId === data.display_id &&
          prev.logoUrl === (data.logo_url || undefined) &&
          !!prev.alertEmailEnabled === !!data.alert_email_enabled &&
          !!prev.alertWhatsappEnabled === !!data.alert_whatsapp_enabled &&
          JSON.stringify(prev.alertWhatsappNumbers || []) === JSON.stringify(nextWhatsappNumbers) &&
          (prev.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH) === (data.fiscal_year_start_month ?? DEFAULT_FISCAL_YEAR_START_MONTH)
        ) return prev;
        return {
          ...prev, name: data.name, code: data.code, displayId: data.display_id, logoUrl: data.logo_url || undefined,
          alertEmailEnabled: !!data.alert_email_enabled, alertWhatsappEnabled: !!data.alert_whatsapp_enabled,
          alertWhatsappNumbers: nextWhatsappNumbers,
          fiscalYearStartMonth: data.fiscal_year_start_month ?? DEFAULT_FISCAL_YEAR_START_MONTH,
        };
      });
    });
    return () => { cancelled = true; };
  }, [currentCompanyId, setCurrentCompany]);

  React.useEffect(() => {
    if (!currentCompany) return;
    let cancelled = false;
    // Phase 2.6: on a conflict-driven reload, pause change detection while the winning copy loads
    // so half-loaded state is never mistaken for a user edit.
    const wasLoaded = !!syncEngine?.loaded;
    if (reloadTick > 0 && syncEngine) syncEngine.loaded = false;

    const fetchCompanyData = async () => {
      perfStart('company-load');
      // Sync Master Data for the selected company
      const { data: dbDepartments, error: depErr } = await supabase.from('departments').select('*').eq('company_id', currentCompany.id);
      if (depErr) console.error('Failed to load departments', depErr);
      if (cancelled) return;
      if (dbDepartments) {
        setState(prev => ({
          ...prev,
          departments: dbDepartments.map(d => ({
            id: d.id,
            code: d.code,
            name: d.name,
            costCenter: d.cost_center || ''
          }))
        }));
      }

      const { data: dbLocations, error: locErr } = await supabase.from('locations').select('*').eq('company_id', currentCompany.id);
      if (locErr) console.error('Failed to load locations', locErr);
      if (cancelled) return;
      if (dbLocations) {
        setState(prev => ({
          ...prev,
          locations: dbLocations.map(d => ({
            id: d.id,
            code: d.code,
            name: d.name,
            type: d.type as any,
            parentId: d.parent_id || undefined,
            address: d.address,
            city: d.city,
            state: d.state,
            gstStateCode: d.gst_state_code || undefined
          }))
        }));

      } // closes dbLocations

      const { data: dbCategories, error: catErr } = await supabase.from('asset_categories').select('*').eq('company_id', currentCompany.id);
      if (catErr) console.error('Failed to load categories', catErr);
      if (cancelled) return;
      if (dbCategories) {
        setState(prev => ({
          ...prev,
          categories: dbCategories.map(c => ({
            id: c.id,
            code: c.code,
            name: c.name,
            parentId: c.parent_id || undefined,
            description: c.description || undefined,
            depreciationMethod: c.depreciation_method,
            usefulLifeYears: Number(c.useful_life_years),
            salvageValuePct: Number(c.salvage_value_pct),
            capitalizationThreshold: Number(c.capitalization_threshold),
            requiresAmc: c.requires_amc,
            requiresSerialNumber: c.requires_serial_number,
            trackComponents: c.track_components,
            active: c.active,
            // AUDIT fix B11 ("GL account mapping per category"): see supabase/33_category_gl_mapping.sql.
            glAssetAccount: c.gl_asset_account || undefined,
            glDepreciationExpenseAccount: c.gl_depreciation_expense_account || undefined,
            glAccumulatedDepreciationAccount: c.gl_accumulated_depreciation_account || undefined,
          }))
        }));
      }

      const { data: dbVariants, error: varErr } = await supabase.from('asset_variants').select('*').eq('company_id', currentCompany.id);
      if (varErr) console.error('Failed to load variants', varErr);
      if (cancelled) return;
      if (dbVariants) {
        setState(prev => ({
          ...prev,
          variants: dbVariants.map(v => ({
            id: v.id,
            categoryId: v.category_id,
            code: v.code || '',
            name: v.name || [v.make, v.model].filter(Boolean).join(' '),
            manufacturer: v.make || '',
            modelNumber: v.model || '',
            specifications: Array.isArray(v.specifications) ? v.specifications : [],
            standardCost: Number(v.standard_cost) || 0,
            warrantyMonths: Number(v.warranty_months) || 0,
            uom: v.uom || 'Nos',
            active: v.active ?? true
          }))
        }));
      }

      const { data: dbVendors, error: venErr } = await supabase.from('vendors').select('*').eq('company_id', currentCompany.id);
      if (venErr) console.error('Failed to load vendors', venErr);
      if (cancelled) return;
      if (dbVendors) {
        setState(prev => ({
          ...prev,
          vendors: dbVendors.map(v => ({
            id: v.id,
            code: v.code,
            name: v.name,
            gstin: v.gstin,
            contactPerson: v.contact_person,
            email: v.email,
            phone: v.phone,
            address: v.address,
            // AUDIT fix B2: place-of-supply state -- see supabase/22_vendor_state_and_tax_notes.sql.
            state: v.state || undefined,
            services: v.services || [],
            isAmcPartner: v.is_amc_partner,
            rating: Number(v.rating),
            status: v.status,
            bankAccountName: v.bank_account_name || undefined,
            bankAccountNumber: v.bank_account_number || undefined,
            bankIfsc: v.bank_ifsc || undefined,
          }))
        }));
      }

      const { data: dbCustomRoles, error: roleErr } = await supabase.from('custom_roles').select('*').eq('company_id', currentCompany.id);
      if (roleErr) console.error('Failed to load custom roles', roleErr);
      if (cancelled) return;
      if (dbCustomRoles) {
        setState(prev => ({
          ...prev,
          customRoles: dbCustomRoles.map(r => ({
            id: r.id,
            name: r.name,
            description: r.description || '',
            permissions: normalizePermissions(r.permissions),
          }))
        }));
      }

      const { data: dbEmployees, error: empErr } = await supabase.from('employees').select('*').eq('company_id', currentCompany.id);
      if (empErr) console.error('Failed to load employees', empErr);
      if (cancelled) return;
      if (dbEmployees) {
        setState(prev => ({
          ...prev,
          employees: dbEmployees.map(e => ({
            id: e.id,
            code: e.code,
            name: e.name,
            email: e.email,
            phone: e.phone || undefined,
            designation: e.designation,
            grade: e.grade,
            departmentId: e.department_id,
            locationId: e.location_id,
            reportsTo: e.reports_to || undefined,
            role: e.role,
            status: e.status,
            joinedOn: e.joined_on,
            emergencyContactName: e.emergency_contact_name || undefined,
            emergencyContactPhone: e.emergency_contact_phone || undefined,
          }))
        }));
      }

      const { data: dbAssets, error: assetErr } = await supabase.from('assets').select('*').eq('company_id', currentCompany.id);
      if (assetErr) {
        // Never let a failed load look like "you have no assets": say so, with the database's reason.
        console.error('Failed to load assets', assetErr);
        setSyncError(`The asset register could not be loaded, so it is showing empty. Your data has not been deleted. Database said: ${assetErr.message}${assetErr.code ? ` (code ${assetErr.code})` : ''}. Reload the page; if it persists, send this message to your administrator.`);
      }
      if (cancelled) return;

      // AUDIT fix A2 (Code Review and Change Report): the activity log now lives in its own
      // append-only `activity_log` table (see supabase/19_immutable_activity_log.sql) instead of
      // the generic, freely-editable app_records collection it used to be a JSON blob in. Most
      // recent 500 entries only -- a true "load the whole audit trail" view is server-side
      // pagination (code review finding D2), not in scope here; this is the same pragmatic cap
      // the old app_records-backed version effectively had via the 300-entry local slice in log().
      const { data: dbActivity, error: activityErr } = await supabase
        .from('activity_log')
        .select('id, actor, actor_role, action, entity_type, entity_id, entity_no, summary, severity, created_at')
        .eq('company_id', currentCompany.id)
        .order('created_at', { ascending: false })
        .limit(500);
      if (activityErr) {
        const missing = activityErr.code === '42P01' || activityErr.code === 'PGRST205';
        console.error('Failed to load activity_log', activityErr);
        if (missing) setSyncError('The database table "activity_log" is missing. Run supabase/19_immutable_activity_log.sql in the Supabase SQL editor, then reload.');
      }
      const loadedActivity: ActivityEntry[] = (dbActivity || []).map((row: any) => ({
        id: row.id,
        timestamp: row.created_at,
        actor: row.actor,
        actorRole: row.actor_role,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        entityNo: row.entity_no || undefined,
        summary: row.summary,
        severity: row.severity,
      }));
      if (cancelled) return;

      // Workflow data (requisitions, POs, GRNs, transfers, ... activity, counters, asset history)
      const { rows: appRows, error: recErr } = await fetchAppRecords(currentCompany.id);
      if (cancelled) return;
      if (recErr) {
        console.error('Failed to load app_records', recErr);
        const missing = recErr.code === '42P01' || recErr.code === 'PGRST205';
        setSyncError(
          missing
            ? 'The database table "app_records" is missing. Run supabase/11_app_records.sql in the Supabase SQL editor, then reload.'
            : `Could not load saved data from the database: ${recErr.message}`,
        );
      }

      const byCollection: Record<string, any[]> = {};
      const metaById = new Map<string, any>();
      // AUDIT fix A7: the version each of these rows carried when read, so the next write to
      // them can tell the versioned save_app_records()/save_assets() RPC what it expects the
      // database to still hold (see supabase/25_optimistic_concurrency.sql).
      const metaVersionById = new Map<string, number>();
      let loadedCounters: any;
      let loadedCountersVersion: number | undefined;
      let loadedNumberingRules: any;
      let loadedNumberingRulesVersion: number | undefined;
      for (const r of appRows) {
        if (r.collection === COUNTERS_COLLECTION) { loadedCounters = r.data; loadedCountersVersion = r.version; }
        else if (r.collection === NUMBERING_RULES_COLLECTION) { loadedNumberingRules = r.data; loadedNumberingRulesVersion = r.version; }
        else if (r.collection === ASSET_META_COLLECTION) { metaById.set(r.id, r.data); metaVersionById.set(r.id, r.version); }
        else {
          (byCollection[r.collection] ||= []).push(r.data);
          syncEngine?.registerDoc(r.collection, r.id, r.data, r.version);
        }
      }

      // BUG FIX (root cause of a "2 records changed by someone else" conflict that reproduced on
      // literally every single page load, for every company, regardless of any actual edit --
      // reported after the D1/Superadmin fixes above, which were real but were not this): both of
      // these blocks used to decide "does this need a one-time key backfill?" by comparing
      // JSON.stringify(merged) === JSON.stringify(loaded) -- but Postgres's jsonb column type does
      // NOT preserve object key order on round-trip (this is documented Postgres behavior, not a
      // bug in Postgres). So `loadedCounters`/`loadedNumberingRules`, read back from a jsonb
      // column, almost always has its keys in a different order than the freshly-built `merged`
      // object -- even when every key and value is byte-for-byte identical -- which made this
      // string comparison fail essentially every time, for every company that had ever saved
      // Settings. That took the `if` branch meant only for a genuinely NEW counter/entity key, so
      // `loadedCounters`/`loadedNumberingRules` was never registered with the sync engine -- and
      // the very next scan() saw a seemingly-unregistered doc, queued a write with
      // expectedVersion: null (treated as "doesn't exist yet"), and the server correctly reported
      // a conflict against the real, already-existing row. Exactly 2 records (counters +
      // numberingRules), on every load, matches precisely what was reported. Fix: compare key
      // PRESENCE (what this check actually means -- "did a new key get introduced since this was
      // last saved?"), not JSON string equality, which is order-sensitive and was never a safe way
      // to compare two independently-serialized objects in the first place.
      let counters = EMPTY_STATE.counters;
      if (loadedCounters) {
        const hasNewKeys = Object.keys(EMPTY_STATE.counters).some(k => !(k in loadedCounters));
        if (!hasNewKeys) {
          counters = loadedCounters;
          syncEngine?.registerDoc(COUNTERS_COLLECTION, 'main', loadedCounters, loadedCountersVersion);
        } else counters = { ...EMPTY_STATE.counters, ...loadedCounters }; // new counter keys -> persisted by the first scan
      }

      // numberingRules merges the same way counters does above, so a brand-new entity kind
      // (added in a future update) never breaks an existing company's saved rules.
      let numberingRules = EMPTY_STATE.numberingRules;
      if (loadedNumberingRules) {
        const hasNewKeys = Object.keys(DEFAULT_NUMBERING_RULES).some(kind => {
          const loadedRule = (loadedNumberingRules as any)[kind];
          if (!loadedRule) return true; // whole entity kind missing
          return Object.keys(DEFAULT_NUMBERING_RULES[kind as keyof NumberingRules]).some(f => !(f in loadedRule));
        });
        if (!hasNewKeys) {
          numberingRules = loadedNumberingRules;
          syncEngine?.registerDoc(NUMBERING_RULES_COLLECTION, 'main', loadedNumberingRules, loadedNumberingRulesVersion);
        } else numberingRules = mergeNumberingRules(loadedNumberingRules); // new entity kinds/fields -> persisted by the first scan
      }

      const { data: dbDepRateRules, error: depRateErr } = await supabase
        .from('depreciation_rate_rules').select('*').eq('company_id', currentCompany.id);
      if (depRateErr) console.error('Failed to load depreciation rate rules', depRateErr);
      const depreciationRateRules: DepreciationRateRule[] = (dbDepRateRules || []).map((r: any) => ({
        id: r.id,
        categoryId: r.category_id,
        // Rows saved before the Companies Act / Income Tax split have no rate_type in the
        // database yet -- treat them as Companies Act, since that's the basis they were always
        // used for (the only one that existed before this column was added).
        rateType: r.rate_type || DepreciationRateType.CompaniesAct,
        method: r.method,
        usefulLifeYears: Number(r.useful_life_years),
        salvageValuePct: Number(r.salvage_value_pct),
        // AUDIT fix B5: effective-dating + an explicit statutory WDV rate.
        effectiveFrom: r.effective_from || undefined,
        wdvRatePercent: r.wdv_rate_percent != null ? Number(r.wdv_rate_percent) : undefined,
        updatedAt: r.updated_at,
      }));

      // AUDIT fix B5: every locked depreciation period and its ledger rows. Loaded the same way
      // as depreciation_rate_rules above -- a plain company-scoped SELECT, since both tables'
      // RLS already restricts rows to this company and there is no write path to guard here
      // (writes only ever happen through run_depreciation_period, see
      // supabase/23_depreciation_run.sql).
      const { data: dbDepPeriods, error: depPeriodErr } = await supabase
        .from('depreciation_periods').select('*').eq('company_id', currentCompany.id);
      if (depPeriodErr) console.error('Failed to load depreciation periods', depPeriodErr);
      const depreciationPeriods: DepreciationPeriod[] = (dbDepPeriods || []).map((r: any) => ({
        id: r.id,
        rateType: r.rate_type,
        periodType: r.period_type,
        periodKey: r.period_key,
        periodStart: r.period_start,
        periodEnd: r.period_end,
        lockedAt: r.locked_at,
        lockedBy: r.locked_by,
      }));

      const { data: dbDepLedger, error: depLedgerErr } = await supabase
        .from('depreciation_ledger').select('*').eq('company_id', currentCompany.id);
      if (depLedgerErr) console.error('Failed to load depreciation ledger', depLedgerErr);
      const depreciationLedger: DepreciationLedgerEntry[] = (dbDepLedger || []).map((r: any) => ({
        id: r.id,
        periodId: r.period_id,
        assetId: r.asset_id,
        method: r.method,
        openingValue: Number(r.opening_value),
        charge: Number(r.charge),
        closingValue: Number(r.closing_value),
      }));

      // AUDIT fix D1 (Code Review and Change Report, Phase 2, scoped to Purchase Orders): POs are
      // no longer in DOC_COLLECTIONS / fetchAppRecords -- they're loaded straight from their own
      // typed tables (supabase/27_typed_purchase_orders.sql), the same pattern used just above for
      // depreciation_rate_rules/depreciation_periods/depreciation_ledger and for assets below: a
      // plain company-scoped SELECT, mapped into the exact camelCase PurchaseOrder/
      // PurchaseOrderLine shape every other part of the app already expects, then registered with
      // the sync engine at the version it was actually read at.
      const { data: dbPos, error: poErr } = await supabase
        .from('purchase_orders').select('*, purchase_order_lines(*)').eq('company_id', currentCompany.id);
      if (cancelled) return;
      if (poErr) {
        console.error('Failed to load purchase orders', poErr);
        const missing = poErr.code === '42P01' || poErr.code === 'PGRST205';
        if (missing) setSyncError('The database table "purchase_orders" is missing its D1 columns. Run supabase/27_typed_purchase_orders.sql in the Supabase SQL editor, then reload.');
      }
      const loadedPurchaseOrders: PurchaseOrder[] = (dbPos || []).map((row: any) => {
        const po: PurchaseOrder = {
          id: row.id, poNo: row.po_no, prId: row.pr_id || undefined, prNo: row.pr_no || undefined,
          isEmergencyPurchase: row.is_emergency_purchase || undefined,
          emergencyJustification: row.emergency_justification || undefined,
          vendorId: row.vendor_id, status: row.status, approvals: row.approvals || [],
          orderDate: row.order_date, expectedDeliveryDate: row.expected_delivery_date,
          deliverToLocationId: row.deliver_to_location_id, departmentId: row.department_id,
          lines: (row.purchase_order_lines || []).map((l: any) => ({
            id: l.id, categoryId: l.category_id, variantId: l.variant_id || undefined,
            description: l.description, quantity: Number(l.quantity), unitPrice: Number(l.unit_price),
            taxPercent: Number(l.tax_percent), taxCodeId: l.tax_code_id || undefined,
            receivedQty: Number(l.received_qty),
          })),
          subTotal: Number(row.sub_total), taxTotal: Number(row.tax_total), grandTotal: Number(row.grand_total),
          interState: row.inter_state ?? undefined,
          cgstTotal: row.cgst_total != null ? Number(row.cgst_total) : undefined,
          sgstTotal: row.sgst_total != null ? Number(row.sgst_total) : undefined,
          igstTotal: row.igst_total != null ? Number(row.igst_total) : undefined,
          paymentTerms: row.payment_terms, warrantyTerms: row.warranty_terms,
          createdById: row.created_by_id, remarks: row.remarks || undefined,
        };
        syncEngine?.registerPurchaseOrder(po, row.version);
        return po;
      });

      // AUDIT fix D1 (Code Review and Change Report, Phase 2, GRNs and Disposals): same pattern
      // as purchase_orders above -- see supabase/28_typed_grns_and_disposals.sql. GRNs are never
      // in DOC_COLLECTIONS/fetchAppRecords any more either.
      const { data: dbGrns, error: grnErr } = await supabase
        .from('grns').select('*, grn_lines(*)').eq('company_id', currentCompany.id);
      if (cancelled) return;
      if (grnErr) {
        console.error('Failed to load GRNs', grnErr);
        const missing = grnErr.code === '42P01' || grnErr.code === 'PGRST205';
        if (missing) setSyncError('The database table "grns" is missing its D1 columns. Run supabase/28_typed_grns_and_disposals.sql in the Supabase SQL editor, then reload.');
      }
      const loadedGrns: Grn[] = (dbGrns || []).map((row: any) => {
        const grn: Grn = {
          id: row.id, grnNo: row.grn_no, poId: row.po_id, poNo: row.po_no, vendorId: row.vendor_id,
          receivedOn: row.received_date, receivedById: row.received_by_id, locationId: row.location_id,
          departmentId: row.department_id, invoiceNo: row.invoice_no, invoiceDate: row.invoice_date,
          invoiceValue: Number(row.invoice_value), invoiceTaxAmount: row.invoice_tax_amount != null ? Number(row.invoice_tax_amount) : undefined,
          lines: (row.grn_lines || []).map((l: any): GrnLine => ({
            id: l.id, poLineId: l.po_line_id, categoryId: l.category_id, variantId: l.variant_id || undefined,
            description: l.description, orderedQty: Number(l.ordered_qty), receivedQty: Number(l.received_qty),
            acceptedQty: Number(l.accepted_qty), rejectedQty: Number(l.rejected_qty), unitPrice: Number(l.unit_price),
            taxCodeId: l.tax_code_id || undefined, taxPercent: l.tax_percent != null ? Number(l.tax_percent) : undefined,
            serialNumbers: l.serial_numbers || [], remarks: l.remarks || undefined,
            rejectionStatus: l.rejection_status || undefined, debitNoteNo: l.debit_note_no || undefined,
            rejectionRemarks: l.rejection_remarks || undefined, rejectionResolvedOn: l.rejection_resolved_on || undefined,
          })),
          status: row.status, inspectionRemarks: row.inspection_remarks || undefined,
          createdAssetIds: row.created_asset_ids || [], costComponents: row.cost_components || undefined,
        };
        syncEngine?.registerGrn(grn, row.version);
        return grn;
      });

      const { data: dbDisposals, error: disposalErr } = await supabase
        .from('disposals').select('*, disposal_lines(*)').eq('company_id', currentCompany.id);
      if (cancelled) return;
      if (disposalErr) {
        console.error('Failed to load disposals', disposalErr);
        const missing = disposalErr.code === '42P01' || disposalErr.code === 'PGRST205';
        if (missing) setSyncError('The database table "disposals" is missing its D1 columns. Run supabase/28_typed_grns_and_disposals.sql in the Supabase SQL editor, then reload.');
      }
      const loadedDisposals: Disposal[] = (dbDisposals || []).map((row: any) => {
        const disposal: Disposal = {
          id: row.id, disposalNo: row.disposal_no, mode: row.method as DisposalMode, status: row.status,
          approvals: row.approvals || [],
          lines: (row.disposal_lines || []).map((l: any) => ({
            assetId: l.asset_id, bookValue: Number(l.book_value),
            grossCost: l.gross_cost != null ? Number(l.gross_cost) : undefined,
            accumulatedDepreciation: l.accumulated_depreciation != null ? Number(l.accumulated_depreciation) : undefined,
            realisedValue: Number(l.realised_value), taxAmount: l.tax_amount != null ? Number(l.tax_amount) : undefined,
            remarks: l.remarks || undefined,
          })),
          buyerName: row.buyer_name || undefined, buyerContact: row.buyer_contact || undefined,
          taxCodeId: row.tax_code_id || undefined,
          totalBookValue: Number(row.total_book_value ?? 0),
          totalGrossCost: row.total_gross_cost != null ? Number(row.total_gross_cost) : undefined,
          totalAccumulatedDepreciation: row.total_accumulated_depreciation != null ? Number(row.total_accumulated_depreciation) : undefined,
          totalRealisedValue: Number(row.total_realised_value ?? 0),
          totalTaxAmount: row.total_tax_amount != null ? Number(row.total_tax_amount) : undefined,
          gainLoss: Number(row.gain_loss ?? 0), reason: row.reason, requestedById: row.requested_by_id,
          requestedOn: row.requested_on, disposalDate: row.disposal_date || undefined,
          invoiceNo: row.invoice_no || undefined, gatePassId: row.gate_pass_id || undefined,
          gatePassNo: row.gate_pass_no || undefined,
        };
        syncEngine?.registerDisposal(disposal, row.version);
        return disposal;
      });

      const loadedAssets = (dbAssets || []).map(row => {
        let asset = rowToAsset(row);
        const meta = metaById.get(asset.id);
        if (meta) {
          asset = { ...asset, history: meta.history || [], disposal: meta.disposal, amcContractId: meta.amcContractId ?? asset.amcContractId, costBreakdown: meta.costBreakdown };
        }
        // AUDIT fix A7: register the version each row/meta blob was actually read at, not the
        // default of 1, so the next edit's optimistic-concurrency check is against the truth.
        syncEngine?.registerAssetRow(asset, row.version);
        if (meta) syncEngine?.registerAssetMeta(asset, metaVersionById.get(asset.id));
        return asset;
      });

      setState(prev => {
        const next: any = {
          ...prev,
          depreciationRateRules: depRateErr ? prev.depreciationRateRules : depreciationRateRules,
          depreciationPeriods: depPeriodErr ? prev.depreciationPeriods : depreciationPeriods,
          depreciationLedger: depLedgerErr ? prev.depreciationLedger : depreciationLedger,
        };
        // This load runs once per company switch, but it's several sequential round-trips
        // (locations, categories, ..., then this final app_records/assets fetch) and the app is
        // fully interactive the whole time -- nothing blocks a fast admin from opening Settings
        // and saving a new numbering prefix, or creating assets, before this very last step
        // resolves. Only apply what THIS fetch loaded for counters/numberingRules if nothing has
        // changed them locally since mount (still the untouched EMPTY_STATE default): otherwise
        // this stale, already-superseded DB snapshot would silently overwrite the save the user
        // already made and saw take effect, reverting it the instant this promise finally settles
        // (e.g. losing a just-saved Asset Tag prefix with no error or warning). When we skip
        // applying it, we also leave it un-registered with the sync engine (see above), so the
        // normal change-detection scan treats the user's local value as new and persists it.
        next.counters = prev.counters === EMPTY_STATE.counters ? counters : prev.counters;
        next.numberingRules = prev.numberingRules === EMPTY_STATE.numberingRules ? numberingRules : prev.numberingRules;
        if (dbAssets) next.assets = loadedAssets;
        if (dbActivity) next.activity = loadedActivity;
        // AUDIT fix D1 (scoped to Purchase Orders): purchaseOrders is populated from the typed-
        // table load above instead of byCollection -- see the DOC_COLLECTIONS comment in
        // dbSync.ts for why it's no longer in that array.
        if (dbPos) next.purchaseOrders = loadedPurchaseOrders;
        // AUDIT fix D1 (GRNs and Disposals): same reasoning as purchaseOrders above.
        if (dbGrns) next.grns = loadedGrns;
        if (dbDisposals) next.disposals = loadedDisposals;
        for (const c of DOC_COLLECTIONS) next[c] = recErr ? prev[c] : (byCollection[c] || []);
        return next as AssetState;
      });

      // From here on every change made in the app is written to the database.
      if (syncEngine && !recErr && !assetErr && !poErr && !grnErr && !disposalErr) syncEngine.loaded = true;
      // A failed RELOAD must not leave saving switched off for the rest of the session.
      else if (syncEngine && wasLoaded) syncEngine.loaded = true;
    };

    fetchCompanyData().finally(() => { if (!cancelled) perfEnd('company-load'); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCompany?.id, setState, reloadTick]);

  const me = useMemo(() => state.employees.find(e => e.id === currentUser.employeeId), [state.employees, currentUser]);

  // AUDIT fix A2: activity entries are now written straight to the append-only `activity_log`
  // table (see supabase/19_immutable_activity_log.sql) instead of the generic, freely-editable
  // app_records JSON blob they used to live in. A row written this way can never be edited or
  // deleted afterward -- not even by this same function -- by RLS policy (no UPDATE/DELETE
  // policy exists for the table at all) and its actor/timestamp are forced server-side by a
  // trigger, not trusted from whatever this call happens to pass. The local optimistic entry
  // below keeps the UI feeling instant; it's cosmetic only -- the insert is what actually counts,
  // and every full reload replaces this array with the server's canonical rows.
  const log = useCallback((entry: Omit<ActivityEntry, 'id' | 'timestamp'>) => {
    setState(prev => ({ ...prev, activity: [activityEntry(entry), ...prev.activity].slice(0, 300) }));
    if (currentCompany) {
      supabase.from('activity_log').insert({
        company_id: currentCompany.id,
        actor: entry.actor,
        actor_role: entry.actorRole,
        action: entry.action,
        entity_type: entry.entityType,
        entity_id: entry.entityId,
        entity_no: entry.entityNo || null,
        summary: entry.summary,
        severity: entry.severity,
      }).then(({ error }) => {
        if (error) console.error('Failed to write activity_log entry', error);
      });
    }
  }, [setState, currentCompany]);

  const actorName = currentUser.name;
  const actorRole = currentUser.role;

  // -- Masters & Numbering --------------------------------------------------
  // AUDIT fix D4 ("God-file store ... Fix: split by domain with a service layer"): these two
  // domains now live in their own files under store/slices/ -- see store/slices/README.md for
  // what else is (and isn't) split out this way, and why. Every function below is returned with
  // the exact same name and signature it always had, so this is purely a file-organization
  // change: no page's useAssetStore() call needed to change.
  const { saveCategory, saveVariant, saveLocation, saveDepartment, saveVendor, deleteVendor, deleteDepartment, saveEmployee, deleteEmployee, deleteCategory, deleteLocation } =
    useMastersSlice(state, setState, currentCompany);
  const { drawCounter, drawDocNo } = useNumbering(currentCompany);

  // -- Asset register ------------------------------------------------------

  const createAssetManually = useCallback(async (draft: Omit<Asset, 'id' | 'history'>): Promise<{ ok: boolean; id?: string; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };

    // AUDIT fix B3: block capitalising something the category's own threshold says shouldn't be
    // a tracked fixed asset at all, before anything else (tag draw, DB insert) happens.
    const category = state.categories.find(c => c.id === draft.categoryId);
    const thresholdError = belowCapitalizationThreshold(draft.purchaseCost, category);
    if (thresholdError) return { ok: false, error: thresholdError };

    // Auto-generate a tag that continues the company-wide running sequence (the same scheme
    // GRN receipts and CWIP capitalisation now use too) whenever the admin leaves Asset Tag
    // blank, wrapped in whatever prefix/suffix is configured on the Settings page -- e.g.
    // "AST-" + "0002" -> AST-0002. A tag typed in by hand is left exactly as entered (already
    // wrapped by the same rule via CodeField's onBlur in the form).
    //
    // AUDIT fix A6: the sequence number itself now comes from drawCounter, which draws it
    // atomically on the server (supabase/21_atomic_document_counters.sql) -- no more seeding a
    // local counter from the current asset list on every call.
    const manualAssetTag = draft.assetTag?.trim();
    let assetTag = manualAssetTag;

    const buildPayload = (tag: string) => ({
      company_id: currentCompany.id,
      name: draft.name,
      asset_tag: tag,
      category_id: draft.categoryId,
      variant_id: draft.variantId || null,
      serial_number: draft.serialNumber || null,
      status: draft.status,
      condition: draft.condition,
      criticality: draft.criticality,
      department_id: draft.departmentId,
      location_id: draft.locationId,
      sub_location: draft.subLocation || null,
      vendor_id: draft.vendorId || null,
      purchase_date: draft.purchaseDate,
      capitalized_on: draft.capitalizedOn,
      purchase_cost: draft.purchaseCost,
      useful_life_years: draft.usefulLifeYears,
      salvage_value_pct: draft.salvageValuePct,
      depreciation_method: draft.depreciationMethod,
      // AUDIT fix C9 ("leased-in and loaned-out assets"): supabase/
      // 36_asset_ownership_and_carrying_value.sql's new columns.
      ownership_type: draft.ownershipType || null,
      lessor_name: draft.lessorName || null,
      lease_start_date: draft.leaseStartDate || null,
      lease_end_date: draft.leaseEndDate || null,
      monthly_lease_rent: draft.monthlyLeaseRent ?? null,
    });

    let data: { id: string; version?: number } | null = null;
    let error: { code?: string; message?: string } | null = null;

    // Up to 3 attempts: each draws a FRESH number from the atomic counter, so a 23505 here would
    // mean something outside this scheme (a hand-typed tag, old data) happens to collide with the
    // drawn number -- vanishingly unlikely after the 21_atomic_document_counters.sql backfill,
    // but cheap to retry rather than fail the whole save over.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!manualAssetTag) {
        const seq = await drawCounter(ASSET_TAG_SEQUENCE_KEY);
        assetTag = applyNumberingRule(state.numberingRules.assetTag, String(seq));
      }

      const res = await supabase.from('assets').insert(buildPayload(assetTag!)).select().single();
      data = res.data;
      error = res.error;

      if (!error) break;
      if (error.code !== '23505' || manualAssetTag) break; // only retry auto-generated tags on a dup-key conflict
    }

    if (error || !data) {
      console.error("Failed to create asset in Supabase:", error);
      return { ok: false, error: error?.message || 'Failed to create asset in the database.' };
    } else {
      const asset: Asset = {
        ...draft,
        assetTag: assetTag!,
        id: data.id,
        history: [{ id: uid('evt'), date: today(), type: AssetEventType.Created, title: 'Asset registered', detail: 'Manually added to register', actor: actorName }]
      };
      // AUDIT fix A7: this asset was just inserted directly (not via the SyncEngine), so
      // `data.version` is the real starting version (1, from the column default) rather than
      // the registerAssetRow default -- register it so the next edit's optimistic-concurrency
      // check is correct from the start.
      syncEngine?.registerAssetRow(asset, data.version);
      setState(prev => ({ ...prev, assets: [asset, ...prev.assets] }));
      log({ actor: actorName, actorRole, action: 'Asset Created', entityType: 'Asset', entityId: data.id, summary: `Manually registered asset ${draft.name}`, severity: 'info' });
      return { ok: true, id: data.id };
    }
  }, [setState, log, actorName, actorRole, currentCompany, syncEngine, state.numberingRules, state.categories, drawCounter]);

  const bulkUploadAssets = useCallback(async (drafts: Omit<Asset, 'id' | 'history'>[], fileName?: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };

    // Master records must already be saved in Supabase (real UUIDs) before assets can reference them.
    const badRef = drafts.findIndex(a => !isUuid(a.categoryId) || !isUuid(a.locationId) || !isUuid(a.departmentId));
    if (badRef >= 0) {
      const msg = `Row ${badRef + 1} references a category/location/department that is not saved in the database yet. Re-save it under Masters, or reload the page.`;
      console.error(msg, drafts[badRef]);
      return { ok: false, error: msg };
    }

    // AUDIT fix B3: a CSV import is the easiest way for a low-value purchase to slip into the
    // Fixed Asset Register unnoticed -- nobody reviews it row by row the way a manual add gets
    // reviewed. Reject the whole batch up front (rather than silently skipping rows) so the
    // uploader corrects the sheet instead of wondering why some rows are missing afterwards.
    const belowThreshold = drafts.findIndex(a => belowCapitalizationThreshold(a.purchaseCost, state.categories.find(c => c.id === a.categoryId)));
    if (belowThreshold >= 0) {
      const msg = `Row ${belowThreshold + 1}: ${belowCapitalizationThreshold(drafts[belowThreshold].purchaseCost, state.categories.find(c => c.id === drafts[belowThreshold].categoryId))}`;
      return { ok: false, error: msg };
    }

    // Record this upload under Asset Upload History (same `upload_history` table Masters already
    // uses) *before* inserting the assets, so every asset created below can carry its id and the
    // whole batch can later be deleted as one unit from the Asset Register -- deleting this row
    // cascades (ON DELETE CASCADE, see supabase/15_asset_uploads.sql) and removes every asset that
    // was created from it. Not fatal if this insert fails (e.g. older DB without the table/migration
    // applied yet) -- the assets themselves still get created, they just won't be grouped under a
    // deletable batch.
    let uploadId: string | undefined;
    const { data: historyRow, error: historyError } = await supabase
      .from('upload_history')
      .insert({ entity_type: 'Assets', file_name: fileName || 'assets.csv', record_count: drafts.length, created_by: currentUser.id, company_id: currentCompany.id })
      .select()
      .single();
    if (historyError) {
      console.warn('Could not create an Asset Upload History record (assets will still be created without one):', historyError);
    } else {
      uploadId = historyRow?.id;
    }

    // Each row carries its own client-generated id into the insert, rather than letting Postgres
    // assign one and zipping the response back to `drafts` by array position afterwards — a
    // multi-row `INSERT ... RETURNING` is not contractually guaranteed to preserve input order,
    // so matching by index could silently attach one row's returned id/capitalized values to a
    // DIFFERENT row's name/serial/criticality on the rare occasion the order doesn't match.
    // Matching by this id is correct regardless of what order Postgres returns rows in.
    // A blank Asset Tag cell means "number this one for me": it is drawn from the same company-wide
    // sequence and wrapped in the Settings prefix/suffix, exactly like the manual Add Asset form.
    // (The column is NOT NULL, so a blank used to be sent as null and the whole batch was refused.)
    const baseDrafts = drafts.map(a => ({ ...a, id: uid('asset'), uploadId }));
    const typedTags = baseDrafts.map(a => (a.assetTag || '').trim().toLowerCase()).filter(Boolean);
    const dupTag = typedTags.find((t, i) => typedTags.indexOf(t) !== i);
    if (dupTag) {
      if (uploadId) await supabase.from('upload_history').delete().eq('id', uploadId);
      return { ok: false, error: `The asset tag '${dupTag.toUpperCase()}' appears more than once in this file. Each asset needs its own tag, or leave the cell blank to have one numbered automatically.` };
    }
    const needsTag = baseDrafts.some(a => !(a.assetTag || '').trim());
    const buildPayloads = (rows: typeof baseDrafts) => rows.map(a => {
      const cat = state.categories.find(c => c.id === a.categoryId);
      return {
        id: a.id,
        company_id: currentCompany.id,
        name: a.name,
        asset_tag: a.assetTag,
        category_id: a.categoryId,
        variant_id: a.variantId || null,
        serial_number: a.serialNumber || null,
        status: a.status,
        condition: a.condition,
        criticality: a.criticality,
        department_id: a.departmentId,
        location_id: a.locationId,
        sub_location: a.subLocation || null,
        vendor_id: a.vendorId || null,
        purchase_date: a.purchaseDate,
        capitalized_on: a.capitalizedOn || a.purchaseDate,
        purchase_cost: a.purchaseCost,
        useful_life_years: a.usefulLifeYears ?? cat?.usefulLifeYears ?? 5,
        salvage_value_pct: a.salvageValuePct ?? cat?.salvageValuePct ?? 5,
        depreciation_method: a.depreciationMethod ?? cat?.depreciationMethod,
        upload_id: uploadId || null,
      };
    });

    // Up to 3 attempts; only auto-numbered rows get fresh numbers on a retry (a collision with a
    // tag someone typed by hand, 23505). Typed tags are never altered.
    let draftsWithId = baseDrafts;
    let data: any[] | null = null;
    let error: { code?: string; message?: string } | null = null;
    for (let attempt = 0; attempt < (needsTag ? 3 : 1); attempt += 1) {
      const numbered: typeof baseDrafts = [];
      for (const a of baseDrafts) {
        if ((a.assetTag || '').trim()) { numbered.push({ ...a, assetTag: a.assetTag.trim() }); continue; }
        const seq = await drawCounter(ASSET_TAG_SEQUENCE_KEY); // sequential: one number per row, in file order
        numbered.push({ ...a, assetTag: applyNumberingRule(state.numberingRules.assetTag, String(seq)) });
      }
      draftsWithId = numbered;
      const res = await supabase.from('assets').insert(buildPayloads(draftsWithId)).select();
      data = res.data as any[] | null; error = res.error;
      if (!error || error.code !== '23505') break;
    }

    if (error || !data) {
      console.error("Failed to bulk upload assets to Supabase:", error);
      // Roll back the just-created upload_history row so a failed batch doesn't leave a ghost
      // entry (0 assets, nothing to delete) sitting in Asset Upload History.
      if (uploadId) await supabase.from('upload_history').delete().eq('id', uploadId);
      return { ok: false, error: friendlyDbMessage(error?.message || 'Unknown database error.', error) };
    }

    const byId = new Map(data.map(d => [d.id, d]));
    const newAssets: Asset[] = draftsWithId.map(draft => {
      const d = byId.get(draft.id);
      return {
        ...draft,
        capitalizedOn: d?.capitalized_on ?? draft.capitalizedOn,
        usefulLifeYears: d ? Number(d.useful_life_years) : draft.usefulLifeYears,
        salvageValuePct: d ? Number(d.salvage_value_pct) : draft.salvageValuePct,
        depreciationMethod: d?.depreciation_method ?? draft.depreciationMethod,
        history: [{ id: uid('evt'), date: today(), type: AssetEventType.Created, title: 'Asset bulk uploaded', detail: 'Imported via CSV', actor: actorName }]
      };
    });

    // AUDIT fix A7: these rows were just inserted directly, so register each one's real
    // starting version (the `version` column default of 1) rather than leaving it unset.
    newAssets.forEach(a => syncEngine?.registerAssetRow(a, byId.get(a.id)?.version));
    setState(prev => ({ ...prev, assets: [...newAssets, ...prev.assets] }));
    log({ actor: actorName, actorRole, action: 'Bulk Upload', entityType: 'Asset', entityId: 'bulk', summary: `Bulk imported ${drafts.length} assets`, severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentCompany, currentUser, state.categories, state.numberingRules, drawCounter, syncEngine]);

  // AUDIT fix C9 ("asset split or merge", the tenth and final C9 capability). See
  // lib/assetSplitMerge.ts's own header for the full writeup and disclosed scope cuts. Both
  // actions insert the brand-new asset row(s) directly (same client-generated-id pattern
  // bulkUploadAssets above uses), then fold the new row(s) in alongside an ordinary setState
  // update to the existing parent/source row(s) -- that existing-row update needs no separate
  // Supabase call of its own, since the generic sync engine (see the useEffect wiring this
  // provider's syncEngine.scan to every state change) already picks up and persists any change
  // to an existing assets row, exactly as completeReplacement/completeDisposal above rely on it
  // to for their own old-asset status changes.
  const splitAsset = useCallback(async (parentId: string, parts: SplitPartDraft[]): Promise<{ ok: boolean; error?: string; childIds?: string[] }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const parent = state.assets.find(a => a.id === parentId);
    if (!parent) return { ok: false, error: 'Asset not found.' };
    if (!isSplittableOrMergeable(parent)) return { ok: false, error: `This asset is ${parent.status.toLowerCase()} and cannot be split.` };
    // Bug fix (audit finding #8): an asset held by an open transfer / gate pass / disposal /
    // replacement / checked-out reservation, or carrying a booking, must not be split.
    const splitLock = findFirstLockedAsset([parentId], state);
    if (splitLock) return { ok: false, error: `${parent.assetTag} is already in ${describeLock(splitLock.refs)}. Close or cancel that first.` };
    if (activeReservationFor(parentId, state.assetReservations)) return { ok: false, error: `${parent.assetTag} has an active reservation. Cancel or return it first.` };

    const existingTags = new Set(state.assets.map(a => a.assetTag.toLowerCase()));
    const validation = validateSplitDraft(parts, existingTags);
    if (!validation.ok) return validation;

    const allocations = allocateSplitCost(parent.purchaseCost, parts.length);
    const childDrafts = parts.map((part, i) => ({
      id: uid('asset'),
      assetTag: part.assetTag.trim(),
      name: part.name?.trim() || parent.name,
      categoryId: parent.categoryId, variantId: parent.variantId, serialNumber: parent.serialNumber,
      status: parent.status, condition: parent.condition, criticality: parent.criticality,
      custodianId: parent.custodianId, departmentId: parent.departmentId, locationId: parent.locationId, subLocation: parent.subLocation,
      vendorId: parent.vendorId, purchaseDate: parent.purchaseDate, capitalizedOn: parent.capitalizedOn, purchaseCost: allocations[i],
      usefulLifeYears: parent.usefulLifeYears, salvageValuePct: parent.salvageValuePct, depreciationMethod: parent.depreciationMethod,
      parentAssetId: parent.id,
    }));

    const dbPayloads = childDrafts.map(d => ({
      id: d.id, company_id: currentCompany.id, name: d.name, asset_tag: d.assetTag, category_id: d.categoryId,
      variant_id: d.variantId || null, serial_number: d.serialNumber || null, status: d.status, condition: d.condition,
      criticality: d.criticality, custodian_id: d.custodianId || null, department_id: d.departmentId, location_id: d.locationId,
      sub_location: d.subLocation || null, vendor_id: d.vendorId || null, purchase_date: d.purchaseDate, capitalized_on: d.capitalizedOn,
      purchase_cost: d.purchaseCost, useful_life_years: d.usefulLifeYears, salvage_value_pct: d.salvageValuePct,
      depreciation_method: d.depreciationMethod, parent_asset_id: d.parentAssetId,
    }));

    const { data, error } = await supabase.from('assets').insert(dbPayloads).select();
    if (error || !data) {
      console.error('Failed to split asset in Supabase:', error);
      return { ok: false, error: error?.message || 'Unknown database error.' };
    }

    const byId = new Map(data.map((d: any) => [d.id, d]));
    const childAssets: Asset[] = childDrafts.map(draft => {
      const d = byId.get(draft.id);
      return {
        ...draft,
        capitalizedOn: d?.capitalized_on ?? draft.capitalizedOn,
        history: [{ id: uid('evt'), date: today(), type: AssetEventType.Created, title: 'Asset registered', detail: describeChildCreated(parent.assetTag), actor: actorName }],
      };
    });
    const childIds = childAssets.map(a => a.id);
    childAssets.forEach(a => syncEngine?.registerAssetRow(a, byId.get(a.id)?.version));

    setState(prev => ({
      ...prev,
      assets: [
        ...childAssets,
        ...prev.assets.map(a => (a.id === parentId
          ? pushHistory(
            { ...a, status: AssetStatus.Split, splitIntoAssetIds: childIds },
            { date: today(), type: AssetEventType.AssetSplit, title: 'Asset split', detail: describeSplit(a.assetTag, childAssets.map(c => c.assetTag)), actor: actorName },
          )
          : a)),
      ],
    }));
    log({ actor: actorName, actorRole, action: 'Asset split', entityType: 'Asset', entityId: parentId, summary: describeSplit(parent.assetTag, childAssets.map(c => c.assetTag)), severity: 'info' });
    return { ok: true, childIds };
  }, [setState, log, actorName, actorRole, currentCompany, syncEngine, state.assets]);

  const mergeAssets = useCallback(async (sourceIds: string[], draft: { assetTag: string; name?: string }): Promise<{ ok: boolean; error?: string; id?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const sources = sourceIds.map(sid => state.assets.find(a => a.id === sid)).filter((a): a is Asset => !!a);
    if (sources.length !== sourceIds.length) return { ok: false, error: 'One or more selected assets could not be found.' };
    const ineligible = sources.find(a => !isSplittableOrMergeable(a));
    if (ineligible) return { ok: false, error: `${ineligible.assetTag} is ${ineligible.status.toLowerCase()} and cannot be merged.` };
    // Bug fix (audit finding #8): same open-document and reservation guard as splitAsset.
    const mergeLock = findFirstLockedAsset(sourceIds, state);
    if (mergeLock) {
      const tag = state.assets.find(a => a.id === mergeLock.assetId)?.assetTag || mergeLock.assetId;
      return { ok: false, error: `${tag} is already in ${describeLock(mergeLock.refs)}. Close or cancel that first.` };
    }
    const bookedSource = sources.find(a => activeReservationFor(a.id, state.assetReservations));
    if (bookedSource) return { ok: false, error: `${bookedSource.assetTag} has an active reservation. Cancel or return it first.` };

    const existingTags = new Set(state.assets.map(a => a.assetTag.toLowerCase()));
    const validation = validateMergeDraft(sourceIds, draft.assetTag, existingTags);
    if (!validation.ok) return validation;

    const template = sources[0];
    const id = uid('asset');
    const assetTag = draft.assetTag.trim();
    const name = draft.name?.trim() || template.name;
    const purchaseCost = mergedCost(sources);

    const dbPayload = {
      id, company_id: currentCompany.id, name, asset_tag: assetTag, category_id: template.categoryId,
      variant_id: template.variantId || null, serial_number: template.serialNumber || null, status: template.status,
      condition: template.condition, criticality: template.criticality, custodian_id: template.custodianId || null,
      department_id: template.departmentId, location_id: template.locationId, sub_location: template.subLocation || null,
      vendor_id: template.vendorId || null, purchase_date: template.purchaseDate, capitalized_on: template.capitalizedOn,
      purchase_cost: purchaseCost, useful_life_years: template.usefulLifeYears, salvage_value_pct: template.salvageValuePct,
      depreciation_method: template.depreciationMethod, merged_from_asset_ids: sourceIds,
    };

    const { data, error } = await supabase.from('assets').insert(dbPayload).select().single();
    if (error || !data) {
      console.error('Failed to merge assets in Supabase:', error);
      return { ok: false, error: error?.message || 'Unknown database error.' };
    }

    const resultAsset: Asset = {
      id, assetTag, name, categoryId: template.categoryId, variantId: template.variantId, serialNumber: template.serialNumber,
      status: template.status, condition: template.condition, criticality: template.criticality, custodianId: template.custodianId,
      departmentId: template.departmentId, locationId: template.locationId, subLocation: template.subLocation, vendorId: template.vendorId,
      purchaseDate: template.purchaseDate, capitalizedOn: data.capitalized_on ?? template.capitalizedOn, purchaseCost,
      usefulLifeYears: template.usefulLifeYears, salvageValuePct: template.salvageValuePct, depreciationMethod: template.depreciationMethod,
      mergedFromAssetIds: sourceIds,
      history: [{ id: uid('evt'), date: today(), type: AssetEventType.Created, title: 'Asset registered', detail: describeMergeResultCreated(sources.map(s => s.assetTag)), actor: actorName }],
    };
    syncEngine?.registerAssetRow(resultAsset, data.version);

    setState(prev => ({
      ...prev,
      assets: [
        resultAsset,
        ...prev.assets.map(a => (sourceIds.includes(a.id)
          ? pushHistory(
            { ...a, status: AssetStatus.Merged, mergedIntoAssetId: id },
            { date: today(), type: AssetEventType.AssetMerged, title: 'Asset merged', detail: describeMerge([a.assetTag], assetTag), actor: actorName },
          )
          : a)),
      ],
    }));
    log({ actor: actorName, actorRole, action: 'Assets merged', entityType: 'Asset', entityId: id, summary: describeMerge(sources.map(s => s.assetTag), assetTag), severity: 'info' });
    return { ok: true, id };
  }, [setState, log, actorName, actorRole, currentCompany, syncEngine, state.assets]);

  // AUDIT fix C9 ("reservation or check-out", the tenth and final C9 capability). See
  // lib/assetReservations.ts's own header for the full writeup and disclosed scope (no role-check
  // function here, same "operational telemetry" convention as recordMeterReading/
  // schedulePmMaintenance above -- gated purely by the calling page's own canEdit).
  const reserveAsset = useCallback((
    assetId: string,
    reservedForId: string,
    startDate: string,
    endDate: string,
    purpose?: string,
  ): { ok: boolean; error?: string } => {
    const asset = state.assets.find(a => a.id === assetId);
    if (!asset) return { ok: false, error: 'Asset not found.' };
    const validation = validateReservationDraft({ reservedForId, startDate, endDate });
    if (!validation.ok) return validation;
    const conflict = findConflictingReservation(assetId, startDate, endDate, state.assetReservations);
    if (conflict) return { ok: false, error: `This asset is already reserved/checked out from ${conflict.startDate} to ${conflict.endDate}.` };

    const reservation: AssetReservation = {
      id: uid('resv'), assetId, reservedForId, startDate, endDate, purpose,
      status: ReservationStatus.Reserved, createdById: currentUser.id, createdOn: today(),
    };
    setState(prev => ({
      ...prev,
      assetReservations: [reservation, ...prev.assetReservations],
      assets: prev.assets.map(a => (a.id === assetId
        ? pushHistory(a, { date: today(), type: AssetEventType.AssetReserved, title: 'Asset reserved', detail: describeReservation(reservation, state.employees), actor: actorName })
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Asset reserved', entityType: 'Asset', entityId: assetId, summary: describeReservation(reservation, state.employees), severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.assets, state.assetReservations, state.employees]);

  const checkOutReservation = useCallback((reservationId: string): { ok: boolean; error?: string } => {
    const reservation = state.assetReservations.find(r => r.id === reservationId);
    if (!reservation) return { ok: false, error: 'Reservation not found.' };
    if (reservation.status !== ReservationStatus.Reserved) return { ok: false, error: `This reservation is ${reservation.status.toLowerCase()} and cannot be checked out.` };

    // Bug fix (audit finding #8): checking out used to change nothing on the asset itself, so a
    // checked-out asset could simultaneously be transferred, put on a gate pass or disposed.
    // Now it must be free of other open documents, and it takes the asset's custody for the
    // duration (status On Loan, custodian = the person it is reserved for).
    const checkoutAsset = state.assets.find(a => a.id === reservation.assetId);
    if (!checkoutAsset) return { ok: false, error: 'Asset not found.' };
    if (checkoutAsset.status !== AssetStatus.InStore && checkoutAsset.status !== AssetStatus.InUse) {
      return { ok: false, error: `${checkoutAsset.assetTag} is ${checkoutAsset.status.toLowerCase()} and cannot be checked out.` };
    }
    const checkoutLock = findFirstLockedAsset([reservation.assetId], state);
    if (checkoutLock) return { ok: false, error: `${checkoutAsset.assetTag} is already in ${describeLock(checkoutLock.refs)}. Close or cancel that first.` };

    const checkedOutOn = today();
    setState(prev => ({
      ...prev,
      assetReservations: prev.assetReservations.map(r => (r.id === reservationId
        ? { ...r, status: ReservationStatus.CheckedOut, checkedOutOn, previousStatus: checkoutAsset.status, previousCustodianId: checkoutAsset.custodianId }
        : r)),
      assets: prev.assets.map(a => (a.id === reservation.assetId
        ? pushHistory(
          { ...a, status: AssetStatus.OnLoan, custodianId: reservation.reservedForId },
          { date: checkedOutOn, type: AssetEventType.AssetCheckedOut, title: 'Asset checked out', detail: describeReservation(reservation, state.employees), actor: actorName },
        )
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Asset checked out', entityType: 'Asset', entityId: reservation.assetId, summary: describeReservation(reservation, state.employees), severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, state.assetReservations, state.employees]);

  const checkInReservation = useCallback((reservationId: string): { ok: boolean; error?: string } => {
    const reservation = state.assetReservations.find(r => r.id === reservationId);
    if (!reservation) return { ok: false, error: 'Reservation not found.' };
    if (reservation.status !== ReservationStatus.CheckedOut) return { ok: false, error: `This reservation is ${reservation.status.toLowerCase()} and cannot be checked in.` };

    const returnedOn = today();
    setState(prev => ({
      ...prev,
      assetReservations: prev.assetReservations.map(r => (r.id === reservationId ? { ...r, status: ReservationStatus.Returned, returnedOn } : r)),
      assets: prev.assets.map(a => (a.id === reservation.assetId
        ? pushHistory(
          // Bug fix (audit finding #8): hand custody back to whoever had it before check-out.
          // Only restore if the asset is still On Loan from this checkout (nothing moved it since).
          a.status === AssetStatus.OnLoan
            ? { ...a, status: reservation.previousStatus ?? AssetStatus.InStore, custodianId: reservation.previousCustodianId }
            : a,
          { date: returnedOn, type: AssetEventType.AssetCheckedIn, title: 'Asset checked in', detail: describeReservation(reservation, state.employees), actor: actorName },
        )
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Asset checked in', entityType: 'Asset', entityId: reservation.assetId, summary: describeReservation(reservation, state.employees), severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, state.assetReservations, state.employees]);

  const cancelReservation = useCallback((reservationId: string): { ok: boolean; error?: string } => {
    const reservation = state.assetReservations.find(r => r.id === reservationId);
    if (!reservation) return { ok: false, error: 'Reservation not found.' };
    // Checked-out already means the asset physically moved -- that's ended via check-in, not a
    // cancellation, same reasoning a GatePass/Transfer already in flight can't just be deleted.
    if (reservation.status !== ReservationStatus.Reserved) return { ok: false, error: `This reservation is ${reservation.status.toLowerCase()} and cannot be cancelled.` };

    setState(prev => ({
      ...prev,
      assetReservations: prev.assetReservations.map(r => (r.id === reservationId ? { ...r, status: ReservationStatus.Cancelled } : r)),
      assets: prev.assets.map(a => (a.id === reservation.assetId
        ? pushHistory(a, { date: today(), type: AssetEventType.ReservationCancelled, title: 'Reservation cancelled', detail: describeReservation(reservation, state.employees), actor: actorName })
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Reservation cancelled', entityType: 'Asset', entityId: reservation.assetId, summary: describeReservation(reservation, state.employees), severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, state.assetReservations, state.employees]);

  const deleteAsset = useCallback(async (id: string, reason?: string): Promise<{ ok: boolean; archived?: boolean; error?: string }> => {
    // Don't delete (or archive) an asset something else is still actively pointing at -- that
    // would leave a service ticket, transfer, gate pass, replacement or disposal referencing an
    // asset that no longer exists, or is no longer in circulation. The same open-reference check
    // already shown to the admin in the asset drawer (see `openRefs` in AssetRegister.tsx) gates
    // this here.
    // AUDIT fix C1: the transfer/gatePass/replacement/disposal half of this now comes from the
    // shared lib/assetLock.ts module instead of its own separately-maintained copy of the same
    // filters -- service tickets stay a local check since they're outside the C1 lock's scope.
    const blockers: string[] = [];
    if (state.serviceTickets.some(t => t.assetId === id && ![DocStatus.Completed, DocStatus.Cancelled, DocStatus.Rejected].includes(t.status))) blockers.push('an open service ticket');
    blockers.push(...findOpenDocumentRefs(id, state).map(r => `an open ${r.collection === 'gatePasses' ? 'gate pass' : r.collection.slice(0, -1)}`));
    if (blockers.length > 0) {
      return { ok: false, error: `Cannot delete: this asset is referenced by ${blockers.join(', ')}. Close or cancel it first.` };
    }

    const asset = state.assets.find(a => a.id === id);
    if (!asset) return { ok: false, error: 'Asset not found.' };

    // AUDIT fix C7 ("Assets are hard deleted ... Fix: soft delete or archive after
    // capitalisation, and allow hard delete only for never-capitalised drafts"): an asset with
    // real history beyond its own creation is archived, not erased -- see
    // lib/assetArchive.ts's canHardDelete for why "no history beyond Created" is this app's
    // actual proxy for "never-capitalised draft".
    if (!canHardDelete(asset)) {
      if (!reason || !reason.trim()) return { ok: false, error: 'A reason is required to archive an asset.' };
      setState(prev => ({
        ...prev,
        assets: prev.assets.map(a => (a.id === id
          ? pushHistory(
            { ...a, archivedOn: today(), archivedBy: actorName, archivedReason: reason },
            { date: today(), type: AssetEventType.Updated, title: 'Asset archived', detail: reason, actor: actorName },
          )
          : a)),
      }));
      log({ actor: actorName, actorRole, action: 'Asset Archived', entityType: 'Asset', entityId: id, summary: reason, severity: 'warning' });
      return { ok: true, archived: true };
    }

    if (isUuid(id)) {
      const { data: del, error } = await supabase.from('assets').delete().eq('id', id).select('id');
      if (error) { console.error('Failed to delete asset', error); return { ok: false, error: error.message }; }
      if (!del || del.length === 0) return { ok: false, error: 'Delete was blocked by database permissions (only Admin/Management can delete assets).' };
      // Best-effort cleanup of the asset's history/meta doc in app_records -- an orphaned row here
      // is harmless cruft (nothing reads it without a matching asset), so a failure isn't fatal.
      if (currentCompany) {
        await supabase.from('app_records').delete().match({ company_id: currentCompany.id, collection: ASSET_META_COLLECTION, id });
      }
    }

    setState(prev => ({
      ...prev,
      assets: prev.assets.filter(a => a.id !== id),
      components: prev.components.filter(c => c.assetId !== id),
    }));
    log({ actor: actorName, actorRole, action: 'Asset Deleted', entityType: 'Asset', entityId: id, summary: 'Asset permanently deleted from the register.', severity: 'warning' });
    return { ok: true, archived: false };
  }, [setState, log, actorName, actorRole, currentCompany, state]);

  // AUDIT fix C7: undoes an archive -- without this, archiving would be a one-way trap (the old
  // hard delete was at least honest about being final; a soft delete that can't be undone through
  // the UI is worse, not better).
  const restoreAsset = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
    const asset = state.assets.find(a => a.id === id);
    if (!asset) return { ok: false, error: 'Asset not found.' };
    if (!asset.archivedOn) return { ok: false, error: 'This asset is not archived.' };
    setState(prev => ({
      ...prev,
      assets: prev.assets.map(a => (a.id === id
        ? pushHistory(
          { ...a, archivedOn: undefined, archivedBy: undefined, archivedReason: undefined },
          { date: today(), type: AssetEventType.Updated, title: 'Asset restored', detail: 'Restored from the archive.', actor: actorName },
        )
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Asset Restored', entityType: 'Asset', entityId: id, summary: 'Restored from the archive.', severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, state.assets]);

  const deleteAssetUploadBatch = useCallback(async (uploadId: string): Promise<{ ok: boolean; error?: string }> => {
    // Deletes the upload_history row for this batch; ON DELETE CASCADE on assets.upload_id (see
    // supabase/15_asset_uploads.sql) removes every asset created from that sheet along with it.
    // Unlike a single asset delete, this intentionally does NOT check for open references on each
    // asset first -- the admin is explicitly undoing an entire erroneous upload, and a reference
    // left dangling by that is the same tradeoff the existing Masters "delete upload" already makes.
    const { data: del, error } = await supabase.from('upload_history').delete().eq('id', uploadId).select('id');
    if (error) { console.error('Failed to delete asset upload batch', error); return { ok: false, error: error.message }; }
    if (!del || del.length === 0) return { ok: false, error: 'Delete was blocked by database permissions (only Admin/Management can delete uploads).' };

    const removedIds = new Set(state.assets.filter(a => a.uploadId === uploadId).map(a => a.id));
    setState(prev => ({
      ...prev,
      assets: prev.assets.filter(a => a.uploadId !== uploadId),
      components: prev.components.filter(c => !removedIds.has(c.assetId)),
    }));
    log({ actor: actorName, actorRole, action: 'Asset Upload Deleted', entityType: 'Asset', entityId: uploadId, summary: `Deleted an asset upload batch and the ${removedIds.size} asset(s) it created.`, severity: 'warning' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, state.assets]);

  const addComponent = useCallback((assetId: string, component: Omit<AssetComponent, 'id' | 'assetId'>) => {
    const row: AssetComponent = { ...component, id: uid('comp'), assetId };
    setState(prev => ({
      ...prev,
      components: [row, ...prev.components],
      assets: prev.assets.map(a =>
        a.id === assetId
          ? pushHistory(a, { date: today(), type: AssetEventType.ComponentAdded, title: `${component.name} added`, detail: component.remarks || 'Component recorded against asset.', actor: actorName })
          : a,
      ),
    }));
    log({ actor: actorName, actorRole, action: 'Component added', entityType: 'Asset', entityId: assetId, summary: `Added component "${component.name}".`, severity: 'info' });
  }, [setState, log, actorName, actorRole]);

  const retireComponent = useCallback((assetId: string, componentId: string, status: ComponentStatus.Removed | ComponentStatus.Faulty) => {
    setState(prev => ({
      ...prev,
      components: prev.components.map(c => (c.id === componentId ? { ...c, status, removedOn: status === ComponentStatus.Removed ? today() : c.removedOn } : c)),
      assets: prev.assets.map(a =>
        a.id === assetId
          ? pushHistory(a, { date: today(), type: AssetEventType.ComponentRemoved, title: 'Component update', detail: `Component marked ${status}.`, actor: actorName })
          : a,
      ),
    }));
  }, [setState, actorName]);

  // AUDIT fix B10 (Code Review and Change Report, Phase 1): "Financial fields are freely
  // editable after capitalisation ... updateAssetFields accepts any patch (cost, capitalisation
  // date, method, life) with no approval and the history entry says only that the asset was
  // updated." A patch touching any field lib/assetFieldLock.ts treats as financial is now
  // checked -- reason required, approving role required -- BEFORE setState, same as every other
  // guard in this file; an ordinary (non-financial) edit is unaffected and still needs neither.
  const updateAssetFields = useCallback((
    assetId: string,
    patch: Partial<Asset>,
    note?: string,
    reason?: string,
  ): { ok: boolean; error?: string } => {
    const financialFields = financialFieldsInPatch(patch);
    const guardError = guardFinancialFieldEdit(financialFields, actorRole, reason);
    if (guardError) return { ok: false, error: guardError };

    // Renaming the asset ID: it must stay unique within the company (archived assets count too).
    let tagChange: { from: string; to: string } | null = null;
    if (patch.assetTag !== undefined) {
      const current = state.assets.find(a => a.id === assetId);
      if (!current) return { ok: false, error: 'Asset not found.' };
      const next = normaliseTag(patch.assetTag);
      if (next !== current.assetTag) {
        const err = validateTag(next, state.assets.filter(a => a.id !== assetId).map(a => a.assetTag));
        if (err) return { ok: false, error: err };
        tagChange = { from: current.assetTag, to: next };
      }
      patch = { ...patch, assetTag: next };
    }

    let notFound = false;
    setState(prev => {
      const asset = prev.assets.find(a => a.id === assetId);
      if (!asset) { notFound = true; return prev; }
      const isFinancial = financialFields.length > 0;
      // "store before and after values" -- the summary is built from the asset as it stood
      // before this patch, not after, so the history entry actually shows what changed rather
      // than just repeating the new state twice.
      const baseDetail = isFinancial
        ? `${buildFinancialFieldChangeSummary(asset, patch, financialFields)} — Reason: ${reason}`
        : (note || 'Asset record updated.');
      const detail = tagChange ? `${tagChangeSummary(tagChange.from, tagChange.to)} ${baseDetail}` : baseDetail;
      return {
        ...prev,
        assets: prev.assets.map(a =>
          a.id === assetId
            ? pushHistory({ ...a, ...patch }, {
              date: today(),
              type: isFinancial ? AssetEventType.FinancialFieldsChanged : AssetEventType.Updated,
              title: isFinancial ? 'Financial fields changed' : 'Asset updated',
              detail,
              actor: actorName,
            })
            : a,
        ),
      };
    });
    if (notFound) return { ok: false, error: 'Asset not found.' };
    if (tagChange) {
      log({ actor: actorName, actorRole, action: 'Asset ID changed', entityType: 'Asset', entityId: assetId, summary: `${tagChange.from} → ${tagChange.to}`, severity: 'warning' });
    }
    if (financialFields.length > 0) {
      log({
        actor: actorName, actorRole, action: 'Financial fields changed', entityType: 'Asset', entityId: assetId,
        summary: `${financialFields.join(', ')} — ${reason}`, severity: 'warning',
      });
    }
    return { ok: true };
  }, [setState, log, actorName, actorRole, state.assets]);

  // -- Procurement: Requisition ---------------------------------------------

  const saveRequisitionDraft = useCallback(async (draft: Omit<Requisition, 'id' | 'prNo' | 'status' | 'approvals' | 'createdOn'>): Promise<string> => {
    const id = uid('req');
    const docNo = await drawDocNo('requisition');
    setState(prev => {
      const row: Requisition = { ...draft, id, prNo: docNo, status: DocStatus.Draft, approvals: [], createdOn: today() };
      return { ...prev, requisitions: [row, ...prev.requisitions] };
    });
    return id;
  }, [setState, drawDocNo]);

  const submitRequisition = useCallback(async (draft: Omit<Requisition, 'id' | 'prNo' | 'status' | 'approvals' | 'createdOn'>): Promise<string> => {
    const id = uid('req');
    const docNo = await drawDocNo('requisition');
    setState(prev => {
      const categoryIds = draft.lines.map(l => l.categoryId);
      // AUDIT fix A3: requesterEmployeeId/departmentId let a RequesterManager or
      // DepartmentHead rule resolve to the actual person, not just "any Management user".
      const approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.Requisition, draft.estimatedValue,
        { categoryIds, locationIds: [draft.locationId], requesterEmployeeId: draft.requestedById, departmentId: draft.departmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      // AUDIT fix C9 ("capex budget check at requisition"): a snapshot taken once, right here at
      // submission, against the budgets and spend as they stand right now -- see
      // lib/budgets.ts's own header for why this is advisory (never blocks the submission below)
      // and never re-derived later.
      const breaches = checkRequisitionBudget(draft, prev.budgets, prev, currentCompany?.fiscalYearStartMonth);
      const row: Requisition = {
        ...draft, id, prNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved, approvals, createdOn: today(),
        overBudget: breaches.length > 0 || undefined,
        overBudgetDetail: breaches.length > 0 ? breaches.map(b => describeBudgetBreach(b, prev.departments, prev.categories)).join(' ') : undefined,
      };
      return { ...prev, requisitions: [row, ...prev.requisitions] };
    });
    log({ actor: actorName, actorRole, action: 'Requisition submitted', entityType: 'Requisition', entityId: id, summary: `Submitted requisition for ${draft.justification.slice(0, 80)}`, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo, currentCompany]);

  // AUDIT fix A1 (Code Review and Change Report, Phase 0): the approval decision itself --
  // role check, which step is actually pending, segregation of duty, delegation, chain outcome
  // -- used to be computed entirely client-side (lib/doa.ts's applyDecision/chainOutcome) and
  // then written straight to app_records, which RLS lets any company member insert/update.
  // Anyone with the anon key and a session could call the REST API directly and approve/reject
  // any document, bypassing the approval matrix the UI only pretended to enforce. act_on_document
  // (see supabase/18_server_side_approvals.sql) now re-derives and re-checks all of that
  // server-side and is the only path allowed to move an approval step off "Pending"; this helper
  // calls it and folds the authoritative result back into local state. Every actOn* below goes
  // through this instead of mutating approvals/status itself.
  const actOnDocument = useCallback(async (
    // AUDIT fix D1: 'purchaseOrders' and 'disposals' are no longer part of DocCollection (they
    // left DOC_COLLECTIONS -- see dbSync.ts), but act_on_document() still accepts both and
    // handles each itself via its own typed-table branch (see
    // supabase/27_typed_purchase_orders.sql and supabase/28_typed_grns_and_disposals.sql), so the
    // type here is widened rather than narrowed. GRNs don't need an entry here -- they're never
    // approvable (Grn doesn't extend Approvable).
    collection: DocCollection | 'purchaseOrders' | 'disposals',
    id: string,
    decision: ApprovalStatus.Approved | ApprovalStatus.Rejected,
    remarks?: string,
  ): Promise<{ ok: boolean; data?: any; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const { data: rpcResult, error } = await supabase.rpc('act_on_document', {
      p_company_id: currentCompany.id,
      p_collection: collection,
      p_doc_id: id,
      p_decision: decision,
      p_remarks: remarks || null,
    });
    if (error) {
      // Most likely cause during rollout: the 18_server_side_approvals.sql migration hasn't
      // been applied to this Supabase project yet, so the RPC doesn't exist. Surface that
      // plainly instead of a raw Postgres error code.
      const friendly = /function .* does not exist/i.test(error.message)
        ? 'Server-side approval function is not installed yet. Ask your Superadmin to run the latest database migration.'
        : error.message;
      return { ok: false, error: friendly };
    }
    // AUDIT fix A7: act_on_document now returns { data, version } (see
    // supabase/25_optimistic_concurrency.sql) instead of the bare document, so this write path
    // stays on the same version ledger save_app_records() uses for every other edit.
    const data = rpcResult?.data;
    // BUG FIX (root cause of a persistent, reproducible "N records changed by someone else"
    // conflict reported after approving/rejecting a Purchase Order or a Disposal): this always
    // called syncEngine.registerDoc(collection, id, ...), which registers the new post-decision
    // version under the GENERIC doc key `d|purchaseOrders|<id>` / `d|disposals|<id>`. But POs and
    // Disposals have had their OWN typed-table sync path since AUDIT fix D1 (see dbSync.ts's
    // DOC_COLLECTIONS comment) -- scan() tracks them under `po|<id>` / `dsp|<id>` via
    // registerPurchaseOrder/registerDisposal, never under the generic `d|...` key. So the real
    // key the PO/Disposal lives under in SyncEngine's `known`/`versions` maps was NEVER updated by
    // an approval decision -- it kept the PRE-approval version and JSON. The very next scan() (the
    // setState below always changes the record, e.g. status Pending Approval -> Approved) then
    // saw "this doesn't match what I last saved" and queued a save_purchase_orders/save_disposals
    // call with the stale pre-approval expectedVersion -- which the database, now one version
    // ahead from the approval's own UPDATE, correctly rejected as a conflict. Every single
    // approve/reject of a PO or Disposal reproduced this, not just on the record actually
    // approved; wiring the right register* call per collection is the fix.
    if (collection === 'purchaseOrders') syncEngine?.registerPurchaseOrder(data, rpcResult?.version);
    else if (collection === 'disposals') syncEngine?.registerDisposal(data, rpcResult?.version);
    else syncEngine?.registerDoc(collection, id, data, rpcResult?.version);
    return { ok: true, data };
  }, [currentCompany, syncEngine]);

  const actOnRequisition = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('requisitions', id, decision, remarks);
    if (!res.ok) return res;
    setState(prev => ({ ...prev, requisitions: prev.requisitions.map(r => (r.id === id ? { ...r, ...res.data } : r)) }));
    log({ actor: actorName, actorRole, action: `Requisition ${decision.toLowerCase()}`, entityType: 'Requisition', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  // AUDIT fix C9 ("vendor quotations"): records a quoted price from a vendor against a
  // requisition, ahead of conversion -- see lib/vendorQuotations.ts for validation and the
  // header comment on types.ts's VendorQuotation for why this is a flat per-requisition log
  // rather than embedded on Requisition.
  const recordVendorQuotation = useCallback((
    requisitionId: string,
    vendorId: string,
    quotedAmount: number,
    details: { quotedOn?: string; validUntil?: string; remarks?: string } = {},
  ): { ok: boolean; error?: string } => {
    const req = state.requisitions.find(r => r.id === requisitionId);
    if (!req) return { ok: false, error: 'Requisition not found.' };
    const quotedOn = details.quotedOn || today();
    const validation = validateQuotationDraft({ vendorId, quotedAmount, quotedOn, validUntil: details.validUntil });
    if (!validation.ok) return validation;

    const quotation: VendorQuotation = {
      id: uid('vq'), requisitionId, vendorId, quotedAmount, quotedOn,
      validUntil: details.validUntil, remarks: details.remarks, recordedById: currentUser.id, recordedOn: today(),
    };
    setState(prev => ({ ...prev, vendorQuotations: [quotation, ...prev.vendorQuotations] }));
    log({
      actor: actorName, actorRole, action: 'Vendor quotation recorded', entityType: 'Requisition', entityId: requisitionId,
      summary: `Recorded a quotation of ${formatCurrency(quotedAmount)} from ${state.vendors.find(v => v.id === vendorId)?.name || 'a vendor'} against ${req.prNo}.`,
      severity: 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.requisitions, state.vendors]);

  const convertRequisitionToPo = useCallback(async (prId: string, vendorId: string, expectedDeliveryDate: string, quotationJustification?: string): Promise<string> => {
    // AUDIT fix C9 ("vendor quotations"): the hard gate -- refuses outright (before even drawing
    // a PO number) unless at least one quotation is on file for this requisition and the chosen
    // vendor is one of the quoted vendors, and requires a non-empty justification when that
    // vendor isn't the cheapest one quoted. See lib/vendorQuotations.ts's checkConversionVendor
    // for exactly what's checked and this file's own header for why this is a hard gate where
    // the budget check above is only advisory.
    const vendorCheck = checkConversionVendor(prId, vendorId, state.vendorQuotations, quotationJustification);
    if (!vendorCheck.ok) throw new Error(vendorCheck.error);
    const vendorQuotationId = cheapestQuotationFromVendor(vendorId, state.vendorQuotations)?.id;
    const justification = vendorCheck.needsJustification ? quotationJustification?.trim() : undefined;

    // Phase 3.8: stop before a PO number is drawn if the CGST+SGST / IGST split cannot be worked
    // out, instead of silently defaulting to intra-state. Only matters when the default tax code
    // actually charges tax.
    {
      const pr = state.requisitions.find(r => r.id === prId);
      const pv = state.vendors.find(v => v.id === vendorId);
      const dl = state.locations.find(loc => loc.id === pr?.locationId);
      const defaultRate = defaultTaxCode(state.taxCodes)?.ratePercent ?? 0;
      const block = placeOfSupplyBlock(defaultRate, pv?.state, dl?.state, pv?.gstin, dl?.gstStateCode);
      if (block) throw new Error(`${block} Fix the vendor or the delivery location, then try again.`);
    }

    const poId = uid('po');
    // AUDIT fix A6: the PO number is drawn atomically before the setState below; if the
    // requisition turns out not to be Approved by the time setState runs (an edge case -- it
    // was rejected or already converted a moment ago), the drawn number simply goes unused. See
    // the "Note on gaps" in supabase/21_atomic_document_counters.sql.
    const docNo = await drawDocNo('purchaseOrder');
    setState(prev => {
      const req = prev.requisitions.find(r => r.id === prId);
      if (!req || req.status !== DocStatus.Approved) return prev;
      // AUDIT fix B2: this conversion has no form step of its own to ask which tax code applies
      // to each line, so it uses whichever tax code is marked default in the master (falling back
      // to the first active one) -- a real improvement on the old flat, unconfigurable 18% even
      // though it can't be as precise as a line-by-line manual pick. If the admin hasn't set up
      // the tax code master at all yet, this is 0%, not a silently-resurrected 18% guess; the PO
      // still needs a real rate applied (edit the line, or configure a default tax code) before
      // it's accurate, and that's visibly 0% rather than a number nobody chose.
      const taxCode = defaultTaxCode(prev.taxCodes);
      const rate = taxCode?.ratePercent ?? 0;
      const lines = req.lines.map(l => ({
        id: uid('pol'), categoryId: l.categoryId, variantId: l.variantId, description: l.description,
        quantity: l.quantity, unitPrice: l.estimatedUnitCost, taxPercent: rate, taxCodeId: taxCode?.id, receivedQty: 0,
      }));
      const subTotal = lines.reduce((t, l) => t + l.quantity * l.unitPrice, 0);
      const taxTotal = lines.reduce((t, l) => t + (l.quantity * l.unitPrice * l.taxPercent) / 100, 0);
      const categoryIds = lines.map(l => l.categoryId);
      const amount = subTotal + taxTotal;
      // AUDIT fix A3: the PR's own requester/department carry over to the PO it becomes.
      const approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.PurchaseOrder, amount,
        { categoryIds, locationIds: [req.locationId], requesterEmployeeId: req.requestedById, departmentId: req.departmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      // AUDIT fix B2: place of supply -- same state as the vendor splits into CGST+SGST, a
      // different state is IGST. Computed once here and stored on the PO rather than re-derived
      // later, so a subsequent edit to the vendor's or location's state never silently relabels
      // an already-raised PO's tax split.
      const posVendor = prev.vendors.find(v => v.id === vendorId);
      const vendorState = posVendor?.state;
      const deliveryLoc = prev.locations.find(loc => loc.id === req.locationId);
      const deliveryState = deliveryLoc?.state;
      const interState = isInterState(vendorState, deliveryState, posVendor?.gstin, deliveryLoc?.gstStateCode);
      const { cgst, sgst, igst } = splitTax(taxTotal, interState);
      const po: PurchaseOrder = {
        id: poId, poNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved, approvals,
        prId: req.id, prNo: req.prNo, vendorId, orderDate: today(), expectedDeliveryDate, deliverToLocationId: req.locationId,
        departmentId: req.departmentId, lines, subTotal, taxTotal, grandTotal: amount, paymentTerms: 'Net 30',
        warrantyTerms: 'As per vendor standard warranty', createdById: req.requestedById,
        interState, cgstTotal: cgst, sgstTotal: sgst, igstTotal: igst,
        // AUDIT fix C9 ("vendor quotations"): carried over from the gate run above -- which
        // quotation this PO's price traces back to, and why this vendor was chosen if they
        // weren't the cheapest one quoted.
        vendorQuotationId, quotationJustification: justification,
      };
      return {
        ...prev,
        purchaseOrders: [po, ...prev.purchaseOrders],
        requisitions: prev.requisitions.map(r => (r.id === prId ? { ...r, status: DocStatus.Converted, poId, poNo: docNo } : r)),
      };
    });
    log({ actor: actorName, actorRole, action: 'Requisition converted to PO', entityType: 'Requisition', entityId: prId, summary: 'Converted approved requisition into a purchase order.', severity: 'info' });
    return poId;
  }, [setState, log, actorName, actorRole, drawDocNo, state.vendorQuotations]);

  // -- Procurement: Purchase Order & GRN ------------------------------------

  const createPurchaseOrder = useCallback(async (draft: Omit<PurchaseOrder, 'id' | 'poNo' | 'status' | 'approvals'>): Promise<string> => {
    const id = uid('po');
    // Phase 3.8: refuse (before drawing a PO number) when the tax split cannot be determined.
    {
      const pv = state.vendors.find(v => v.id === draft.vendorId);
      const dl = state.locations.find(loc => loc.id === draft.deliverToLocationId);
      const block = placeOfSupplyBlock(draft.taxTotal, pv?.state, dl?.state, pv?.gstin, dl?.gstStateCode);
      if (block) throw new Error(`${block} Fix the vendor or the delivery location, then try again.`);
    }
    const docNo = await drawDocNo('purchaseOrder');
    setState(prev => {
      const categoryIds = draft.lines.map(l => l.categoryId);
      // AUDIT fix A3: a direct (non-PR) PO has its own createdById and departmentId to resolve a
      // RequesterManager/DepartmentHead rule against.
      let approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.PurchaseOrder, draft.grandTotal,
        { categoryIds, locationIds: [draft.deliverToLocationId], requesterEmployeeId: draft.createdById, departmentId: draft.departmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      // AUDIT fix PROC-01: a PO raised under the emergency-purchase exception (no source
      // Requisition) always needs the highest configured sign-off, regardless of amount — the
      // normal amount-banded chain above might otherwise be empty or low-level for a small-value
      // emergency purchase, which would defeat the point of flagging it as an exception at all.
      if (draft.isEmergencyPurchase) {
        const forced = forceTopLevelStep(prev.doaRules, ApprovalDocType.PurchaseOrder);
        if (forced && !approvals.some(step => step.ruleId === forced.ruleId)) {
          approvals = [...approvals, forced].sort((a, b) => a.level - b.level);
        }
      }
      // AUDIT fix B2: recompute the place-of-supply split from the vendor's and delivery
      // location's own stored state here, server-side, rather than trusting whatever (if
      // anything) the caller put on `draft` -- the same reasoning as every other
      // recompute-don't-trust guard in this function.
      const posVendor = prev.vendors.find(v => v.id === draft.vendorId);
      const vendorState = posVendor?.state;
      const deliveryLoc = prev.locations.find(loc => loc.id === draft.deliverToLocationId);
      const deliveryState = deliveryLoc?.state;
      const interState = isInterState(vendorState, deliveryState, posVendor?.gstin, deliveryLoc?.gstStateCode);
      const { cgst, sgst, igst } = splitTax(draft.taxTotal, interState);
      const po: PurchaseOrder = { ...draft, id, poNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved, approvals, interState, cgstTotal: cgst, sgstTotal: sgst, igstTotal: igst };
      return {
        ...prev,
        purchaseOrders: [po, ...prev.purchaseOrders],
        // Mark the source requisition Converted so it drops out of the "eligible" pool in
        // pages/PurchaseOrders.tsx and can't be picked for a second PO. convertRequisitionToPo
        // already does this on its own path; this form is the other path to the same outcome.
        requisitions: draft.prId
          ? prev.requisitions.map(r => (r.id === draft.prId ? { ...r, status: DocStatus.Converted, poId: id, poNo: docNo } : r))
          : prev.requisitions,
      };
    });
    log({
      actor: actorName, actorRole, action: 'Purchase order raised', entityType: 'PurchaseOrder', entityId: id,
      summary: draft.isEmergencyPurchase
        ? `Raised EMERGENCY PO (no requisition) worth ${draft.grandTotal}. Justification: ${draft.emergencyJustification || '—'}`
        : `Raised PO worth ${draft.grandTotal} against requisition ${draft.prNo || '—'}.`,
      severity: draft.isEmergencyPurchase ? 'warning' : 'info',
    });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo]);

  const actOnPurchaseOrder = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('purchaseOrders', id, decision, remarks);
    if (!res.ok) return res;
    setState(prev => ({ ...prev, purchaseOrders: prev.purchaseOrders.map(po => (po.id === id ? { ...po, ...res.data } : po)) }));
    log({ actor: actorName, actorRole, action: `Purchase order ${decision.toLowerCase()}`, entityType: 'PurchaseOrder', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  const postGrn = useCallback(async (draft: Omit<Grn, 'id' | 'grnNo' | 'status' | 'createdAssetIds'>): Promise<{ ok: boolean; id?: string; createdAssetIds?: string[]; error?: string }> => {
    const id = uid('grn');
    let createdAssetIdsResult: string[] = [];
    let guardError: string | null = null;

    // AUDIT fix B2: a GRN line's taxCodeId (carried over from its source PO line, see
    // pages/Grns.tsx) may mark its GST as not claimable as Input Tax Credit -- that ineligible
    // portion is a real cost of acquiring the asset, not a recoverable receivable, so it's folded
    // into the GRN-level ineligibleTax figure automatically here, on top of whatever the user
    // typed manually for other non-creditable charges, rather than requiring whoever posts the
    // GRN to work it out and type it in by hand. A line with no tax code at all (POs/GRNs created
    // before B2) is treated as ITC-eligible -- unknown, not ineligible -- matching this app's
    // behaviour before this fix, where GST never touched asset cost at all.
    const autoIneligibleTax = draft.lines.reduce((sum, line) => {
      if (line.acceptedQty <= 0) return sum;
      const taxCode = findTaxCode(state.taxCodes, line.taxCodeId);
      const ratePercent = taxCode?.ratePercent ?? line.taxPercent ?? 0;
      const itcEligible = taxCode ? taxCode.itcEligible : true;
      return sum + ineligibleTaxForLine(line.unitPrice * line.acceptedQty, ratePercent, itcEligible);
    }, 0);
    const grnCosts = draft.costComponents;
    const effectiveCostComponents = {
      freight: grnCosts?.freight ?? 0,
      installation: grnCosts?.installation ?? 0,
      duty: grnCosts?.duty ?? 0,
      other: grnCosts?.other ?? 0,
      ineligibleTax: (grnCosts?.ineligibleTax ?? 0) + autoIneligibleTax,
    };

    // AUDIT fix B1: allocate the GRN-level incidental costs (freight, installation, duty, other,
    // non-creditable tax) across every accepted line in proportion to its share of the shipment's
    // base value, BEFORE anything else below -- both the B3 threshold check right after this and
    // the asset-building loop inside setState need the final per-unit capitalised cost, not the
    // bare unit price. This is pure math over `draft`, so it's safe to compute once up front and
    // reuse by key (poLineId) everywhere it's needed.
    const allocation = allocateGrnCosts(
      draft.lines.map(l => ({ key: l.poLineId, unitPrice: l.unitPrice, acceptedQty: l.acceptedQty })),
      effectiveCostComponents,
    );
    const allocationByLine = new Map(allocation.map(a => [a.key, a.perUnit]));

    // AUDIT fix B3: check every line BEFORE drawing any numbers below -- and against the final
    // per-unit capitalised cost (base price plus its allocated share of freight/installation/
    // duty/other/ineligible tax), not the bare unit price, since that final figure is what
    // actually determines whether this asset belongs on the Fixed Asset Register. Checking the
    // bare unit price alone would let a cheap line slip under the threshold even when a large
    // allocated freight or duty share pushes its true capitalised cost well above it.
    for (const line of draft.lines) {
      if (line.acceptedQty <= 0) continue;
      const totalUnitCost = allocationByLine.get(line.poLineId)?.totalCost ?? line.unitPrice;
      const thresholdError = belowCapitalizationThreshold(totalUnitCost, state.categories.find(c => c.id === line.categoryId));
      if (thresholdError) return { ok: false, error: thresholdError };
      const depError = line.depreciation && validateDepreciationInput(line.depreciation);
      if (depError) return { ok: false, error: `${line.description}: ${depError}` };
    }

    // AUDIT fix B9 ("No three-way match: invoice value is auto-summed from accepted quantity
    // times price instead of entered and compared"): draft.invoiceValue is now whatever the
    // person posting this GRN actually typed in off the vendor's invoice (see pages/Grns.tsx),
    // not a figure the app computed for itself -- so it's worth checking against what the PO
    // price times the accepted quantity implies it should be. Outside tolerance (lib/grnControls
    // .ts's matchTolerance) blocks posting entirely rather than silently capitalising assets at
    // a cost that doesn't reconcile with what the vendor actually billed.
    const invoiceMatch = matchInvoiceValue(draft.invoiceValue, draft.lines);
    if (!invoiceMatch.withinTolerance) {
      return {
        ok: false,
        error: `Invoice value ${formatCurrency(draft.invoiceValue)} doesn't match the PO-priced goods value of ${formatCurrency(invoiceMatch.expected)} (difference ${formatCurrency(invoiceMatch.difference)}). Check the invoice amount or the accepted quantities before posting.`,
      };
    }
    // Tax is only matched when an amount was actually entered -- a GRN against a PO with no tax
    // codes configured at all has nothing to compare against, and shouldn't be forced to enter 0.
    if (draft.invoiceTaxAmount != null) {
      const taxMatch = matchInvoiceTax(draft.invoiceTaxAmount, draft.lines);
      if (!taxMatch.withinTolerance) {
        return {
          ok: false,
          error: `Invoice tax amount ${formatCurrency(draft.invoiceTaxAmount)} doesn't match the PO tax codes' expected ${formatCurrency(taxMatch.expected)} (difference ${formatCurrency(taxMatch.difference)}). Check the invoice's tax amount before posting.`,
        };
      }
    }

    // AUDIT fix B9 ("When a serial is missing the app invents <assetTag>-SN even if the
    // category requires serial numbers"): a requiresSerialNumber category now actually has to
    // get one real serial per accepted unit before this GRN can post at all.
    const serialError = validateSerialNumbers(draft.lines, state.categories);
    if (serialError) return { ok: false, error: serialError };

    // AUDIT fix B9 ("No duplicate serial check"): catches both a serial repeated within this
    // receipt and one that collides with an asset already on this company's register.
    const existingSerials = new Set([...state.assets.map(a => a.serialNumber), ...state.inventoryItems.map(i => i.serialNumber)].map(x => x.trim().toLowerCase()).filter(Boolean));
    const duplicateError = findDuplicateSerial(draft.lines, existingSerials);
    if (duplicateError) return { ok: false, error: duplicateError };

    // AUDIT fix A6: draw the GRN number and one asset-tag sequence number per accepted unit
    // atomically, in one round trip each, BEFORE the setState below -- rather than seeding and
    // incrementing a local counter per unit inside it. If the guards inside setState end up
    // rejecting this GRN (PO status changed, over-receipt), the numbers drawn here simply go
    // unused; see the "Note on gaps" in supabase/21_atomic_document_counters.sql.
    const docNo = await drawDocNo('grn');
    const totalAccepted = draft.lines.reduce((sum, l) => sum + l.acceptedQty, 0);
    let nextAssetTagSeq = 0; // first sequence number in the reserved block, filled in below
    if (totalAccepted > 0) {
      const ending = await drawCounter(ASSET_TAG_SEQUENCE_KEY, totalAccepted);
      nextAssetTagSeq = ending - totalAccepted + 1;
    }

    setState(prev => {
      const po = prev.purchaseOrders.find(p => p.id === draft.poId);
      if (!po) { guardError = 'The source purchase order no longer exists.'; return prev; }
      // AUDIT fix A4: the UI only offers GRN entry for a PO that's Approved/PartiallyReceived
      // with at least one line still outstanding (see pages/Grns.tsx's receivablePOs filter) --
      // re-check both the PO's status and, per line, that accepted+rejected doesn't exceed what's
      // still outstanding against that PO line, so this function can't be made to over-receive
      // even if something bypasses the UI's own filtering.
      if (![DocStatus.Approved, DocStatus.PartiallyReceived].includes(po.status)) {
        guardError = `This purchase order is ${po.status.toLowerCase()} and cannot receive goods.`;
        return prev;
      }
      for (const line of draft.lines) {
        const poLine = po.lines.find(pl => pl.id === line.poLineId);
        if (!poLine) { guardError = 'A GRN line references a purchase order line that does not exist on this PO.'; return prev; }
        const remaining = poLine.quantity - poLine.receivedQty;
        if (line.acceptedQty + line.rejectedQty > remaining) {
          guardError = `Received quantity for "${poLine.description}" (${line.acceptedQty + line.rejectedQty}) exceeds the ${remaining} unit(s) still outstanding on the PO.`;
          return prev;
        }
      }
      const createdAssetIds: string[] = []; // ids of the INVENTORY items created (kept under this name: it is a persisted GRN column)
      const newItems: InventoryItem[] = [];
      let assetTagSeq = nextAssetTagSeq;

      draft.lines.forEach((line: GrnLine) => {
        const category = prev.categories.find(cat => cat.id === line.categoryId);
        const perUnit = allocationByLine.get(line.poLineId);
        for (let i = 0; i < line.acceptedQty; i += 1) {
          // The asset tag is issued now (company-wide sequence wrapped in the Settings prefix/suffix)
          // and kept when the unit is later assigned and becomes an asset.
          const itemTag = applyNumberingRule(prev.numberingRules.assetTag, String(assetTagSeq));
          assetTagSeq += 1;
          const itemId = uid('inv');
          // Depreciation chosen on the GRN form wins; otherwise the category / Rate Master default.
          const dep = resolveDepreciation(line.depreciation, category, prev.depreciationRateRules);
          newItems.push({
            id: itemId,
            itemTag,
            name: line.description,
            categoryId: line.categoryId,
            variantId: line.variantId,
            serialNumber: line.serialNumbers[i] || `${itemTag}-SN`,
            vendorId: draft.vendorId,
            poNo: po.poNo,
            grnNo: docNo,
            grnId: id,
            invoiceNo: draft.invoiceNo,
            locationId: draft.locationId,
            departmentId: draft.departmentId,
            receivedOn: draft.receivedOn,
            // AUDIT fix B1: the final per-unit cost (unit price plus this unit's allocated share of the
            // GRN's freight/installation/duty/other/ineligible-tax); costBreakdown keeps the components.
            purchaseCost: perUnit?.totalCost ?? line.unitPrice,
            costBreakdown: perUnit
              ? {
                baseCost: perUnit.baseCost,
                freight: perUnit.freight,
                installation: perUnit.installation,
                duty: perUnit.duty,
                other: perUnit.other,
                ineligibleTax: perUnit.ineligibleTax,
                // Phase 3.7: the GST credit claimed on this unit, for the reversal on a later disposal.
                itcAvailed: itcAvailedPerUnit(line.unitPrice, findTaxCode(prev.taxCodes, line.taxCodeId), line.taxPercent),
                itcAvailedOn: draft.receivedOn,
              }
              : undefined,
            usefulLifeYears: dep.usefulLifeYears,
            salvageValuePct: dep.salvageValuePct,
            depreciationMethod: dep.method,
            status: InventoryStatus.InInventory,
          });
          createdAssetIds.push(itemId);
        }
      });

      const grn: Grn = { ...draft, id, grnNo: docNo, status: DocStatus.Received, createdAssetIds };
      createdAssetIdsResult = createdAssetIds;

      const updatedPoLines = po.lines.map(pl => {
        const grnLine = draft.lines.find(l => l.poLineId === pl.id);
        return grnLine ? { ...pl, receivedQty: pl.receivedQty + grnLine.acceptedQty } : pl;
      });
      const fullyReceived = updatedPoLines.every(pl => pl.receivedQty >= pl.quantity);
      const partiallyReceived = updatedPoLines.some(pl => pl.receivedQty > 0);

      return {
        ...prev,
        grns: [grn, ...prev.grns],
        inventoryItems: [...newItems, ...prev.inventoryItems],
        purchaseOrders: prev.purchaseOrders.map(p =>
          p.id === po.id ? { ...p, lines: updatedPoLines, status: fullyReceived ? DocStatus.Received : partiallyReceived ? DocStatus.PartiallyReceived : p.status } : p,
        ),
      };
    });
    if (guardError) return { ok: false, error: guardError };
    log({ actor: actorName, actorRole, action: 'GRN posted', entityType: 'Grn', entityId: id, summary: `Goods received against ${draft.poNo}.`, severity: 'info' });
    // Previously this stashed the ids on `window.__lastGrnCreatedIds__` for the caller to read
    // back 100ms later via setTimeout — a fixed, unsynchronized delay that a second GRN posted
    // within that window (double-click, or two tabs) would overwrite, silently handing the bulk
    // label print the WRONG GRN's asset ids. Returning them directly removes that race entirely.
    return { ok: true, id, createdAssetIds: createdAssetIdsResult };
  }, [setState, log, actorName, actorRole, drawDocNo, drawCounter, state.categories, state.taxCodes, state.assets]);

  // AUDIT fix B9 ("Rejected quantity has no follow-up (return to vendor, debit note)"): the only
  // state a rejected line could ever reach before this fix was "rejected, and nothing else ever
  // happens" -- rejectedQty just sat there. This records the actual follow-up action against the
  // specific line it concerns, without needing a whole new approval-bearing document type for
  // what is, in practice, a status update plus a reference number.
  const updateGrnLineRejection = useCallback((
    grnId: string,
    lineId: string,
    patch: { status: RejectionStatus; debitNoteNo?: string; remarks?: string },
  ): { ok: boolean; error?: string } => {
    let guardError: string | null = null;
    setState(prev => {
      const grn = prev.grns.find(g => g.id === grnId);
      if (!grn) { guardError = 'GRN not found.'; return prev; }
      const line = grn.lines.find(l => l.id === lineId);
      if (!line) { guardError = 'That line no longer exists on this GRN.'; return prev; }
      if (line.rejectedQty <= 0) { guardError = 'This line has no rejected units to follow up on.'; return prev; }
      return {
        ...prev,
        grns: prev.grns.map(g => (g.id !== grnId ? g : {
          ...g,
          lines: g.lines.map(l => (l.id !== lineId ? l : {
            ...l,
            rejectionStatus: patch.status,
            debitNoteNo: patch.debitNoteNo || undefined,
            rejectionRemarks: patch.remarks || undefined,
            rejectionResolvedOn: patch.status === 'Pending' ? undefined : today(),
          })),
        })),
      };
    });
    if (guardError) return { ok: false, error: guardError };
    log({
      actor: actorName, actorRole, action: 'Rejected goods follow-up recorded', entityType: 'Grn', entityId: grnId,
      summary: `${patch.status}${patch.debitNoteNo ? ` (${patch.debitNoteNo})` : ''}`, severity: 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole]);

  // -- Movement: Transfers ---------------------------------------------------

  const createTransfer = useCallback(async (draft: Omit<Transfer, 'id' | 'transferNo' | 'status' | 'approvals' | 'createdOn'>): Promise<string> => {
    // AUDIT fix C1: an asset already claimed by another open transfer/gate pass/disposal/
    // replacement can't be picked into a new transfer -- checked here (not just hidden in the
    // picker) so a stale client, a second tab, or anything else that bypasses the picker's own
    // filtering still can't create the conflict.
    const locked = findFirstLockedAsset(draft.assetIds, state);
    if (locked) {
      const tag = state.assets.find(a => a.id === locked.assetId)?.assetTag || locked.assetId;
      throw new Error(`Asset ${tag} is already in ${describeLock(locked.refs)}. Close or cancel that first.`);
    }
    const id = uid('trf');
    const docNo = await drawDocNo('transfer');
    setState(prev => {
      const categoryIds = draft.assetIds.map(aid => prev.assets.find(a => a.id === aid)?.categoryId).filter(Boolean) as string[];
      // AUDIT fix A3: the transferring (from-) department is what a DepartmentHead rule should
      // resolve against -- the asset is leaving that department's custody.
      // Custodian changes need no DOA approval, and other transfers don't either while no Asset
      // Transfer rules are configured (see lib/transferPolicy.ts): an empty chain means the
      // transfer starts as Approved.
      const approvals = !transferNeedsApproval(draft.type, hasActiveRulesFor(prev.doaRules, ApprovalDocType.Transfer)) ? [] : resolveApprovalChain(
        prev.doaRules, ApprovalDocType.Transfer, draft.value,
        { categoryIds, locationIds: [draft.fromLocationId, draft.toLocationId], requesterEmployeeId: draft.requestedById, departmentId: draft.fromDepartmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      const row: Transfer = { ...draft, id, transferNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved, approvals, createdOn: today() };
      return { ...prev, transfers: [row, ...prev.transfers] };
    });
    log({ actor: actorName, actorRole, action: 'Transfer requested', entityType: 'Transfer', entityId: id, summary: draft.reason, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo, state]);

  const actOnTransfer = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('transfers', id, decision, remarks);
    if (!res.ok) return res;
    setState(prev => ({ ...prev, transfers: prev.transfers.map(t => (t.id === id ? { ...t, ...res.data } : t)) }));
    log({ actor: actorName, actorRole, action: `Transfer ${decision.toLowerCase()}`, entityType: 'Transfer', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  // AUDIT fix A4 (Code Review and Change Report): this and the other actions below used to trust
  // the caller completely -- the UI hid the button unless the document was in the right status,
  // but nothing in the function itself re-checked that, so dispatching an already-dispatched
  // transfer twice, or one still Pending Approval, silently "worked". Each now returns
  // { ok, error? } instead of void so the guard has somewhere to report a rejection; callers
  // must check it instead of assuming success (see the matching page updates).
  const dispatchTransfer = useCallback((id: string): { ok: boolean; error?: string } => {
    let guardError: string | null = null;
    setState(prev => {
      const transfer = prev.transfers.find(t => t.id === id);
      if (!transfer) { guardError = 'Transfer not found.'; return prev; }
      if (transfer.status !== DocStatus.Approved) {
        guardError = `This transfer is ${transfer.status.toLowerCase()} and cannot be dispatched.`;
        return prev;
      }
      return {
        ...prev,
        transfers: prev.transfers.map(t => (t.id === id ? { ...t, status: DocStatus.InTransit, dispatchedOn: today() } : t)),
        assets: prev.assets.map(a =>
          transfer.assetIds.includes(a.id)
            ? pushHistory({ ...a, status: AssetStatus.InTransit }, { date: today(), type: AssetEventType.Transferred, title: 'Dispatched', detail: `Dispatched under ${transfer.transferNo}`, actor: actorName, refNo: transfer.transferNo })
            : a,
        ),
      };
    });
    if (guardError) return { ok: false, error: guardError };
    log({ actor: actorName, actorRole, action: 'Transfer dispatched', entityType: 'Transfer', entityId: id, summary: 'Assets dispatched to destination.', severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole]);

  const receiveTransfer = useCallback((id: string, remarks?: string) => {
    setState(prev => {
      const transfer = prev.transfers.find(t => t.id === id);
      if (!transfer) return prev;
      return {
        ...prev,
        transfers: prev.transfers.map(t => (t.id === id ? { ...t, status: DocStatus.Completed, receivedOn: today(), acknowledgedById: currentUser.employeeId, acknowledgementRemarks: remarks } : t)),
        assets: prev.assets.map(a =>
          transfer.assetIds.includes(a.id)
            ? pushHistory(
              {
                ...a,
                status: transfer.toCustodianId ? AssetStatus.InUse : AssetStatus.InStore,
                locationId: transfer.toLocationId,
                departmentId: transfer.toDepartmentId,
                custodianId: transfer.toCustodianId,
              },
              { date: today(), type: AssetEventType.Returned, title: 'Received at destination', detail: `Acknowledged under ${transfer.transferNo}`, actor: actorName, refNo: transfer.transferNo },
            )
            : a,
        ),
      };
    });
    log({ actor: actorName, actorRole, action: 'Transfer completed', entityType: 'Transfer', entityId: id, summary: 'Assets acknowledged at destination.', severity: 'info' });
  }, [setState, log, actorName, actorRole, currentUser]);

  // -- Movement: Gate passes --------------------------------------------------

  const createGatePass = useCallback(async (draft: Omit<GatePass, 'id' | 'gatePassNo' | 'status' | 'approvals' | 'createdOn'>): Promise<string> => {
    // AUDIT fix C1: see createTransfer's identical guard above.
    const locked = findFirstLockedAsset(draft.assetIds, state);
    if (locked) {
      const tag = state.assets.find(a => a.id === locked.assetId)?.assetTag || locked.assetId;
      throw new Error(`Asset ${tag} is already in ${describeLock(locked.refs)}. Close or cancel that first.`);
    }
    const id = uid('gp');
    const docNo = await drawDocNo('gatePass');
    setState(prev => {
      const categoryIds = draft.assetIds.map(aid => prev.assets.find(a => a.id === aid)?.categoryId).filter(Boolean) as string[];
      // AUDIT fix A3: a gate pass has no single departmentId of its own -- the first covered
      // asset's department is the best-effort stand-in for a DepartmentHead rule.
      const gpDepartmentId = prev.assets.find(a => a.id === draft.assetIds[0])?.departmentId;
      const approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.GatePass, draft.value,
        { categoryIds, locationIds: [draft.fromLocationId], requesterEmployeeId: draft.issuedById, departmentId: gpDepartmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      const row: GatePass = { ...draft, id, gatePassNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved, approvals, createdOn: today() };
      return { ...prev, gatePasses: [row, ...prev.gatePasses] };
    });
    log({ actor: actorName, actorRole, action: 'Gate pass requested', entityType: 'GatePass', entityId: id, summary: `${draft.purpose} - ${draft.issuedToName}`, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo, state]);

  const actOnGatePass = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('gatePasses', id, decision, remarks);
    if (!res.ok) return res;
    setState(prev => ({ ...prev, gatePasses: prev.gatePasses.map(g => (g.id === id ? { ...g, ...res.data } : g)) }));
    log({ actor: actorName, actorRole, action: `Gate pass ${decision.toLowerCase()}`, entityType: 'GatePass', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  const issueGatePass = useCallback((id: string): { ok: boolean; error?: string } => {
    let guardError: string | null = null;
    setState(prev => {
      const gatePass = prev.gatePasses.find(g => g.id === id);
      if (!gatePass) { guardError = 'Gate pass not found.'; return prev; }
      if (gatePass.status !== DocStatus.Approved) {
        guardError = `This gate pass is ${gatePass.status.toLowerCase()} and cannot be issued.`;
        return prev;
      }
      const nextStatus = gatePass.purpose === 'Sent for Repair' ? AssetStatus.UnderRepair
        : gatePass.purpose === 'Scrap / Disposal' || gatePass.purpose === 'Sale / Handover to Buyer' ? AssetStatus.AwaitingDisposal
          // AUDIT fix C9 ("leased-in and loaned-out assets"): its own distinct status rather than
          // the generic IssuedOut every other purpose (demo/WFH/inter-branch/other) still uses.
          : gatePass.purpose === 'Loan to Third Party' ? AssetStatus.OnLoan
            : AssetStatus.IssuedOut;
      return {
        ...prev,
        gatePasses: prev.gatePasses.map(g => (g.id === id ? { ...g, status: DocStatus.Issued } : g)),
        assets: prev.assets.map(a =>
          gatePass.assetIds.includes(a.id)
            ? pushHistory({ ...a, status: nextStatus }, { date: today(), type: AssetEventType.GatePassIssued, title: 'Gate pass issued', detail: `Issued to ${gatePass.issuedToName} - ${gatePass.destination}`, actor: actorName, refNo: gatePass.gatePassNo })
            : a,
        ),
      };
    });
    if (guardError) return { ok: false, error: guardError };
    log({ actor: actorName, actorRole, action: 'Gate pass issued', entityType: 'GatePass', entityId: id, summary: 'Assets physically moved out on gate pass.', severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole]);

  const returnGatePass = useCallback((id: string, remarks?: string) => {
    setState(prev => {
      const gatePass = prev.gatePasses.find(g => g.id === id);
      if (!gatePass) return prev;
      return {
        ...prev,
        gatePasses: prev.gatePasses.map(g => (g.id === id ? { ...g, status: DocStatus.Returned, actualReturnDate: today(), securityRemarks: remarks } : g)),
        assets: prev.assets.map(a =>
          gatePass.assetIds.includes(a.id)
            ? pushHistory({ ...a, status: a.custodianId ? AssetStatus.InUse : AssetStatus.InStore }, { date: today(), type: AssetEventType.GatePassReturned, title: 'Gate pass returned', detail: remarks || 'Asset returned to premises.', actor: actorName, refNo: gatePass.gatePassNo })
            : a,
        ),
      };
    });
    log({ actor: actorName, actorRole, action: 'Gate pass returned', entityType: 'GatePass', entityId: id, summary: 'Asset returned to company premises.', severity: 'info' });
  }, [setState, log, actorName, actorRole]);

  // -- Maintenance: AMC --------------------------------------------------------

  const createAmcContract = useCallback(async (draft: Omit<AmcContract, 'id' | 'contractNo' | 'status' | 'approvals' | 'createdOn'>): Promise<string> => {
    const id = uid('amc');
    const docNo = await drawDocNo('amc');
    setState(prev => {
      const categoryIds = draft.assetIds.map(aid => prev.assets.find(a => a.id === aid)?.categoryId).filter(Boolean) as string[];
      // AUDIT fix A3: the contract's owner is the closest thing an AMC has to a requester; its
      // department (via the owner's own record) is a best-effort stand-in -- an AMC can span
      // several assets/departments, so there's no single owning department to resolve exactly.
      const amcOwner = prev.employees.find(e => e.id === draft.ownerId);
      const approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.AmcContract, draft.contractValue,
        { categoryIds, locationIds: [], requesterEmployeeId: draft.ownerId, departmentId: amcOwner?.departmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      const row: AmcContract = { ...draft, id, contractNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Active, approvals, createdOn: today() };
      return { ...prev, amcContracts: [row, ...prev.amcContracts] };
    });
    log({ actor: actorName, actorRole, action: 'AMC contract drafted', entityType: 'AmcContract', entityId: id, summary: `Drafted AMC covering ${draft.assetIds.length} asset(s).`, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo]);

  const actOnAmc = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('amcContracts', id, decision, remarks);
    if (!res.ok) return res;
    // act_on_document already maps a fully-approved AMC contract's terminal status to Active
    // (see supabase/18_server_side_approvals.sql) -- the asset-linking and superseded-contract
    // bookkeeping below is non-authorization-sensitive follow-up, so it stays client-side exactly
    // as before, just keyed off the server-confirmed status instead of a locally recomputed one.
    setState(prev => {
      const contract = prev.amcContracts.find(c => c.id === id);
      if (!contract) return prev;
      const finalStatus: DocStatus = res.data.status;
      const justActivated = finalStatus === DocStatus.Active;
      return {
        ...prev,
        amcContracts: prev.amcContracts.map(c => {
          if (c.id === id) return { ...c, ...res.data };
          // Once a renewal is fully approved, the contract it supersedes is closed out.
          if (justActivated && contract.renewedFromId && c.id === contract.renewedFromId) return { ...c, status: DocStatus.Renewed };
          return c;
        }),
        assets: justActivated
          ? prev.assets.map(a =>
            contract.assetIds.includes(a.id)
              ? pushHistory({ ...a, amcContractId: contract.id }, { date: today(), type: AssetEventType.AmcLinked, title: 'AMC linked', detail: `Covered under ${contract.contractNo}`, actor: actorName, refNo: contract.contractNo })
              : a,
          )
          : prev.assets,
      };
    });
    log({ actor: actorName, actorRole, action: `AMC ${decision.toLowerCase()}`, entityType: 'AmcContract', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  const logAmcVisit = useCallback((id: string, visit: Omit<AmcVisit, 'id'>) => {
    setState(prev => ({
      ...prev,
      amcContracts: prev.amcContracts.map(c => (c.id === id ? { ...c, visits: [...c.visits, { ...visit, id: uid('visit') }] } : c)),
    }));
    log({ actor: actorName, actorRole, action: 'AMC visit logged', entityType: 'AmcContract', entityId: id, summary: visit.remarks || `${visit.type} visit recorded.`, severity: 'info' });
  }, [setState, log, actorName, actorRole]);

  const renewAmcContract = useCallback(async (id: string, updates: { startDate: string; endDate: string; contractValue: number }): Promise<string> => {
    const newId = uid('amc');
    const docNo = await drawDocNo('amc');
    setState(prev => {
      const old = prev.amcContracts.find(c => c.id === id);
      if (!old) return prev;
      // AUDIT fix A3: a renewal carries over the original contract's owner/department.
      const renewalOwner = prev.employees.find(e => e.id === old.ownerId);
      const approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.AmcContract, updates.contractValue,
        { categoryIds: [], locationIds: [], requesterEmployeeId: old.ownerId, departmentId: renewalOwner?.departmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      const renewal: AmcContract = {
        ...old, id: newId, contractNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Active, approvals,
        startDate: updates.startDate, endDate: updates.endDate, contractValue: updates.contractValue,
        visits: [], renewedFromId: old.id, createdOn: today(),
      };
      return { ...prev, amcContracts: [renewal, ...prev.amcContracts] };
    });
    log({ actor: actorName, actorRole, action: 'AMC renewal drafted', entityType: 'AmcContract', entityId: newId, summary: 'Drafted renewal for expiring AMC contract.', severity: 'info' });
    return newId;
  }, [setState, log, actorName, actorRole, drawDocNo]);

  const setAmcAutoRenew = useCallback((id: string, autoRenew: boolean) => {
    setState(prev => ({ ...prev, amcContracts: prev.amcContracts.map(c => (c.id === id ? { ...c, autoRenew } : c)) }));
    log({ actor: actorName, actorRole, action: autoRenew ? 'AMC auto-renew enabled' : 'AMC auto-renew disabled', entityType: 'AmcContract', entityId: id, summary: autoRenew ? 'Contract will draft its own renewal as it nears expiry.' : 'Contract will rely on manual renewal again.', severity: 'info' });
  }, [setState, log, actorName, actorRole]);

  // Roadmap item 9: AMC auto-renewal. A contract opts in via `autoRenew` (toggle in pages/Amc.tsx);
  // once it's Active and within its own `renewalReminderDays` of `endDate`, this effect drafts the
  // renewal automatically — same shape and same DOA approval chain as clicking "Draft Renewal"
  // manually (see renewAmcContract above), just without waiting for someone to notice the expiry
  // alert first. This only automates *drafting*; the draft still lands as Pending Approval (or
  // Active only if zero DOA rules exist for AmcContract, same as every other creation path) and
  // still needs a human to act on it. Guarded against re-drafting by checking, inside the same
  // setState pass, that no contract already lists this one as its renewedFromId.
  useEffect(() => {
    const dueForAutoRenewal = state.amcContracts.filter(c => {
      if (!c.autoRenew || c.status !== DocStatus.Active) return false;
      const days = daysFromToday(c.endDate);
      if (days === null || days > c.renewalReminderDays) return false;
      return !state.amcContracts.some(other => other.renewedFromId === c.id);
    });
    if (dueForAutoRenewal.length === 0) return;

    // AUDIT fix A6: reserve one AMC contract number per contract due this pass in a single
    // atomic round trip (drawCounter's p_count), instead of incrementing a local counter once
    // per contract inside setState. useEffect callbacks can't be async directly, so the draw +
    // setState + logging happens inside this inner async function instead.
    (async () => {
      const ending = await drawCounter(counterKeyForSeries('amc'), dueForAutoRenewal.length);
      const startingSeq = ending - dueForAutoRenewal.length + 1;

      const drafted: { oldId: string; oldContractNo: string; newId: string }[] = [];
      setState(prev => {
        const additions: AmcContract[] = [];
        dueForAutoRenewal.forEach((old, i) => {
          // Re-check against the in-progress `prev`/`additions`, not the outer closure's `state`,
          // so nothing in this same pass can be drafted twice.
          if (prev.amcContracts.some(other => other.renewedFromId === old.id)) return;
          const docNo = formatDocNo('amc', startingSeq + i);
          const termDays = Math.max(1, daysBetween(old.startDate, old.endDate));
          const newStartDate = old.endDate;
          const newEndDate = addDays(newStartDate, termDays);
          // AUDIT fix A3: same as the manual renewal path above.
          const autoRenewalOwner = prev.employees.find(e => e.id === old.ownerId);
          const approvals = resolveApprovalChain(
            prev.doaRules, ApprovalDocType.AmcContract, old.contractValue,
            { categoryIds: [], locationIds: [], requesterEmployeeId: old.ownerId, departmentId: autoRenewalOwner?.departmentId },
            { employees: prev.employees, departments: prev.departments },
          );
          const newId = uid('amc');
          additions.push({
            ...old, id: newId, contractNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Active, approvals,
            startDate: newStartDate, endDate: newEndDate, visits: [], renewedFromId: old.id, createdOn: today(), autoRenew: old.autoRenew,
          });
          drafted.push({ oldId: old.id, oldContractNo: old.contractNo, newId });
        });
        if (additions.length === 0) return prev;
        return { ...prev, amcContracts: [...additions, ...prev.amcContracts] };
      });
      for (const d of drafted) {
        log({ actor: actorName, actorRole, action: 'AMC renewal auto-drafted', entityType: 'AmcContract', entityId: d.newId, summary: `Auto-drafted renewal for expiring contract ${d.oldContractNo}.`, severity: 'info' });
      }
    })();
  }, [state.amcContracts, setState, log, actorName, actorRole, drawCounter]);

  // -- Maintenance: Service tickets --------------------------------------------

  const createServiceTicket = useCallback(async (draft: Omit<ServiceTicket, 'id' | 'ticketNo' | 'status' | 'approvals' | 'partsReplaced'>): Promise<string> => {
    const id = uid('svc');
    const docNo = await drawDocNo('ticket');
    setState(prev => {
      const asset = prev.assets.find(a => a.id === draft.assetId);
      // AUDIT fix A3: the reporting employee and the asset's own department.
      const approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.ServiceTicket, draft.estimatedCost,
        { categoryIds: asset ? [asset.categoryId] : [], locationIds: asset ? [asset.locationId] : [], requesterEmployeeId: draft.reportedById, departmentId: asset?.departmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      const row: ServiceTicket = { ...draft, id, ticketNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Open, approvals, partsReplaced: [] };
      return {
        ...prev,
        serviceTickets: [row, ...prev.serviceTickets],
        assets: prev.assets.map(a =>
          a.id === draft.assetId
            ? pushHistory(a, { date: draft.reportedOn, type: AssetEventType.RepairRaised, title: 'Fault reported', detail: draft.faultDescription, actor: actorName, refNo: docNo })
            : a,
        ),
      };
    });
    log({ actor: actorName, actorRole, action: 'Service ticket raised', entityType: 'ServiceTicket', entityId: id, summary: draft.faultDescription, severity: draft.priority === 'Critical' ? 'critical' : 'warning' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo]);

  const actOnServiceTicket = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('serviceTickets', id, decision, remarks);
    if (!res.ok) return res;
    setState(prev => ({ ...prev, serviceTickets: prev.serviceTickets.map(t => (t.id === id ? { ...t, ...res.data } : t)) }));
    log({ actor: actorName, actorRole, action: `Service ticket ${decision.toLowerCase()}`, entityType: 'ServiceTicket', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  const startServiceTicket = useCallback((id: string) => {
    setState(prev => ({ ...prev, serviceTickets: prev.serviceTickets.map(t => (t.id === id ? { ...t, status: DocStatus.InProgress } : t)) }));
  }, [setState]);

  const closeServiceTicket = useCallback((id: string, resolution: string, actualCost: number, partsReplaced: PartReplacement[], recommendReplacement: boolean, costClassification: RepairCostClassification): { ok: boolean; error?: string } => {
    let guardError: string | null = null;
    setState(prev => {
      const ticket = prev.serviceTickets.find(t => t.id === id);
      if (!ticket) { guardError = 'Service ticket not found.'; return prev; }
      if (ticket.status !== DocStatus.InProgress) {
        guardError = `This ticket is ${ticket.status.toLowerCase()} and cannot be closed.`;
        return prev;
      }
      // AUDIT fix C3 (Code Review and Change Report, Phase 1): "closeServiceTicket sets a
      // replaced component's warrantyExpiry to today whenever warrantyMonths is set. It should
      // be today plus that many months, so every part warranty currently looks expired. Fix:
      // add months to the install date." installedOn IS today() here, so this is exactly that
      // -- addMonths(installedOn, warrantyMonths), not a bare today().
      const installedOn = today();
      const newComponents: AssetComponent[] = partsReplaced.map(part => ({
        id: uid('comp'), assetId: ticket.assetId, name: part.componentName, serialNumber: part.newSerial, cost: part.cost,
        installedOn, status: ComponentStatus.Installed, source: 'Repair',
        warrantyExpiry: part.warrantyMonths ? addMonths(installedOn, part.warrantyMonths) : undefined,
        remarks: `Fitted under ${ticket.ticketNo}.`,
      }));
      // AUDIT fix B12 ("closeServiceTicket records only the resolution text, not the cost, on
      // the asset timeline. No capital improvement versus revenue expense classification"):
      // always show the actual cost in the history detail now (not just resolution text), and
      // a 'Capital' classification queues capitalizationStatus = 'Pending' -- it does NOT touch
      // purchaseCost here. That only happens through the separate, role-gated
      // decideCapitalUpgrade below, exactly like C5's register corrections.
      return {
        ...prev,
        serviceTickets: prev.serviceTickets.map(t => (t.id === id ? {
          ...t, status: DocStatus.Completed, resolution, actualCost, partsReplaced, recommendReplacement, closedOn: today(), downtimeEnd: today(),
          costClassification, capitalizationStatus: costClassification === 'Capital' ? 'Pending' : undefined,
        } : t)),
        components: [...newComponents, ...prev.components],
        assets: prev.assets.map(a =>
          a.id === ticket.assetId
            ? pushHistory(
              { ...a, status: a.custodianId ? AssetStatus.InUse : AssetStatus.InStore, condition: AssetCondition.Good },
              { date: today(), type: AssetEventType.RepairCompleted, title: 'Repair completed', detail: describeRepairCompletion(resolution, actualCost, costClassification), actor: actorName, refNo: ticket.ticketNo },
            )
            : a,
        ),
      };
    });
    if (guardError) return { ok: false, error: guardError };
    log({ actor: actorName, actorRole, action: 'Service ticket closed', entityType: 'ServiceTicket', entityId: id, summary: resolution, severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole]);

  // AUDIT fix B12: the separate, role-gated decision that actually capitalises a ticket's
  // actualCost onto the asset's purchaseCost -- mirrors decideAuditCorrection (AUDIT fix C5)
  // exactly: a typed reason, only Superadmin/Admin/Management may decide, a pending-state guard,
  // and the register (here, purchaseCost) only changes on Approved.
  // Phase 3.2: append a dated change to what an asset is carried at (supabase/46_asset_cost_events.sql).
  // Additive only: the depreciation figures the app shows still come from the existing engine; this
  // starts building the history the roll-forward engine (lib/depreciationRollForward.ts) needs. A
  // failure (for example the table not created yet) is logged and never blocks the business action.
  const recordCostEvent = useCallback((e: { assetId: string; kind: CostEventKind; eventDate: string; amount: number; note?: string; sourceRef?: string }) => {
    if (!currentCompany || !e.amount) return;
    void supabase.from('asset_cost_events').insert({
      company_id: currentCompany.id, asset_id: e.assetId, kind: e.kind, event_date: e.eventDate,
      amount: e.amount, note: e.note ?? null, source_ref: e.sourceRef ?? null,
    }).then(({ error }) => {
      if (error) recordError('cost-event', `Could not record ${e.kind} for asset ${e.assetId}: ${error.message}`);
    });
  }, [currentCompany]);

  const decideCapitalUpgrade = useCallback((ticketId: string, decision: 'Approved' | 'Rejected', reason: string): { ok: boolean; error?: string } => {
    if (!canDecideCapitalUpgrade(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may decide a capital upgrade.' };
    }
    if (!reason.trim()) return { ok: false, error: 'A reason is required.' };

    let guardError: string | null = null;
    setState(prev => {
      const ticket = prev.serviceTickets.find(t => t.id === ticketId);
      if (!ticket) { guardError = 'Service ticket not found.'; return prev; }
      if (ticket.costClassification !== 'Capital' || ticket.capitalizationStatus !== 'Pending') {
        guardError = 'This ticket has no pending capital upgrade to decide.';
        return prev;
      }
      const cost = ticket.actualCost ?? 0;
      const decidedOn = today();
      const asset = prev.assets.find(a => a.id === ticket.assetId);
      // Bug fix (audit finding #8): do not add cost to an asset that has left the register, or
      // that is already in an open disposal / replacement (its loss was approved on the old cost).
      if (decision === 'Approved') {
        if (!asset || !(LIVE_ASSET_STATUSES.includes(asset.status) || asset.status === AssetStatus.AwaitingDisposal)) {
          guardError = 'This asset is no longer on the register, so a capital upgrade cannot be added to it.';
          return prev;
        }
        const openDisposal = prev.disposals.find(d => d.lines.some(l => l.assetId === ticket.assetId)
          && ![DocStatus.Completed, DocStatus.Cancelled, DocStatus.Rejected].includes(d.status));
        if (openDisposal) {
          guardError = `This asset is in open disposal ${openDisposal.disposalNo}. Close or cancel it before approving a capital upgrade.`;
          return prev;
        }
      }
      const newPurchaseCost = (asset?.purchaseCost ?? 0) + cost;

      return {
        ...prev,
        serviceTickets: prev.serviceTickets.map(t => (t.id === ticketId ? {
          ...t, capitalizationStatus: decision, capitalizationDecidedBy: actorName, capitalizationDecidedOn: decidedOn, capitalizationReason: reason,
        } : t)),
        assets: decision === 'Approved' ? prev.assets.map(a => {
          if (a.id !== ticket.assetId) return a;
          return pushHistory(
            { ...a, purchaseCost: newPurchaseCost },
            { date: decidedOn, type: AssetEventType.CapitalUpgradeDecided, title: 'Capital upgrade approved', detail: describeCapitalDecision('Approved', cost, newPurchaseCost, reason, ticket.ticketNo), actor: actorName, refNo: ticket.ticketNo },
          );
        }) : prev.assets.map(a => {
          if (a.id !== ticket.assetId) return a;
          return pushHistory(
            a,
            { date: decidedOn, type: AssetEventType.CapitalUpgradeDecided, title: 'Capital upgrade rejected', detail: describeCapitalDecision('Rejected', cost, asset?.purchaseCost ?? 0, reason, ticket.ticketNo), actor: actorName, refNo: ticket.ticketNo },
          );
        }),
      };
    });
    if (guardError) return { ok: false, error: guardError };
    if (decision === 'Approved') {
      const t = state.serviceTickets.find(x => x.id === ticketId);
      if (t) recordCostEvent({ assetId: t.assetId, kind: 'CapitalUpgrade', eventDate: today(), amount: t.actualCost ?? 0, note: reason, sourceRef: t.ticketNo });
    }
    log({
      actor: actorName, actorRole, action: `Capital upgrade ${decision.toLowerCase()}`, entityType: 'ServiceTicket', entityId: ticketId,
      summary: reason, severity: decision === 'Rejected' ? 'warning' : 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.serviceTickets, recordCostEvent]);

  // -- Insurance Claims (AUDIT fix C9: "insurance details and claims") --------------------
  // See lib/insuranceClaims.ts's header comment for the full writeup and disclosed scope
  // (Admin/Management/Superadmin only, no DOA approval chain).

  const fileInsuranceClaim = useCallback(async (draft: {
    assetId: string;
    incidentType: InsuranceClaimIncidentType;
    incidentDate: string;
    description: string;
    claimedAmount: number;
    insurerName?: string;
    insurerReference?: string;
  }): Promise<{ ok: boolean; error?: string; id?: string }> => {
    if (!canManageInsuranceClaims(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may file an insurance claim.' };
    }
    const asset = state.assets.find(a => a.id === draft.assetId);
    if (!asset) return { ok: false, error: 'Asset not found.' };
    if (draft.claimedAmount <= 0) return { ok: false, error: 'Claimed amount must be greater than zero.' };

    const id = uid('clm');
    const claimNo = await drawDocNo('insuranceClaim');
    const filedOn = today();
    const claim: InsuranceClaim = {
      ...draft, id, claimNo, status: DocStatus.Filed, filedById: currentUser.id, filedOn,
      policyNo: asset.insurancePolicyNo,
    };
    setState(prev => ({
      ...prev,
      insuranceClaims: [claim, ...prev.insuranceClaims],
      assets: prev.assets.map(a => (a.id === draft.assetId
        ? pushHistory(a, { date: filedOn, type: AssetEventType.InsuranceClaimFiled, title: 'Insurance claim filed', detail: describeClaimFiled(draft), actor: actorName, refNo: claimNo })
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Insurance claim filed', entityType: 'InsuranceClaim', entityId: id, summary: describeClaimFiled(draft), severity: 'info' });
    return { ok: true, id };
  }, [setState, log, actorName, actorRole, currentUser, state.assets, drawDocNo]);

  const updateInsuranceClaimStatus = useCallback((
    id: string,
    to: DocStatus,
    details: { settledAmount?: number; settledOn?: string; rejectionReason?: string; insurerReference?: string } = {},
  ): { ok: boolean; error?: string } => {
    if (!canManageInsuranceClaims(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may update an insurance claim.' };
    }
    const claim = state.insuranceClaims.find(c => c.id === id);
    if (!claim) return { ok: false, error: 'Insurance claim not found.' };
    if (!canTransitionClaimStatus(claim.status, to)) {
      return { ok: false, error: `A claim cannot move from ${claim.status} to ${to}.` };
    }
    const validation = validateClaimStatusChange(to, details);
    if (!validation.ok) return validation;

    const changedOn = today();
    setState(prev => ({
      ...prev,
      insuranceClaims: prev.insuranceClaims.map(c => (c.id === id ? {
        ...c, status: to,
        insurerReference: details.insurerReference ?? c.insurerReference,
        settledAmount: to === DocStatus.Settled ? details.settledAmount : c.settledAmount,
        settledOn: to === DocStatus.Settled ? details.settledOn : c.settledOn,
        rejectionReason: to === DocStatus.Rejected ? details.rejectionReason : c.rejectionReason,
      } : c)),
      assets: prev.assets.map(a => (a.id === claim.assetId
        ? pushHistory(a, { date: changedOn, type: AssetEventType.InsuranceClaimStatusChanged, title: `Insurance claim ${to.toLowerCase()}`, detail: describeClaimStatusChange(to, details), actor: actorName, refNo: claim.claimNo })
        : a)),
    }));
    log({
      actor: actorName, actorRole, action: `Insurance claim ${to.toLowerCase()}`, entityType: 'InsuranceClaim', entityId: id,
      summary: describeClaimStatusChange(to, details), severity: to === DocStatus.Rejected ? 'warning' : 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.insuranceClaims]);

  // -- Impairment & Revaluation (AUDIT fix C9, third of C9's remaining capabilities) ------------
  // See lib/revaluation.ts's header for the full writeup and disclosed scope (this one DOES go
  // through the normal DOA approval chain, unlike Insurance Claims above, and applying it only
  // adds a display-only cumulative adjustment on top of computeDepreciation's own result).

  const createAssetRevaluation = useCallback(async (
    draft: Omit<AssetRevaluation, 'id' | 'revaluationNo' | 'status' | 'approvals' | 'adjustmentAmount' | 'appliedOn'>,
  ): Promise<{ ok: boolean; error?: string; id?: string }> => {
    if (!canManageAssetRevaluation(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may file an impairment or revaluation.' };
    }
    const asset = state.assets.find(a => a.id === draft.assetId);
    if (!asset) return { ok: false, error: 'Asset not found.' };
    const validation = validateRevaluationDraft(draft.type, draft.bookValueBefore, draft.revisedValue);
    if (!validation.ok) return validation;
    // Bug fix (audit finding #8): one open impairment / revaluation per asset (the second one
    // applied would use a different "book value before"), and none on an asset being disposed of.
    const openRevaluation = state.assetRevaluations.find(r => r.assetId === draft.assetId
      && (r.status === DocStatus.PendingApproval || r.status === DocStatus.Approved));
    if (openRevaluation) return { ok: false, error: `${openRevaluation.revaluationNo} is already open for this asset. Apply or reject it first.` };
    const revalLock = findOpenDocumentRefs(draft.assetId, state).find(r => r.collection === 'disposals' || r.collection === 'replacements');
    if (revalLock) return { ok: false, error: `${asset.assetTag} is already in ${revalLock.label}. Close or cancel that first.` };

    const id = uid('rev');
    const docNo = await drawDocNo('assetRevaluation');
    const adjustmentAmount = draft.revisedValue - draft.bookValueBefore;
    setState(prev => {
      // AUDIT fix A3: the requesting employee and the asset's own category/location/department.
      const approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.AssetRevaluation, Math.abs(adjustmentAmount),
        {
          categoryIds: asset.categoryId ? [asset.categoryId] : [], locationIds: asset.locationId ? [asset.locationId] : [],
          requesterEmployeeId: draft.requestedById, departmentId: asset.departmentId,
        },
        { employees: prev.employees, departments: prev.departments },
      );
      const row: AssetRevaluation = {
        ...draft, id, revaluationNo: docNo, adjustmentAmount,
        status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved,
        approvals,
      };
      return { ...prev, assetRevaluations: [row, ...prev.assetRevaluations] };
    });
    log({
      actor: actorName, actorRole, action: `${draft.type} filed`, entityType: 'AssetRevaluation', entityId: id,
      summary: describeRevaluationRequested(draft), severity: 'info',
    });
    return { ok: true, id };
  }, [setState, log, actorName, actorRole, currentUser, state.assets, drawDocNo]);

  const actOnAssetRevaluation = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('assetRevaluations', id, decision, remarks);
    if (!res.ok) return res;
    setState(prev => ({ ...prev, assetRevaluations: prev.assetRevaluations.map(r => (r.id === id ? { ...r, ...res.data } : r)) }));
    log({ actor: actorName, actorRole, action: `Impairment/revaluation ${decision.toLowerCase()}`, entityType: 'AssetRevaluation', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  /** Posts an Approved impairment/revaluation's adjustment onto the asset -- the step that
   *  actually changes Asset.carryingValueAdjustment, separate from approval itself (mirroring
   *  completeDisposal's separation of "approved" from "executed"). bookValueBefore and
   *  adjustmentAmount are RECOMPUTED here as of the record's own valuationDate rather than
   *  trusted from request time, the same reasoning as AUDIT fix B6's completeDisposal
   *  recomputation -- approval can take long enough that another revaluation may have landed on
   *  the same asset in between. */
  const applyAssetRevaluation = useCallback((id: string): { ok: boolean; error?: string } => {
    if (!canManageAssetRevaluation(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may apply an impairment or revaluation.' };
    }
    const revaluation = state.assetRevaluations.find(r => r.id === id);
    if (!revaluation) return { ok: false, error: 'Impairment / revaluation record not found.' };
    if (revaluation.status !== DocStatus.Approved) {
      return { ok: false, error: `This record is ${revaluation.status.toLowerCase()} and cannot be applied.` };
    }
    const asset = state.assets.find(a => a.id === revaluation.assetId);
    if (!asset) return { ok: false, error: 'Asset not found.' };

    const bookValueBefore = adjustedBookValue(
      computeDepreciation(asset, revaluation.valuationDate, state.depreciationRateRules).netBookValue,
      asset.carryingValueAdjustment,
    );
    const adjustmentAmount = revaluation.revisedValue - bookValueBefore;
    const appliedOn = today();

    setState(prev => ({
      ...prev,
      assetRevaluations: prev.assetRevaluations.map(r => (r.id === id ? {
        ...r, status: DocStatus.Completed, bookValueBefore, adjustmentAmount, appliedOn,
      } : r)),
      assets: prev.assets.map(a => (a.id === revaluation.assetId
        ? pushHistory(
          { ...a, carryingValueAdjustment: (a.carryingValueAdjustment || 0) + adjustmentAmount },
          {
            date: appliedOn, type: AssetEventType.AssetValueAdjusted, title: `${revaluation.type} applied`,
            detail: describeRevaluationApplied({ type: revaluation.type, adjustmentAmount, revisedValue: revaluation.revisedValue }),
            actor: actorName, refNo: revaluation.revaluationNo,
          },
        )
        : a)),
    }));
    recordCostEvent({
      assetId: revaluation.assetId, kind: revaluation.type === 'Impairment' ? 'Impairment' : 'Revaluation',
      eventDate: revaluation.valuationDate, amount: adjustmentAmount, sourceRef: revaluation.revaluationNo,
    });
    log({
      actor: actorName, actorRole, action: `${revaluation.type} applied`, entityType: 'AssetRevaluation', entityId: id,
      summary: describeRevaluationApplied({ type: revaluation.type, adjustmentAmount, revisedValue: revaluation.revisedValue }), severity: 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.assetRevaluations, state.assets, state.depreciationRateRules, recordCostEvent]);

  // -- Consumables & Low-Value Items (AUDIT fix C9, fifth of C9's remaining capabilities) --------
  // See lib/consumables.ts's header for the full writeup and disclosed scope (OPS-role gated, no
  // DOA approval chain, a per-item embedded transaction ledger rather than per-unit asset rows).

  const createConsumableItem = useCallback(async (draft: {
    name: string;
    category: string;
    unit: string;
    locationId: string;
    departmentId?: string;
    unitCost: number;
    reorderLevel?: number;
    remarks?: string;
  }): Promise<{ ok: boolean; error?: string; id?: string }> => {
    if (!canManageConsumables(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may add a consumable item.' };
    }
    const validation = validateConsumableItemDraft(draft);
    if (!validation.ok) return validation;

    const id = uid('csm');
    const itemCode = await drawDocNo('consumable');
    const item: ConsumableItem = {
      ...draft, id, itemCode, quantityOnHand: 0, transactions: [],
      createdById: currentUser.id, createdOn: today(),
    };
    setState(prev => ({ ...prev, consumables: [item, ...prev.consumables] }));
    log({ actor: actorName, actorRole, action: 'Consumable item added', entityType: 'ConsumableItem', entityId: id, summary: `Added "${draft.name}" (${draft.unit}) to the consumables register.`, severity: 'info' });
    return { ok: true, id };
  }, [setState, log, actorName, actorRole, currentUser, drawDocNo]);

  const updateConsumableItem = useCallback((id: string, patch: {
    name?: string; category?: string; unit?: string; locationId?: string; departmentId?: string;
    unitCost?: number; reorderLevel?: number; remarks?: string;
  }): { ok: boolean; error?: string } => {
    if (!canManageConsumables(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may edit a consumable item.' };
    }
    const item = state.consumables.find(c => c.id === id);
    if (!item) return { ok: false, error: 'Consumable item not found.' };
    const validation = validateConsumableItemDraft({ ...item, ...patch });
    if (!validation.ok) return validation;

    setState(prev => ({ ...prev, consumables: prev.consumables.map(c => (c.id === id ? { ...c, ...patch } : c)) }));
    log({ actor: actorName, actorRole, action: 'Consumable item updated', entityType: 'ConsumableItem', entityId: id, summary: `Updated "${item.name}".`, severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.consumables]);

  const recordConsumableTxn = useCallback((
    itemId: string,
    type: ConsumableTxnType,
    quantity: number,
    details: { issuedToId?: string; reason?: string; refNo?: string } = {},
  ): { ok: boolean; error?: string } => {
    if (!canManageConsumables(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may record a stock movement.' };
    }
    const item = state.consumables.find(c => c.id === itemId);
    if (!item) return { ok: false, error: 'Consumable item not found.' };
    const validation = validateConsumableTxn(type, quantity, item.quantityOnHand, details.reason);
    if (!validation.ok) return validation;

    const txn = { ...details, id: uid('ctx'), type, quantity, date: today(), actor: actorName };
    setState(prev => ({
      ...prev,
      consumables: prev.consumables.map(c => (c.id === itemId ? {
        ...c,
        transactions: [txn, ...c.transactions],
        quantityOnHand: recomputeQuantityOnHand([...c.transactions, txn]),
      } : c)),
    }));
    log({
      actor: actorName, actorRole, action: `Consumable stock ${type.toLowerCase()}`, entityType: 'ConsumableItem', entityId: itemId,
      summary: `${item.name}: ${describeConsumableTxn({ type, quantity, reason: details.reason })}`, severity: type === ConsumableTxnType.WrittenOff ? 'warning' : 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.consumables]);

  // -- Meter / Usage Readings (AUDIT fix C9, sixth of C9's remaining capabilities) ---------------
  // See lib/meterReadings.ts's header for the full writeup and disclosed scope. Deliberately gated
  // the same way addComponent is (the caller -- pages/AssetRegister.tsx's `canEdit` -- decides who
  // may call this, not a role check in here), not a canManageX function like the OPS-only
  // Consumables/Insurance Claims/Revaluation actions above -- see that header for why.

  const recordMeterReading = useCallback((
    assetId: string,
    meterType: MeterType,
    readingValue: number,
    details: { meterUnit?: string; readingDate?: string; isReset?: boolean; remarks?: string } = {},
  ): { ok: boolean; error?: string } => {
    const asset = state.assets.find(a => a.id === assetId);
    if (!asset) return { ok: false, error: 'Asset not found.' };
    const validation = validateMeterReading(readingValue, asset.latestMeterReading, details.isReset);
    if (!validation.ok) return validation;

    const readingDate = details.readingDate || today();
    const recordedOn = today();
    const reading: MeterReading = {
      id: uid('mtr'), assetId, meterType, meterUnit: details.meterUnit, readingValue, readingDate,
      isReset: details.isReset || undefined, remarks: details.remarks, recordedById: currentUser.id, recordedOn,
    };
    setState(prev => ({
      ...prev,
      meterReadings: [reading, ...prev.meterReadings],
      assets: prev.assets.map(a => (a.id === assetId
        ? pushHistory(
          { ...a, meterType, meterUnit: details.meterUnit ?? a.meterUnit, latestMeterReading: readingValue, latestMeterReadingOn: readingDate },
          { date: readingDate, type: AssetEventType.MeterReadingRecorded, title: 'Meter reading recorded', detail: describeMeterReading(reading), actor: actorName },
        )
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Meter reading recorded', entityType: 'Asset', entityId: assetId, summary: describeMeterReading(reading), severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.assets]);

  // AUDIT fix C9 ("preventive maintenance without AMC"): sets, changes or clears an asset's
  // maintenance-interval schedule and recomputes its pmNextDueOn cache -- see
  // lib/preventiveMaintenance.ts's own header for why an AMC-covered asset never gets this
  // schedule (isUnderAmc). A schedule's first due date is always baselined from TODAY, never the
  // asset's (possibly years-old) purchase date -- an existing schedule being changed instead
  // baselines from pmLastDoneOn, so a visit already logged against the old interval isn't lost.
  // No separate role-check function here, same as recordMeterReading/addComponent above -- the
  // calling page's own canEdit decides who may reach this.
  const schedulePmMaintenance = useCallback((assetId: string, intervalDays: number | undefined): { ok: boolean; error?: string } => {
    const asset = state.assets.find(a => a.id === assetId);
    if (!asset) return { ok: false, error: 'Asset not found.' };
    if (isUnderAmc(asset)) return { ok: false, error: 'This asset is covered under an AMC contract -- its preventive maintenance is scheduled there, not here.' };

    if (intervalDays == null) {
      // Clearing the schedule deliberately keeps pmLastDoneOn (the historical record of the last
      // completed visit) -- only the forward-looking next-due date and the interval itself clear,
      // the same "clear the type, keep the history" convention meterType's own clearing follows.
      setState(prev => ({
        ...prev,
        assets: prev.assets.map(a => (a.id === assetId
          ? pushHistory(
            { ...a, pmIntervalDays: undefined, pmNextDueOn: undefined },
            { date: today(), type: AssetEventType.PmScheduleUpdated, title: 'Maintenance schedule cleared', detail: 'No longer on a preventive maintenance schedule.', actor: actorName },
          )
          : a)),
      }));
      return { ok: true };
    }

    const validation = validatePmInterval(intervalDays);
    if (!validation.ok) return validation;

    const baseline = asset.pmLastDoneOn || today();
    const nextDueOn = computeNextPmDue(intervalDays, baseline);
    setState(prev => ({
      ...prev,
      assets: prev.assets.map(a => (a.id === assetId
        ? pushHistory(
          { ...a, pmIntervalDays: intervalDays, pmNextDueOn: nextDueOn },
          { date: today(), type: AssetEventType.PmScheduleUpdated, title: 'Maintenance schedule set', detail: `Every ${intervalDays} day(s) -- next due ${nextDueOn}.`, actor: actorName },
        )
        : a)),
    }));
    return { ok: true };
  }, [setState, actorName, state.assets]);

  // AUDIT fix C9 ("preventive maintenance without AMC"): logs a completed visit against the
  // asset's own schedule and rolls pmLastDoneOn/pmNextDueOn forward from it -- mirrors
  // recordMeterReading's "validate, append to the log, update the asset's maintained cache" shape.
  const recordPmVisit = useCallback((
    assetId: string,
    completedOn: string,
    details: { technician?: string; cost?: number; remarks?: string } = {},
  ): { ok: boolean; error?: string } => {
    const asset = state.assets.find(a => a.id === assetId);
    if (!asset) return { ok: false, error: 'Asset not found.' };
    if (isUnderAmc(asset)) return { ok: false, error: 'This asset is covered under an AMC contract -- log maintenance visits there instead.' };
    if (!asset.pmIntervalDays) return { ok: false, error: 'Set a maintenance interval before recording a visit.' };

    const recordedOn = today();
    const visit: PmVisit = {
      id: uid('pmv'), assetId, completedOn, technician: details.technician, cost: details.cost,
      remarks: details.remarks, recordedById: currentUser.id, recordedOn,
    };
    const nextDueOn = computeNextPmDue(asset.pmIntervalDays, completedOn);
    setState(prev => ({
      ...prev,
      pmVisits: [visit, ...prev.pmVisits],
      assets: prev.assets.map(a => (a.id === assetId
        ? pushHistory(
          { ...a, pmLastDoneOn: completedOn, pmNextDueOn: nextDueOn },
          { date: completedOn, type: AssetEventType.PmVisitRecorded, title: 'Preventive maintenance completed', detail: describePmVisit(visit), actor: actorName },
        )
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Preventive maintenance completed', entityType: 'Asset', entityId: assetId, summary: describePmVisit(visit), severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser, state.assets]);

  // -- Replacement --------------------------------------------------------------

  const createReplacement = useCallback(async (draft: Omit<Replacement, 'id' | 'replacementNo' | 'status' | 'approvals'>): Promise<string> => {
    // AUDIT fix C1: see createTransfer's identical guard above.
    const locked = findFirstLockedAsset([draft.oldAssetId], state);
    if (locked) {
      const tag = state.assets.find(a => a.id === locked.assetId)?.assetTag || locked.assetId;
      throw new Error(`Asset ${tag} is already in ${describeLock(locked.refs)}. Close or cancel that first.`);
    }
    const id = uid('rpl');
    const docNo = await drawDocNo('replacement');
    setState(prev => {
      const asset = prev.assets.find(a => a.id === draft.oldAssetId);
      // AUDIT fix A3: the requesting employee and the (old) asset's own department.
      const approvals = resolveApprovalChain(
        prev.doaRules, ApprovalDocType.Replacement, draft.estimatedCost,
        { categoryIds: asset ? [asset.categoryId] : [], locationIds: asset ? [asset.locationId] : [], requesterEmployeeId: draft.requestedById, departmentId: asset?.departmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      const row: Replacement = { ...draft, id, replacementNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved, approvals };
      return { ...prev, replacements: [row, ...prev.replacements] };
    });
    log({ actor: actorName, actorRole, action: 'Replacement requested', entityType: 'Replacement', entityId: id, summary: draft.reason, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo, state]);

  const actOnReplacement = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('replacements', id, decision, remarks);
    if (!res.ok) return res;
    setState(prev => ({ ...prev, replacements: prev.replacements.map(r => (r.id === id ? { ...r, ...res.data } : r)) }));
    log({ actor: actorName, actorRole, action: `Replacement ${decision.toLowerCase()}`, entityType: 'Replacement', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  // A4 fix (Code Review finding, High): completion actions used to run purely on
  // whatever status the UI's "Complete" button happened to be rendered for, so a
  // stale tab, a double-click, or a second user acting on the same record could
  // re-run the completion against a replacement/disposal that was no longer in
  // Approved status. Each function below re-checks status itself, inside the
  // setState updater (so it sees the latest committed state, not a stale closure),
  // and returns { ok, error? } so the caller can surface a message instead of
  // silently no-op'ing or double-applying the side effects.
  // AUDIT fix C4 ("Replacement does not derecognise the old asset"): completing a replacement
  // used to just flip the old asset's AssetStatus -- no link to a disposal, no gain/loss, no
  // vendor credit, and "Return to Vendor" simply became Retired with nothing behind it. Every
  // disposition except "Return to Store" (which keeps the asset on the register -- nothing to
  // derecognise) now auto-creates an already-Completed, linked Disposal using the same
  // recomputeDerecognition() math completeDisposal uses, so the old asset's gross cost /
  // accumulated depreciation / book value / gain-or-loss are actually recorded, not implied.
  // "Return to Vendor" now derecognises via DisposalMode.Buyback (vendor credit in place of a
  // cash sale price) instead of a bare "Retired" with no transaction behind it, and "Sell" is
  // now derecognised immediately here (with the realised value captured at completion) instead
  // of being left in AwaitingDisposal limbo for someone to remember to dispose of separately --
  // both are intentional behavior changes this fix makes, not incidental ones.
  //
  // Also carries the OLD asset's remaining warranty onto the NEW asset for a Warranty
  // Replacement (ReplacementReason.Warranty): it's a continuation of the same manufacturer
  // warranty, not a fresh one starting from zero.
  //
  // Now async (it draws a document number for the linked disposal, like every other create*
  // function here) and takes the realised value / vendor credit entered at completion time.
  const completeReplacement = useCallback(async (id: string, newAssetId: string | undefined, realisedValue = 0): Promise<{ ok: boolean; error?: string }> => {
    const replacement = state.replacements.find(r => r.id === id);
    if (!replacement) return { ok: false, error: 'Replacement not found.' };
    if (replacement.status !== DocStatus.Approved) {
      return { ok: false, error: `This replacement is ${replacement.status.toLowerCase()} and cannot be completed.` };
    }
    if (!state.assets.some(a => a.id === replacement.oldAssetId)) {
      return { ok: false, error: 'The old asset on this replacement no longer exists.' };
    }

    const mode = replacementDispositionToDisposalMode(replacement.oldAssetDisposition);
    const disposalId = mode ? uid('dsp') : undefined;
    const disposalNo = mode ? await drawDocNo('disposal') : undefined;

    let guardError: string | null = null;
    setState(prev => {
      const liveReplacement = prev.replacements.find(r => r.id === id);
      if (!liveReplacement) { guardError = 'Replacement not found.'; return prev; }
      if (liveReplacement.status !== DocStatus.Approved) {
        guardError = `This replacement is ${liveReplacement.status.toLowerCase()} and cannot be completed.`;
        return prev;
      }
      const liveOldAsset = prev.assets.find(a => a.id === liveReplacement.oldAssetId);
      if (!liveOldAsset) { guardError = 'The old asset on this replacement no longer exists.'; return prev; }

      const completedOn = today();
      const value = linkedDisposalRealisedValue(liveReplacement.oldAssetDisposition, realisedValue);
      const derecognition = mode
        ? recomputeDerecognition([{ assetId: liveOldAsset.id, bookValue: 0, realisedValue: value }], prev.assets, completedOn, prev.depreciationRateRules)
        : null;
      const dispositionStatus: AssetStatus = mode ? DISPOSAL_STATUS[mode] : AssetStatus.InStore;
      const gainLoss = derecognition ? value - derecognition.totalBookValue : 0;
      const carryWarranty = liveReplacement.reason === ReplacementReason.Warranty;

      const newDisposal: Disposal | null = mode && disposalId && disposalNo && derecognition ? {
        id: disposalId,
        disposalNo,
        mode,
        lines: derecognition.lines,
        totalGrossCost: derecognition.totalGrossCost,
        totalAccumulatedDepreciation: derecognition.totalAccumulatedDepreciation,
        totalBookValue: derecognition.totalBookValue,
        totalRealisedValue: value,
        gainLoss,
        reason: `Auto-created on completion of replacement ${liveReplacement.replacementNo}`,
        requestedById: liveReplacement.requestedById,
        requestedOn: completedOn,
        disposalDate: completedOn,
        status: DocStatus.Completed,
        approvals: [],
      } : null;

      return {
        ...prev,
        replacements: prev.replacements.map(r => (r.id === id ? {
          ...r, status: DocStatus.Completed, newAssetId, completedOn,
          realisedValue: mode ? value : undefined,
          linkedDisposalId: newDisposal?.id, linkedDisposalNo: newDisposal?.disposalNo,
        } : r)),
        disposals: newDisposal ? [newDisposal, ...prev.disposals] : prev.disposals,
        assets: prev.assets.map(a => {
          if (a.id === liveReplacement.oldAssetId) {
            const patch: Partial<Asset> = {
              status: dispositionStatus,
              custodianId: undefined,
              ...(newDisposal ? { disposal: { mode: newDisposal.mode, date: completedOn, realisedValue: value, refNo: newDisposal.disposalNo } } : {}),
            };
            return pushHistory({ ...a, ...patch }, {
              date: completedOn,
              type: AssetEventType.Replaced,
              title: 'Replaced',
              detail: newDisposal
                ? `Replaced and derecognised under ${newDisposal.disposalNo} (${newDisposal.mode}) — ${formatCurrency(value)} realised, gain/loss ${formatCurrency(gainLoss)}`
                : `Replaced under ${liveReplacement.replacementNo} (returned to store)`,
              actor: actorName,
              refNo: liveReplacement.replacementNo,
            });
          }
          if (newAssetId && a.id === newAssetId) {
            const patch: Partial<Asset> = {
              status: AssetStatus.InUse, custodianId: liveOldAsset.custodianId, departmentId: liveOldAsset.departmentId, locationId: liveOldAsset.locationId,
              ...(carryWarranty ? { warrantyExpiry: liveOldAsset.warrantyExpiry } : {}),
            };
            return pushHistory(
              { ...a, ...patch },
              {
                date: completedOn, type: AssetEventType.Assigned, title: 'Issued as replacement',
                detail: `Issued in place of ${liveOldAsset.assetTag} under ${liveReplacement.replacementNo}${carryWarranty ? ' — warranty carried over from the replaced asset' : ''}`,
                actor: actorName, refNo: liveReplacement.replacementNo,
              },
            );
          }
          return a;
        }),
      };
    });
    if (guardError) return { ok: false, error: guardError };
    log({
      actor: actorName, actorRole, action: 'Replacement completed', entityType: 'Replacement', entityId: id,
      summary: mode ? `Old asset derecognised via ${mode}${disposalNo ? ` (linked disposal ${disposalNo})` : ''}.` : 'Old asset returned to store.',
      severity: 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole, state, drawDocNo]);

  // -- Disposal ----------------------------------------------------------------

  const createDisposal = useCallback(async (draft: Omit<Disposal, 'id' | 'disposalNo' | 'status' | 'approvals'>): Promise<string> => {
    // AUDIT fix C1: see createTransfer's identical guard above.
    const locked = findFirstLockedAsset(draft.lines.map(l => l.assetId), state);
    if (locked) {
      const tag = state.assets.find(a => a.id === locked.assetId)?.assetTag || locked.assetId;
      throw new Error(`Asset ${tag} is already in ${describeLock(locked.refs)}. Close or cancel that first.`);
    }
    // Bug fix (audit finding #8): a booked asset cannot be disposed of out from under the booking.
    const bookedLine = draft.lines.find(l => activeReservationFor(l.assetId, state.assetReservations));
    if (bookedLine) {
      const tag = state.assets.find(a => a.id === bookedLine.assetId)?.assetTag || bookedLine.assetId;
      throw new Error(`Asset ${tag} has an active reservation. Cancel or return it first.`);
    }
    const id = uid('dsp');
    const docNo = await drawDocNo('disposal');
    setState(prev => {
      const categoryIds = draft.lines.map(l => prev.assets.find(a => a.id === l.assetId)?.categoryId).filter(Boolean) as string[];
      // AUDIT fix A3: the requesting employee, and the first line's asset department as the
      // best-effort stand-in for a DepartmentHead rule (a disposal can span several assets).
      const dsDepartmentId = prev.assets.find(a => a.id === draft.lines[0]?.assetId)?.departmentId;
      const approvals = resolveApprovalChain(
        // Bug fix (audit finding #2): route on the larger of sale proceeds and the book value
        // being taken off the books, so a Rs 0 scrap of a high-value asset is not approved at the
        // lowest band.
        prev.doaRules, ApprovalDocType.Disposal,
        disposalApprovalBasis(draft.totalRealisedValue, draft.lines, prev.assets, today(), prev.depreciationRateRules),
        { categoryIds, locationIds: [], requesterEmployeeId: draft.requestedById, departmentId: dsDepartmentId },
        { employees: prev.employees, departments: prev.departments },
      );
      const row: Disposal = { ...draft, id, disposalNo: docNo, status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved, approvals };
      return { ...prev, disposals: [row, ...prev.disposals] };
    });
    log({ actor: actorName, actorRole, action: 'Disposal requested', entityType: 'Disposal', entityId: id, summary: draft.reason, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo, state]);

  const actOnDisposal = useCallback(async (id: string, decision: ApprovalStatus.Approved | ApprovalStatus.Rejected, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await actOnDocument('disposals', id, decision, remarks);
    if (!res.ok) return res;
    setState(prev => ({ ...prev, disposals: prev.disposals.map(d => (d.id === id ? { ...d, ...res.data } : d)) }));
    log({ actor: actorName, actorRole, action: `Disposal ${decision.toLowerCase()}`, entityType: 'Disposal', entityId: id, summary: remarks || `${decision} by ${actorName}`, severity: decision === ApprovalStatus.Rejected ? 'warning' : 'info' });
    return { ok: true };
  }, [actOnDocument, setState, log, actorName, actorRole]);

  /** AUDIT fix B6 ("Disposal book value is a snapshot at request time"): the request-time
   *  bookValue/totalBookValue/gainLoss (computed when the disposal was first raised, see
   *  pages/Disposals.tsx's NewDisposalForm) is only ever a working estimate from here on.
   *  Completion -- which can happen weeks or months after approval, on whatever disposalDate the
   *  asset actually left the premises -- now RECOMPUTES book value as of that real date before
   *  derecognising anything, so a disposal approved in March and executed in June derecognises
   *  June's NBV, not March's. The three figures behind that derecognition entry (grossCost,
   *  accumulatedDepreciation, bookValue) are written onto the completed disposal permanently --
   *  unlike the live NBV shown elsewhere in the app, this is the one place that's meant to be a
   *  fixed historical record rather than a recalculated-on-every-render estimate.
   *  realisedValue (and any GST on it, taxAmount -- see createDisposal/pages/Disposals.tsx) is
   *  the agreed sale consideration from the request and isn't touched here; gainLoss is
   *  therefore recomputed as that unchanged sale value minus the freshly-recomputed book value. */
  const completeDisposal = useCallback((id: string, disposalDate: string, invoiceNo?: string): { ok: boolean; error?: string } => {
    // Bug fix (audit finding #7): completing a disposal derecognises assets, but had no role gate.
    if (!canCompleteDisposal(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may complete a disposal.' };
    }
    let modeForLog: string = 'Disposal';
    let guardError: string | null = null;
    let itcTotal = 0;
    let itcUnknown = 0;
    setState(prev => {
      const disposal = prev.disposals.find(d => d.id === id);
      if (!disposal) { guardError = 'Disposal not found.'; return prev; }
      if (disposal.status !== DocStatus.Approved) {
        guardError = `This disposal is ${disposal.status.toLowerCase()} and cannot be completed.`;
        return prev;
      }
      // Bug fix (audit finding #7): a disposal dated inside an already-locked depreciation period
      // would restate figures that have been posted to the ledger.
      const lockedThrough = latestLockedPeriodEnd(prev.depreciationPeriods);
      if (lockedThrough && disposalDate <= lockedThrough) {
        guardError = `Depreciation is locked through ${lockedThrough}. The disposal date must be after that.`;
        return prev;
      }
      // Bug fix (audit finding #7): an asset that already left the register cannot be disposed twice.
      const alreadyGone = disposal.lines
        .map(l => prev.assets.find(a => a.id === l.assetId))
        .find(a => a && !isDisposableStatus(a.status));
      if (alreadyGone) {
        guardError = `${alreadyGone.assetTag} is already ${alreadyGone.status.toLowerCase()} and cannot be disposed of again.`;
        return prev;
      }
      modeForLog = disposal.mode;
      const assetIds = disposal.lines.map(l => l.assetId);
      const finalStatus = DISPOSAL_STATUS[disposal.mode];

      const { lines: recomputedLines, totalGrossCost, totalAccumulatedDepreciation, totalBookValue } =
        recomputeDerecognition(disposal.lines, prev.assets, disposalDate, prev.depreciationRateRules);
      const gainLoss = disposal.totalRealisedValue - totalBookValue;
      // Phase 3.7: GST credit to pay back on each asset (CGST Act s.18(6)). Undefined when the
      // credit availed was never recorded for that asset, so nothing is invented.
      const reversalOf = (assetId: string, taxOnSale: number): number | undefined => {
        const asset = prev.assets.find(x => x.id === assetId);
        const availed = asset?.costBreakdown?.itcAvailed;
        if (!asset || availed === undefined) return undefined;
        return itcReversalOnDisposal(availed, asset.capitalizedOn || asset.purchaseDate, disposalDate, disposal.mode, taxOnSale).payable;
      };
      const itcReversals = new Map(recomputedLines.map(l => [l.assetId, reversalOf(l.assetId, l.taxAmount || 0)] as const));
      itcTotal = Array.from(itcReversals.values()).reduce<number>((t, v) => t + (v ?? 0), 0);
      itcUnknown = Array.from(itcReversals.values()).filter(v => v === undefined).length;

      return {
        ...prev,
        disposals: prev.disposals.map(d => (d.id === id ? {
          ...d,
          status: DocStatus.Completed,
          disposalDate,
          invoiceNo,
          lines: recomputedLines,
          totalGrossCost,
          totalAccumulatedDepreciation,
          totalBookValue,
          gainLoss,
        } : d)),
        assets: prev.assets.map(a => {
          if (!assetIds.includes(a.id)) return a;
          const line = recomputedLines.find(l => l.assetId === a.id)!;
          return pushHistory(
            { ...a, status: finalStatus, custodianId: undefined, disposal: { mode: disposal.mode, date: disposalDate, realisedValue: line.realisedValue, refNo: disposal.disposalNo, itcReversal: itcReversals.get(a.id) } },
            {
              date: disposalDate,
              type: AssetEventType.Disposed,
              title: disposal.mode,
              detail: `Disposed under ${disposal.disposalNo} — NBV ${formatCurrency(line.bookValue)} as of ${disposalDate}, realised ${formatCurrency(line.realisedValue)}${itcReversals.get(a.id) !== undefined ? `, GST credit to reverse ${formatCurrency(itcReversals.get(a.id)!)}` : ', GST credit availed not recorded'}`,
              actor: actorName,
              refNo: disposal.disposalNo,
            },
          );
        }),
      };
    });
    if (guardError) return { ok: false, error: guardError };
    log({
      actor: actorName, actorRole, action: 'Disposal completed', entityType: 'Disposal', entityId: id,
      summary: `${modeForLog} completed.${itcTotal > 0 ? ` GST credit to reverse: ${formatCurrency(itcTotal)}.` : ''}${itcUnknown > 0 ? ` ${itcUnknown} asset(s) had no GST credit recorded; check the reversal manually.` : ''}`,
      severity: itcUnknown > 0 || itcTotal > 0 ? 'warning' : 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser]);

  // -- DOA -----------------------------------------------------------------------

  const saveDoaRule = useCallback((rule: DoaRule) => {
    const row = { ...rule, id: rule.id || uid('doa') };
    setState(prev => ({ ...prev, doaRules: upsertById(prev.doaRules, row) }));
    log({ actor: actorName, actorRole, action: 'DOA rule saved', entityType: 'DoaRule', entityId: row.id, summary: `${row.docType} - L${row.level} ${row.approverTitle}`, severity: 'info' });
  }, [setState, log, actorName, actorRole]);

  const toggleDoaRule = useCallback((id: string, active: boolean) => {
    setState(prev => ({ ...prev, doaRules: prev.doaRules.map(r => (r.id === id ? { ...r, active } : r)) }));
  }, [setState]);

  const saveDelegation = useCallback((delegation: DoaDelegation) => {
    const row = { ...delegation, id: delegation.id || uid('del') };
    setState(prev => ({ ...prev, delegations: upsertById(prev.delegations, row) }));
    log({ actor: actorName, actorRole, action: 'Delegation granted', entityType: 'DoaDelegation', entityId: row.id, summary: row.reason, severity: 'info' });
  }, [setState, log, actorName, actorRole]);

  const toggleDelegation = useCallback((id: string, active: boolean) => {
    setState(prev => ({ ...prev, delegations: prev.delegations.map(d => (d.id === id ? { ...d, active } : d)) }));
  }, [setState]);

  /**
   * Whether the DOA matrix has ANY active rule for this document type, at any amount. Submission
   * screens must call this before creating a Requisition, Purchase Order, Disposal, etc. and
   * block submission if it's false — otherwise a document type with zero configured rules
   * silently auto-approves every document, regardless of value. See AUDIT fix GOV-01 and
   * lib/doa.ts's hasActiveRulesFor for why this is a different question from "did a rule match
   * this amount".
   */
  const hasActiveDoaRules = useCallback(
    (docType: ApprovalDocType) => hasActiveRulesFor(state.doaRules, docType),
    [state.doaRules],
  );

  // -- Tax Code Master (AUDIT fix B2) ---------------------------------------------

  const saveTaxCode = useCallback((code: TaxCode) => {
    const row = { ...code, id: code.id || uid('tax') };
    setState(prev => ({
      ...prev,
      // Only one tax code should be the auto-pick default at a time (see TaxCode.isDefault's
      // doc comment) -- saving a row with isDefault true clears it on every other row rather
      // than silently leaving two rows both claiming to be the default, which would make
      // defaultTaxCode's choice depend on array order.
      taxCodes: upsertById(prev.taxCodes.map(t => (row.isDefault && t.id !== row.id ? { ...t, isDefault: false } : t)), row),
    }));
    log({ actor: actorName, actorRole, action: 'Tax code saved', entityType: 'TaxCode', entityId: row.id, summary: `${row.code} — ${row.ratePercent}% (${row.itcEligible ? 'ITC eligible' : 'ITC ineligible'})`, severity: 'info' });
  }, [setState, log, actorName, actorRole]);

  const toggleTaxCode = useCallback((id: string, active: boolean) => {
    setState(prev => ({ ...prev, taxCodes: prev.taxCodes.map(t => (t.id === id ? { ...t, active } : t)) }));
  }, [setState]);

  // -- Audit -----------------------------------------------------------------------

  const createAuditPlan = useCallback(async (draft: Omit<AuditPlan, 'id' | 'auditNo' | 'status' | 'lines' | 'createdOn'>): Promise<string> => {
    const id = uid('aud');
    const docNo = await drawDocNo('audit');
    setState(prev => {
      // AUDIT fix C5 ("Scope is a snapshot at creation ... already sold or scrapped assets are
      // included"): an asset with nothing left to verify (already sold/scrapped/written off/
      // lost/retired) is excluded up front, rather than sitting in the audit as a line nobody
      // can usefully act on.
      const inScope = prev.assets.filter(a => {
        if (!isAuditableStatus(a.status)) return false;
        // AUDIT fix C7: an archived asset has nothing left to verify either -- same reasoning as
        // the disposed-status exclusion just above.
        if (isArchived(a)) return false;
        if (draft.scopeType === 'All') return true;
        if (draft.scopeType === 'Location') return draft.scopeIds.includes(a.locationId);
        if (draft.scopeType === 'Department') return draft.scopeIds.includes(a.departmentId);
        if (draft.scopeType === 'Category') return draft.scopeIds.includes(a.categoryId);
        return false;
      });
      const lines: VerificationLine[] = inScope.map(a => ({
        assetId: a.id, expectedLocationId: a.locationId, expectedCustodianId: a.custodianId, result: VerificationResult.Pending,
      }));
      const row: AuditPlan = { ...draft, id, auditNo: docNo, status: DocStatus.InProgress, lines, createdOn: today() };
      return { ...prev, auditPlans: [row, ...prev.auditPlans] };
    });
    log({ actor: actorName, actorRole, action: 'Audit plan created', entityType: 'AuditPlan', entityId: id, summary: draft.title, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo]);

  const recordVerification = useCallback((auditId: string, line: VerificationLine) => {
    setState(prev => ({
      ...prev,
      auditPlans: prev.auditPlans.map(plan =>
        plan.id === auditId ? { ...plan, lines: plan.lines.map(l => (l.assetId === line.assetId ? { ...line, verifiedOn: today() } : l)) } : plan,
      ),
    }));
  }, [setState]);

  // AUDIT fix C5 ("Audit does not act on findings"): Not Found and Condition Issue results used
  // to do nothing at sign-off, and Location/Custodian mismatches overwrote the register
  // immediately with no approval. Now:
  //   - Found: unchanged -- stamps lastVerifiedOn/lastVerifiedBy.
  //   - Location/Custodian mismatch, Condition Issue: NO LONGER applied here. Each queues as
  //     correctionStatus: 'Pending' on its line instead, actually applied (or discarded) only
  //     through the separate, role-gated decideAuditCorrection below.
  //   - Not Found: auto-raises a write-off Disposal (DisposalMode.Lost) that still has to clear
  //     the normal DOA chain -- "mark as Lost PENDING INVESTIGATION with DOA-approved
  //     write-off", not an immediate status flip. Skipped (left as a plain Not Found with no
  //     linked disposal) if the asset is already claimed by another open document (AUDIT fix
  //     C1's lock -- no duplicate write-off requests) or has already been disposed through some
  //     other flow since the audit started.
  // Now async: each Not Found line draws its own disposal document number up front, the same
  // way every other create* function in this file does.
  const signOffAudit = useCallback(async (auditId: string, observations: string): Promise<void> => {
    const plan = state.auditPlans.find(p => p.id === auditId);
    if (!plan) return;

    const writeOffDocNos = new Map<string, { disposalId: string; disposalNo: string }>();
    for (const line of plan.lines) {
      if (!resultNeedsWriteOff(line.result)) continue;
      const asset = state.assets.find(a => a.id === line.assetId);
      if (!asset || !isAuditableStatus(asset.status)) continue; // already disposed some other way
      if (findFirstLockedAsset([line.assetId], state)) continue; // already claimed -- no duplicate
      // Bug fix (audit finding #2): with no active Disposal approval rules the write-off would be
      // auto-approved. Do not raise it; tell the user instead so they can set the rules up first.
      if (!hasActiveRulesFor(state.doaRules, ApprovalDocType.Disposal)) {
        log({ actor: actorName, actorRole, action: 'Audit write-off not raised', entityType: 'AuditPlan', entityId: auditId, summary: `${asset.assetTag} was Not Found but no active Disposal approval rules exist, so no write-off was raised.`, severity: 'warning' });
        continue;
      }
      writeOffDocNos.set(line.assetId, { disposalId: uid('dsp'), disposalNo: await drawDocNo('disposal') });
    }

    let raisedCount = 0;
    setState(prev => {
      const livePlan = prev.auditPlans.find(p => p.id === auditId);
      if (!livePlan) return prev;
      const completedOn = today();
      const newDisposals: Disposal[] = [];

      const newLines: VerificationLine[] = livePlan.lines.map(line => {
        if (resultNeedsCorrectionApproval(line.result)) {
          return { ...line, correctionStatus: 'Pending' as const };
        }
        if (resultNeedsWriteOff(line.result)) {
          const docIds = writeOffDocNos.get(line.assetId);
          const asset = prev.assets.find(a => a.id === line.assetId);
          if (!docIds || !asset || !isAuditableStatus(asset.status)) return line;
          const { lines: recomputedLines, totalGrossCost, totalAccumulatedDepreciation, totalBookValue } =
            recomputeDerecognition([{ assetId: asset.id, bookValue: 0, realisedValue: 0 }], prev.assets, completedOn, prev.depreciationRateRules);
          const approvals = resolveApprovalChain(
            // Bug fix (audit finding #2): route on the book value being written off, not on 0.
            prev.doaRules, ApprovalDocType.Disposal, Math.max(0, totalBookValue),
            { categoryIds: [asset.categoryId], locationIds: [asset.locationId], requesterEmployeeId: livePlan.auditorId, departmentId: asset.departmentId },
            { employees: prev.employees, departments: prev.departments },
          );
          newDisposals.push({
            id: docIds.disposalId,
            disposalNo: docIds.disposalNo,
            mode: DisposalMode.Lost,
            lines: recomputedLines,
            totalGrossCost,
            totalAccumulatedDepreciation,
            totalBookValue,
            totalRealisedValue: 0,
            gainLoss: -totalBookValue,
            reason: `Not Found during physical verification audit ${livePlan.auditNo} -- pending investigation`,
            requestedById: livePlan.auditorId,
            requestedOn: completedOn,
            status: approvals.length ? DocStatus.PendingApproval : DocStatus.Approved,
            approvals,
          });
          raisedCount += 1;
          return { ...line, linkedDisposalId: docIds.disposalId, linkedDisposalNo: docIds.disposalNo };
        }
        return line;
      });

      return {
        ...prev,
        auditPlans: prev.auditPlans.map(p => (p.id === auditId ? { ...p, status: DocStatus.SignedOff, observations, signedOffBy: actorName, signedOffOn: completedOn, lines: newLines } : p)),
        disposals: newDisposals.length ? [...newDisposals, ...prev.disposals] : prev.disposals,
        assets: prev.assets.map(a => {
          const line = newLines.find(l => l.assetId === a.id);
          if (!line) return a;
          if (line.result === VerificationResult.Found) {
            return pushHistory({ ...a, lastVerifiedOn: completedOn, lastVerifiedBy: actorName }, { date: completedOn, type: AssetEventType.Verified, title: 'Verified', detail: `Confirmed during ${livePlan.auditNo}`, actor: actorName, refNo: livePlan.auditNo });
          }
          if (line.linkedDisposalNo) {
            return pushHistory({ ...a, lastVerifiedOn: completedOn, lastVerifiedBy: actorName }, { date: completedOn, type: AssetEventType.Verified, title: 'Not Found on audit', detail: `Reported Not Found during ${livePlan.auditNo} -- write-off requested under ${line.linkedDisposalNo}, pending approval`, actor: actorName, refNo: livePlan.auditNo });
          }
          return a;
        }),
      };
    });
    log({
      actor: actorName, actorRole, action: 'Audit signed off', entityType: 'AuditPlan', entityId: auditId,
      summary: raisedCount > 0 ? `${observations.slice(0, 100)} (${raisedCount} write-off request${raisedCount === 1 ? '' : 's'} raised)` : observations.slice(0, 120),
      severity: 'info',
    });
  }, [setState, log, actorName, actorRole, state, drawDocNo]);

  // AUDIT fix C5: the register-correction half of "require approval for register corrections" --
  // applies (Approved) or discards (Rejected) a single queued Location/Custodian/Condition
  // finding. Gated the same way B10 gates an unreviewed financial-field edit: a typed reason,
  // and only Superadmin/Admin/Management may decide (see lib/audit.ts's
  // canDecideAuditCorrection) -- enforced here, not just hidden in the UI.
  const decideAuditCorrection = useCallback((auditId: string, assetId: string, decision: 'Approved' | 'Rejected', reason: string): { ok: boolean; error?: string } => {
    if (!canDecideAuditCorrection(currentUser.role)) {
      return { ok: false, error: 'Only Admin, Management or Superadmin may decide a register correction.' };
    }
    if (!reason.trim()) return { ok: false, error: 'A reason is required.' };

    let guardError: string | null = null;
    setState(prev => {
      const plan = prev.auditPlans.find(p => p.id === auditId);
      if (!plan) { guardError = 'Audit plan not found.'; return prev; }
      const line = plan.lines.find(l => l.assetId === assetId);
      if (!line) { guardError = 'That asset is not on this audit.'; return prev; }
      if (line.correctionStatus !== 'Pending') { guardError = 'This correction has already been decided.'; return prev; }

      const decidedOn = today();
      return {
        ...prev,
        auditPlans: prev.auditPlans.map(p => (p.id === auditId ? {
          ...p,
          lines: p.lines.map(l => (l.assetId === assetId ? { ...l, correctionStatus: decision, correctionDecidedBy: actorName, correctionDecidedOn: decidedOn, correctionReason: reason } : l)),
        } : p)),
        assets: decision === 'Approved' ? prev.assets.map(a => {
          if (a.id !== assetId) return a;
          const patch = buildCorrectionPatch(line);
          return pushHistory(
            { ...a, ...patch, lastVerifiedOn: decidedOn, lastVerifiedBy: actorName },
            { date: decidedOn, type: AssetEventType.Verified, title: 'Register corrected on audit', detail: `${line.result} from ${plan.auditNo} approved by ${actorName}: ${reason}`, actor: actorName, refNo: plan.auditNo },
          );
        }) : prev.assets,
      };
    });
    if (guardError) return { ok: false, error: guardError };
    log({
      actor: actorName, actorRole, action: `Audit correction ${decision.toLowerCase()}`, entityType: 'AuditPlan', entityId: auditId,
      summary: reason, severity: decision === 'Rejected' ? 'warning' : 'info',
    });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentUser]);

  // -- Projects (CWIP) -------------------------------------------------------------

  const createProject = useCallback(async (draft: Omit<Project, 'id' | 'projectNo' | 'status' | 'totalSpent' | 'entries' | 'createdOn'>): Promise<string> => {
    const id = uid('proj');
    const docNo = await drawDocNo('project');
    setState(prev => {
      const row: Project = { ...draft, id, projectNo: docNo, status: ProjectStatus.Draft, totalSpent: 0, entries: [], createdOn: today() };
      return { ...prev, projects: [row, ...prev.projects] };
    });
    log({ actor: actorName, actorRole, action: 'Project created', entityType: 'Project', entityId: id, summary: `Project ${draft.title} initiated.`, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole, drawDocNo]);

  const updateProject = useCallback((id: string, patch: Partial<Omit<Project, 'id' | 'projectNo' | 'totalSpent' | 'entries' | 'createdOn'>>) => {
    setState(prev => ({
      ...prev,
      projects: prev.projects.map(p => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }, [setState]);

  const addProjectEntry = useCallback((projectId: string, entry: Omit<ProjectEntry, 'id' | 'recordedBy'>, options?: { force?: boolean }): { ok: boolean; error?: string; overBudget?: boolean } => {
    let guardError: string | null = null;
    let overBudget = false;
    setState(prev => {
      const proj = prev.projects.find(p => p.id === projectId);
      if (!proj) { guardError = 'Project not found.'; return prev; }
      // AUDIT fix B8: a PO-sourced entry can only be linked once per project -- otherwise the
      // same Purchase Order's value could be added to totalSpent twice over by mistake.
      if (entry.poId && isPoAlreadyLinked(proj, entry.poId)) {
        guardError = 'This Purchase Order is already linked to an expenditure entry on this project.';
        return prev;
      }
      // AUDIT fix B8 ("addProjectEntry has no budget overspend check"): a hard stop by default,
      // with an explicit override (`options.force`) for when going over is the right call --
      // this is a budget the project owner set, not a DOA-approved spending limit, so there's no
      // separate approval chain to route an override through.
      if (!options?.force && wouldExceedBudget(proj, entry.amount)) {
        overBudget = true;
        guardError = `Recording this would take the project's spend to ${formatCurrency(proj.totalSpent + entry.amount)}, over its ${formatCurrency(proj.budget)} budget.`;
        return prev;
      }
      const newEntry: ProjectEntry = { ...entry, id: uid('entry'), recordedBy: actorName };
      return {
        ...prev,
        projects: prev.projects.map(p => (p.id === projectId ? { ...p, entries: [...p.entries, newEntry], totalSpent: p.totalSpent + entry.amount } : p)),
      };
    });
    if (guardError) return { ok: false, error: guardError, overBudget };
    log({ actor: actorName, actorRole, action: 'Project expense added', entityType: 'Project', entityId: projectId, summary: `${formatCurrency(entry.amount)} spent on ${entry.description}`, severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole]);

  const moveAssetsToInventory = useCallback((): { ok: boolean; moved: number; error?: string } => {
    const already = new Set(state.inventoryItems.map(i => i.legacyAssetId).filter(Boolean) as string[]);
    const eligible = state.assets.filter(a => canMoveToInventory(a, already));
    if (eligible.length === 0) return { ok: true, moved: 0 };
    const items = eligible.map(a => inventoryItemFromAsset(a, uid('inv')));
    const movedIds = new Set(eligible.map(a => a.id));
    setState(prev => ({
      ...prev,
      inventoryItems: [...items, ...prev.inventoryItems],
      assets: prev.assets.map(a => (movedIds.has(a.id)
        ? pushHistory(
          { ...a, archivedOn: today(), archivedBy: actorName, archivedReason: 'Moved to Inventory (unassigned stock)' },
          { date: today(), type: AssetEventType.Updated, title: 'Moved to Inventory', detail: 'Unassigned stock moved out of the asset register. Restored automatically when assigned.', actor: actorName },
        )
        : a)),
    }));
    log({ actor: actorName, actorRole, action: 'Assets moved to Inventory', entityType: 'Asset', entityId: 'bulk', summary: `${items.length} unassigned In-Store asset(s) moved from the register to Inventory.`, severity: 'info' });
    return { ok: true, moved: items.length };
  }, [setState, log, actorName, actorRole, state.assets, state.inventoryItems]);

  /** Assigning an inventory unit to an employee or department is what makes it an asset: the Asset row
   *  (same tag the GRN issued) is saved to the database first, like Add Asset, and only then is it shown
   *  in the register and the inventory record marked Assigned. Depreciation starts on the assignment date. */
  // -- Custody acknowledgements (lib/custody.ts) -------------------------------------------------

  /** Writes new pending acknowledgements, drawing each number from the CA series. Returns how many were made. */
  const createAcks = useCallback(async (specs: { asset: Asset; employee: Employee; reason: string; refNo?: string }[]): Promise<CustodyAck[]> => {
    const made: CustodyAck[] = [];
    for (const s of specs) {
      const ackNo = await drawDocNo('custodyAck');
      made.push(buildAck({ id: uid('ack'), ackNo, asset: s.asset, employee: s.employee, reason: s.reason, refNo: s.refNo, requestedBy: actorName }));
    }
    if (made.length) {
      setState(prev => ({ ...prev, custodyAcks: [...made, ...(prev.custodyAcks || [])] }));
      log({ actor: actorName, actorRole, action: 'Custody acknowledgement requested', entityType: 'CustodyAck', entityId: made[0].id, summary: `${made.length} acknowledgement${made.length === 1 ? '' : 's'} requested (${made.map(m => m.assetTag).slice(0, 5).join(', ')}${made.length > 5 ? '…' : ''}).`, severity: 'info' });
    }
    return made;
  }, [setState, log, actorName, actorRole, drawDocNo]);

  const requestCustodyAcks = useCallback(async (requests: { assetId: string; reason?: string; refNo?: string }[]): Promise<{ ok: boolean; created: number; skipped: number; error?: string }> => {
    if (![UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(actorRole)) return { ok: false, created: 0, skipped: 0, error: 'Only Admin, Management or Superadmin may request acknowledgements.' };
    const specs: { asset: Asset; employee: Employee; reason: string; refNo?: string }[] = [];
    let skipped = 0;
    for (const r of requests) {
      const asset = state.assets.find(a => a.id === r.assetId);
      const employee = asset?.custodianId ? state.employees.find(e => e.id === asset.custodianId) : undefined;
      const existing = asset ? ackFor(state.custodyAcks || [], asset.id, asset.custodianId) : undefined;
      const duplicate = specs.some(s => s.asset.id === asset?.id);
      if (!asset || !employee || asset.archivedOn || duplicate || existing?.status === 'Pending' || (existing?.status === 'Signed' && r.reason !== 'Periodic check')) { skipped += 1; continue; }
      specs.push({ asset, employee, reason: r.reason || 'Requested', refNo: r.refNo });
    }
    try {
      const made = await createAcks(specs);
      return { ok: true, created: made.length, skipped };
    } catch (e) {
      return { ok: false, created: 0, skipped, error: e instanceof Error ? e.message : 'Could not request acknowledgements.' };
    }
  }, [actorRole, state.assets, state.employees, state.custodyAcks, createAcks]);

  const signCustodyAck = useCallback(async (ackId: string, input: SignInput, remarks?: string): Promise<{ ok: boolean; error?: string }> => {
    const ack = (state.custodyAcks || []).find(a => a.id === ackId);
    if (!ack) return { ok: false, error: 'Acknowledgement not found.' };
    const signer = state.employees.find(e => e.id === currentUser.employeeId);
    const invalid = validateSigning(ack, input, signer);
    if (invalid) return { ok: false, error: invalid };
    const signed = await signAck(ack, input, today(), remarks);
    setState(prev => ({ ...prev, custodyAcks: (prev.custodyAcks || []).map(a => (a.id === ackId && a.status === 'Pending' ? signed : a)) }));
    log({ actor: actorName, actorRole, action: 'Custody acknowledged', entityType: 'CustodyAck', entityId: ackId, summary: `${ack.employeeName} signed for ${ack.assetTag} (${ack.assetName}).`, severity: 'info' });
    return { ok: true };
  }, [state.custodyAcks, state.employees, currentUser.employeeId, setState, log, actorName, actorRole]);

  const declineCustodyAck = useCallback((ackId: string, reason: string): { ok: boolean; error?: string } => {
    const ack = (state.custodyAcks || []).find(a => a.id === ackId);
    if (!ack) return { ok: false, error: 'Acknowledgement not found.' };
    const invalid = validateDecline(ack, reason, state.employees.find(e => e.id === currentUser.employeeId));
    if (invalid) return { ok: false, error: invalid };
    setState(prev => ({ ...prev, custodyAcks: (prev.custodyAcks || []).map(a => (a.id === ackId && a.status === 'Pending' ? { ...a, status: 'Declined' as const, declinedReason: reason.trim(), signedOn: today() } : a)) }));
    log({ actor: actorName, actorRole, action: 'Custody declined', entityType: 'CustodyAck', entityId: ackId, summary: `${ack.employeeName} declined custody of ${ack.assetTag}: ${reason.trim()}`, severity: 'warning' });
    return { ok: true };
  }, [state.custodyAcks, state.employees, currentUser.employeeId, setState, log, actorName, actorRole]);

  const withdrawCustodyAck = useCallback((ackId: string, reason: string): { ok: boolean; error?: string } => {
    if (![UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(actorRole)) return { ok: false, error: 'Only Admin, Management or Superadmin may withdraw a request.' };
    const ack = (state.custodyAcks || []).find(a => a.id === ackId);
    if (!ack) return { ok: false, error: 'Acknowledgement not found.' };
    if (ack.status !== 'Pending') return { ok: false, error: `Only a pending request can be withdrawn; this one is ${ack.status.toLowerCase()}.` };
    if (!reason.trim()) return { ok: false, error: 'Say why you are withdrawing it.' };
    setState(prev => ({ ...prev, custodyAcks: (prev.custodyAcks || []).map(a => (a.id === ackId && a.status === 'Pending' ? { ...a, status: 'Withdrawn' as const, withdrawnReason: reason.trim() } : a)) }));
    log({ actor: actorName, actorRole, action: 'Custody request withdrawn', entityType: 'CustodyAck', entityId: ackId, summary: `Request for ${ack.assetTag} withdrawn: ${reason.trim()}`, severity: 'info' });
    return { ok: true };
  }, [state.custodyAcks, actorRole, setState, log, actorName]);

  /** Assigning to a person asks them to acknowledge it. Never blocks or fails the assignment itself. */
  const askCustodyAckOnAssign = useCallback(async (asset: Asset, refNo?: string): Promise<void> => {
    const employee = asset.custodianId ? state.employees.find(e => e.id === asset.custodianId) : undefined;
    if (!employee) return;
    try { await createAcks([{ asset, employee, reason: 'Assigned', refNo }]); } catch (e) { console.warn('Could not create custody acknowledgement:', e); }
  }, [state.employees, createAcks]);

  const assignInventoryItem = useCallback(async (itemId: string, input: AssignmentInput): Promise<{ ok: boolean; assetId?: string; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const item = state.inventoryItems.find(i => i.id === itemId);
    if (!item) return { ok: false, error: 'Inventory item not found.' };
    if (!isInInventory(item, state.assets)) return { ok: false, error: 'This item has already been assigned.' };
    const invalid = validateAssignment(item, input, state.employees, today());
    if (invalid) return { ok: false, error: invalid };
    const cleanInput: AssignmentInput = { ...input, assignedOn: parseFlexibleDate(input.assignedOn)! };

    const category = state.categories.find(c => c.id === item.categoryId);
    const departmentId = resolveAssignmentDepartment(item, cleanInput, state.employees);

    // A unit that was moved in from the register: bring the ORIGINAL asset back (same id, history and
    // tag) rather than creating a second one. The normal sync engine saves the change.
    const legacy = item.legacyAssetId ? state.assets.find(a => a.id === item.legacyAssetId) : undefined;
    if (legacy) {
      const restored: Asset = pushHistory({
        ...legacy,
        status: AssetStatus.InUse,
        custodianId: cleanInput.employeeId || undefined,
        departmentId,
        locationId: cleanInput.locationId,
        capitalizedOn: cleanInput.assignedOn,
        archivedOn: undefined, archivedBy: undefined, archivedReason: undefined,
      }, { date: cleanInput.assignedOn, type: AssetEventType.Assigned, title: 'Assigned and capitalised', detail: 'Moved from inventory back to the asset register; depreciation starts from this date.', actor: actorName, refNo: item.grnNo });
      setState(prev => ({
        ...prev,
        assets: prev.assets.map(a => (a.id === legacy.id ? restored : a)),
        inventoryItems: prev.inventoryItems.map(i => (i.id === itemId ? markAssigned(i, legacy.id, cleanInput) : i)),
      }));
      log({ actor: actorName, actorRole, action: 'Inventory assigned', entityType: 'Asset', entityId: legacy.id, summary: `${item.itemTag} (${item.name}) assigned and capitalised from ${cleanInput.assignedOn}.`, severity: 'info' });
      await askCustodyAckOnAssign(restored, item.grnNo);
      return { ok: true, assetId: legacy.id };
    }

    const asset = assetFromInventory(item, cleanInput, { assetId: uid('asset'), departmentId, actor: actorName, trackComponents: category?.trackComponents, uid });

    const { data, error } = await supabase.from('assets').insert(assetToRow(asset, currentCompany.id)).select('id,version').single();
    if (error || !data) {
      console.error('Failed to create asset from inventory:', error);
      recordError('inventory-assign', error?.message || 'insert returned no row');
      return { ok: false, error: friendlyDbMessage(error?.message || 'Could not save the asset to the database.', error) };
    }
    syncEngine?.registerAssetRow(asset, data.version);
    setState(prev => ({
      ...prev,
      assets: [asset, ...prev.assets],
      inventoryItems: prev.inventoryItems.map(i => (i.id === itemId ? markAssigned(i, asset.id, cleanInput) : i)),
    }));
    // The cost-events trigger records the Capitalisation event from the asset row itself.
    log({ actor: actorName, actorRole, action: 'Inventory assigned', entityType: 'Asset', entityId: asset.id, summary: `${item.itemTag} (${item.name}) assigned and capitalised from ${cleanInput.assignedOn}.`, severity: 'info' });
    await askCustodyAckOnAssign(asset, item.grnNo);
    return { ok: true, assetId: asset.id };
  }, [setState, log, actorName, actorRole, currentCompany, syncEngine, state.inventoryItems, state.assets, state.employees, state.categories, askCustodyAckOnAssign]);

  const completeProject = useCallback(async (projectId: string, allocations: AssetAllocation[], capitalizationDate: string): Promise<{ ok: boolean; ids?: string[]; error?: string }> => {
    // The capitalised assets are now written to the database FIRST (one atomic insert), exactly like
    // the manual "Add Asset" path, and only then shown in the register and the project marked
    // Completed. Previously they were only added in memory and left to the background sync: if the
    // database refused them (any constraint or permission), the next reload silently dropped them,
    // the project showed as Completed, and nobody saw an error.
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const proj = state.projects.find(p => p.id === projectId);
    if (!proj) return { ok: false, error: 'Project not found.' };
    if (proj.status === ProjectStatus.Completed) return { ok: false, error: 'This project is already capitalised.' };

    // AUDIT fix B8: validate the user-entered date and the allocation list before creating anything.
    const guardError = validateCapitalizationDate(capitalizationDate, proj) || validateAssetAllocations(allocations, proj.totalSpent);
    if (guardError) return { ok: false, error: guardError };
    // AUDIT fix B3: threshold checked per allocation (a split can put a small amount in a low-threshold category).
    for (let i = 0; i < allocations.length; i++) {
      const thresholdError = belowCapitalizationThreshold(allocations[i].amount, state.categories.find(c => c.id === allocations[i].categoryId));
      if (thresholdError) return { ok: false, error: allocations.length > 1 ? `Asset ${i + 1}: ${thresholdError}` : thresholdError };
    }

    const buildAssets = (seqs: number[]): Asset[] => allocations.map((alloc, i) => {
      const category = state.categories.find(cat => cat.id === alloc.categoryId);
      const dep = resolveDepreciation(alloc.depreciation, category, state.depreciationRateRules);
      return {
        id: uid('asset'),
        assetTag: applyNumberingRule(state.numberingRules.assetTag, String(seqs[i])),
        name: allocations.length > 1 ? `${proj.title} (${i + 1}/${allocations.length})` : proj.title,
        categoryId: alloc.categoryId,
        variantId: alloc.variantId,
        serialNumber: allocations.length > 1 ? `PRJ-${proj.projectNo}-${i + 1}` : `PRJ-${proj.projectNo}`,
        status: AssetStatus.InStore,
        condition: AssetCondition.New,
        criticality: category?.trackComponents ? Criticality.Medium : Criticality.Low,
        departmentId: alloc.departmentId,
        locationId: alloc.locationId,
        purchaseDate: capitalizationDate,
        capitalizedOn: capitalizationDate,
        purchaseCost: alloc.amount,
        usefulLifeYears: dep.usefulLifeYears,
        salvageValuePct: dep.salvageValuePct,
        depreciationMethod: dep.method,
        history: [{
          id: uid('evt'), date: capitalizationDate, type: AssetEventType.Created, title: 'Project capitalised',
          detail: `Capitalised from CWIP project ${proj.projectNo}${allocations.length > 1 ? ` (split ${i + 1} of ${allocations.length})` : ''}`,
          actor: actorName, refNo: proj.projectNo,
        }],
      } as Asset;
    });

    // Up to 3 attempts, each drawing FRESH numbers (same scheme as the manual path), in case a
    // drawn tag collides with a hand-typed or legacy one (23505).
    let newAssets: Asset[] = [];
    let inserted: any[] | null = null;
    let error: { code?: string; message?: string } | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const seqs: number[] = [];
      for (let i = 0; i < allocations.length; i += 1) seqs.push(await drawCounter(ASSET_TAG_SEQUENCE_KEY)); // sequential, not Promise.all
      newAssets = buildAssets(seqs);
      const res = await supabase.from('assets').insert(newAssets.map(a => assetToRow(a, currentCompany.id))).select('id,version');
      inserted = res.data as any[] | null;
      error = res.error;
      if (!error) break;
      if (error.code !== '23505') break;
    }
    if (error || !inserted) {
      console.error('Failed to capitalise CWIP project in Supabase:', error);
      recordError('cwip-capitalise', error?.message || 'insert returned no rows');
      return { ok: false, error: friendlyDbMessage(error?.message || 'Could not save the capitalised asset to the database.') };
    }

    const versionById = new Map<string, number>(inserted.map(r => [r.id, r.version]));
    newAssets.forEach(a => syncEngine?.registerAssetRow(a, versionById.get(a.id)));
    const newAssetIds = newAssets.map(a => a.id);
    setState(prev => ({
      ...prev,
      assets: [...newAssets, ...prev.assets],
      projects: prev.projects.map(p => (p.id === projectId
        ? { ...p, status: ProjectStatus.Completed, completedOn: capitalizationDate, resultAssetId: newAssetIds[0], resultAssetIds: newAssetIds }
        : p)),
    }));
    log({
      actor: actorName, actorRole, action: 'Project capitalised', entityType: 'Project', entityId: projectId,
      summary: newAssetIds.length > 1 ? `Project capitalised to ${newAssetIds.length} assets.` : 'Project capitalised to asset register.',
      severity: 'info',
    });
    return { ok: true, ids: newAssetIds };
  }, [setState, log, actorName, actorRole, drawCounter, currentCompany, syncEngine, state.projects, state.categories, state.numberingRules, state.depreciationRateRules]);

  // -- Budgets (roadmap item 7) -------------------------------------------------
  // Persisted through the generic app_records sync engine (see DOC_COLLECTIONS in dbSync.ts) like
  // Projects/AMC/etc. above -- no dedicated table needed for a handful of allocation rows. Spend
  // against a budget is never written here: lib/budgets.ts recomputes it live from Purchase Order
  // lines whenever it's displayed, so it can never drift out of sync with the POs it's measuring.

  const saveBudget = useCallback((draft: Omit<Budget, 'id' | 'createdOn'> & { id?: string }) => {
    const id = draft.id || uid('budget');
    setState(prev => {
      const existing = prev.budgets.find(b => b.id === id);
      const row: Budget = { ...draft, id, createdOn: existing?.createdOn || today() };
      return { ...prev, budgets: existing ? prev.budgets.map(b => (b.id === id ? row : b)) : [row, ...prev.budgets] };
    });
    log({ actor: actorName, actorRole, action: 'Budget saved', entityType: 'Budget', entityId: id, summary: `Budget of ${formatCurrency(draft.amount)} set for FY ${draft.fiscalYear}.`, severity: 'info' });
    return id;
  }, [setState, log, actorName, actorRole]);

  const deleteBudget = useCallback((id: string) => {
    setState(prev => ({ ...prev, budgets: prev.budgets.filter(b => b.id !== id) }));
    log({ actor: actorName, actorRole, action: 'Budget deleted', entityType: 'Budget', entityId: id, summary: 'Budget allocation removed.', severity: 'warning' });
  }, [setState, log, actorName, actorRole]);

  // -- Custom Roles -----------------------------------------------------------
  // Written straight to the dedicated `public.custom_roles` table (like locations/departments/
  // vendors above), NOT through the generic app_records sync engine a custom role used to live
  // in only as an in-memory/JSON-blob document. That mismatch meant a role never actually existed
  // as a row `user_companies.custom_role_id` or `create_app_user`'s p_custom_role_id could point
  // at (both have an FK to custom_roles.id), so assigning a custom role to a user would either
  // silently not persist or fail outright on reload. See supabase/custom_roles.sql for the table
  // + RLS (any signed-in user with company access can read it; only Superadmin/Admin can write).

  const saveCustomRole = useCallback(async (role: CustomRole): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const isNew = !isUuid(role.id);
    const payload: any = {
      company_id: currentCompany.id,
      name: role.name,
      description: role.description || null,
      permissions: role.permissions,
    };
    if (!isNew) payload.id = role.id;

    const { data, error } = await supabase.from('custom_roles').upsert(payload).select().single();
    if (error || !data) {
      console.error('Failed to save custom role', error);
      return { ok: false, error: error?.message || 'Could not save the role.' };
    }

    const saved: CustomRole = { id: data.id, name: data.name, description: data.description || '', permissions: normalizePermissions(data.permissions) };
    setState(prev => ({ ...prev, customRoles: upsertById(prev.customRoles || [], saved) }));
    log({ actor: actorName, actorRole, action: 'Save custom role', entityType: 'Security', entityId: saved.id, summary: `Custom role ${saved.name} saved.`, severity: 'info' });
    return { ok: true };
  }, [setState, log, actorName, actorRole, currentCompany]);

  const deleteCustomRole = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
    if (isUuid(id)) {
      // user_companies.custom_role_id references this row with ON DELETE SET NULL, so any user
      // currently holding this role simply falls back to their base UserRole once it's gone.
      const { data: del, error } = await supabase.from('custom_roles').delete().eq('id', id).select('id');
      if (error) { console.error('Failed to delete custom role', error); return { ok: false, error: error.message }; }
      if (!del || del.length === 0) return { ok: false, error: 'Delete was blocked by database permissions (only Superadmin/Admin can delete roles).' };
    }
    setState(prev => ({ ...prev, customRoles: (prev.customRoles || []).filter(r => r.id !== id) }));
    log({ actor: actorName, actorRole, action: 'Delete custom role', entityType: 'Security', entityId: id, summary: `Custom role deleted.`, severity: 'warning' });
    return { ok: true };
  }, [setState, log, actorName, actorRole]);

  // -- Settings: numbering rules + Depreciation Rate Master -----------------------

  /** Replaces the whole numbering-rules object and writes it straight to `app_records` (rather
   *  than leaving it to the generic SyncEngine's debounced scan, like `counters`), so the
   *  Settings page can actually confirm the prefix/suffix reached the database before telling
   *  the admin it saved -- a save that only landed in memory would otherwise look identical to
   *  one that's durably persisted, until the next full page load quietly reverted it. */
  const saveNumberingRules = useCallback(async (rules: NumberingRules): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    // AUDIT fix A7: this write bypasses the SyncEngine (it needs to save immediately rather than
    // wait for the next debounced scan), but it writes the same app_records row the versioned
    // save_app_records() RPC does, so it must stay on the same version ledger -- a plain
    // `.upsert()` leaves the `version` column untouched on an existing row, so read it back
    // here rather than letting registerDoc default to 1 (which would under-state the real
    // version and make the next ordinary edit to this row report a false conflict).
    const { data, error } = await supabase.from('app_records').upsert(
      { company_id: currentCompany.id, collection: NUMBERING_RULES_COLLECTION, id: 'main', data: rules },
      { onConflict: 'company_id,collection,id' },
    ).select('version,data').single();
    if (error) {
      console.error('Failed to save numbering rules', error);
      return { ok: false, error: error.message };
    }
    // Read-back check: confirm the database now really holds what was typed. Compared key by key
    // (jsonb does not preserve key order, so comparing serialised strings would always differ).
    const saved: any = (data as any)?.data || {};
    const kept = (Object.keys(rules) as (keyof NumberingRules)[]).every(kind => {
      const want: any = rules[kind]; const got: any = saved[kind];
      return !!got && (got.prefix || '') === (want.prefix || '') && (got.suffix || '') === (want.suffix || '') && Number(got.padDigits || 0) === Number(want.padDigits || 0);
    });
    if (!kept) {
      return { ok: false, error: 'The database did not keep the new prefix/suffix (the saved copy differs). Check that your role may edit Settings, then try again.' };
    }
    // Tell the generic sync engine this is now what the database holds, so its own debounced
    // scan of this same state change doesn't turn around and send an identical, redundant write.
    syncEngine?.registerDoc(NUMBERING_RULES_COLLECTION, 'main', rules, data?.version);
    // State is updated only AFTER the database has confirmed, so the background sync never races
    // this write (it used to see the change ~350 ms before the upsert returned).
    setState(prev => ({ ...prev, numberingRules: rules }));
    return { ok: true };
  }, [setState, currentCompany, syncEngine]);

  /** Depreciation Rate Master is naturally relational (keyed by category_id, unique per
   *  company), so it's a dedicated table (`depreciation_rate_rules`) with its own RLS rather
   *  than a JSON blob in app_records.
   *
   *  AUDIT fix B5: a category + basis can now hold MORE THAN ONE row over time, each with its
   *  own `effectiveFrom` -- that's what stops "editing the master re-prices closed years"
   *  (lib/depreciation.ts's findDepreciationOverride picks whichever row was effective as of the
   *  date being computed, not whatever the master currently says). So this no longer upserts "the"
   *  row for a category+basis in place: it upserts on (company, category, basis, effective date),
   *  which means editing the SAME DAY's entry again still updates in place (e.g. fixing a typo
   *  right after saving), but saving on a later date creates a new, additional row and leaves
   *  every earlier one untouched. */
  const saveDepreciationRateRule = useCallback(async (
    rule: Omit<DepreciationRateRule, 'id' | 'updatedAt'> & { id?: string },
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const isNew = !isUuid(rule.id);
    const rateType = rule.rateType || DepreciationRateType.CompaniesAct;
    const effectiveFrom = rule.effectiveFrom || today();
    const payload: any = {
      company_id: currentCompany.id,
      category_id: rule.categoryId,
      rate_type: rateType,
      effective_from: effectiveFrom,
      method: rule.method,
      useful_life_years: rule.usefulLifeYears,
      salvage_value_pct: rule.salvageValuePct,
      wdv_rate_percent: rule.wdvRatePercent ?? null,
    };
    if (!isNew) payload.id = rule.id;

    // AUDIT fix B5: the conflict key now includes effective_from, so this only overwrites in
    // place when re-saving the *same* effective date -- any other date inserts a new, additional
    // row instead of overwriting the category's one-and-only row as it used to.
    const { data, error } = await supabase
      .from('depreciation_rate_rules')
      .upsert(payload, { onConflict: 'company_id,category_id,rate_type,effective_from' })
      .select()
      .single();
    if (error || !data) {
      console.error('Failed to save depreciation rate rule', error);
      return { ok: false, error: error?.message || 'Could not save the depreciation rate.' };
    }
    const saved: DepreciationRateRule = {
      id: data.id,
      categoryId: data.category_id,
      rateType: data.rate_type || DepreciationRateType.CompaniesAct,
      method: data.method,
      usefulLifeYears: Number(data.useful_life_years),
      salvageValuePct: Number(data.salvage_value_pct),
      effectiveFrom: data.effective_from || undefined,
      wdvRatePercent: data.wdv_rate_percent != null ? Number(data.wdv_rate_percent) : undefined,
      updatedAt: data.updated_at,
    };
    setState(prev => ({
      ...prev,
      // AUDIT fix B5: only replace the row for this exact category+basis+effective date -- a
      // category can now have several historical rows at once, and a new dated save must add to
      // that history, not wipe it. (The old filter matched on categoryId+rateType alone, which
      // would have deleted every earlier dated row the moment one more was saved.)
      depreciationRateRules: [
        ...prev.depreciationRateRules.filter(r => r.id !== saved.id
          && !(r.categoryId === saved.categoryId && r.rateType === saved.rateType && (r.effectiveFrom || '') === (saved.effectiveFrom || ''))),
        saved,
      ],
    }));
    return { ok: true };
  }, [setState, currentCompany]);

  const deleteDepreciationRateRule = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const { error } = await supabase.from('depreciation_rate_rules').delete().eq('id', id).eq('company_id', currentCompany.id);
    if (error) {
      console.error('Failed to delete depreciation rate rule', error);
      return { ok: false, error: error.message };
    }
    setState(prev => ({ ...prev, depreciationRateRules: prev.depreciationRateRules.filter(r => r.id !== id) }));
    return { ok: true };
  }, [setState, currentCompany]);

  /** AUDIT fix B5: the other half of "no period run, no period lock" -- this is what actually
   *  POSTS a period. Computes every asset's opening/charge/closing for the requested period with
   *  the pure lib/depreciationRun.ts helpers (so the math stays identical to, and tested the same
   *  way as, the live estimates shown elsewhere), then hands the rows to the
   *  run_depreciation_period RPC (supabase/23_depreciation_run.sql), which inserts the period +
   *  ledger rows and locks them atomically and irreversibly -- this function has no update/unlock
   *  counterpart by design. Restricted server-side (inside the RPC) to Admin/Management/
   *  Superadmin; this function doesn't duplicate that check, it just surfaces whatever the RPC
   *  decides. */
  const runDepreciationPeriod = useCallback(async (
    period: { type: DepreciationPeriodType; financialYear?: string; year?: number; month?: number },
    rateType: DepreciationRateType = DepreciationRateType.CompaniesAct,
  ): Promise<{ ok: boolean; error?: string; periodId?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const range = period.type === 'Yearly'
      // AUDIT fix D8: lock the period against the COMPANY's configured fiscal calendar, not a
      // hardcoded April start -- see lib/depreciationRun.ts's own AUDIT fix D8 comment.
      ? yearlyPeriod(period.financialYear || '', currentCompany.fiscalYearStartMonth)
      : monthlyPeriod(period.year || new Date().getFullYear(), period.month || (new Date().getMonth() + 1));

    // Bug fix (audit finding #5): periods must be posted in order with no gap and no overlap,
    // otherwise each locked period is computed from live state in the wrong sequence.
    const contiguityError = validatePeriodContiguity(state.depreciationPeriods, range, rateType);
    if (contiguityError) return { ok: false, error: contiguityError };

    // Phase 3.4: start each asset from what was last posted for it, not from a fresh recomputation.
    const rows = buildDepreciationRun(state.assets, range, state.depreciationRateRules, rateType, {
      periods: state.depreciationPeriods,
      ledger: state.depreciationLedger,
    });
    const { data, error } = await supabase.rpc('run_depreciation_period', {
      p_company_id: currentCompany.id,
      p_rate_type: rateType,
      p_period_type: range.periodType,
      p_period_key: range.periodKey,
      p_period_start: range.periodStart,
      p_period_end: range.periodEnd,
      p_rows: rows.map(r => ({
        asset_id: r.assetId,
        method: r.method,
        opening_value: r.openingValue,
        charge: r.charge,
        closing_value: r.closingValue,
      })),
    });
    if (error) {
      console.error('Failed to run depreciation period', error);
      return { ok: false, error: error.message };
    }
    const periodId: string | undefined = typeof data === 'string' ? data : data?.id;
    setState(prev => ({
      ...prev,
      depreciationPeriods: [
        ...prev.depreciationPeriods,
        {
          id: periodId || uid(),
          rateType,
          periodType: range.periodType,
          periodKey: range.periodKey,
          periodStart: range.periodStart,
          periodEnd: range.periodEnd,
          lockedAt: nowStamp(),
          lockedBy: currentUser?.id || '',
        },
      ],
      depreciationLedger: [
        ...prev.depreciationLedger,
        ...rows.map(r => ({
          id: uid(),
          periodId: periodId || '',
          assetId: r.assetId,
          method: r.method as DepreciationMethod,
          openingValue: r.openingValue,
          charge: r.charge,
          closingValue: r.closingValue,
        })),
      ],
    }));
    return { ok: true, periodId };
  }, [setState, currentCompany, currentUser, state.assets, state.depreciationRateRules, state.depreciationPeriods, state.depreciationLedger]);

  // -- Company settings -----------------------------------------------------------

  const saveCompanySettings = useCallback(async (settings: { companyName: string; companyLogoUrl: string }) => {
    if (currentCompany) {
      const { error } = await supabase
        .from('companies')
        .update({ name: settings.companyName, logo_url: settings.companyLogoUrl })
        .eq('id', currentCompany.id);
      if (error) { console.error('Failed to save company settings', error); setSyncError(`Could not save company settings: ${error.message}`); return; }
    }
    setCompanySettings(settings);
  }, [setCompanySettings, currentCompany]);

  // AUDIT fix C8 ("Notifications are in-app only"): lets Admin/Management/Superadmin turn on the
  // email/WhatsApp expiry-alert digest and set the WhatsApp numbers to send it to, via the
  // save_notification_settings RPC (Superadmin/Admin/Management of the company -- the "companies"
  // table's own RLS only lets Superadmin write it directly, same reasoning as every other
  // admin-configured setting in this app). See supabase/31_notification_alerts.sql.
  const saveNotificationSettings = useCallback(async (settings: { emailEnabled: boolean; whatsappEnabled: boolean; whatsappNumbers: string[] }): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const { error } = await supabase.rpc('save_notification_settings', {
      p_company_id: currentCompany.id,
      p_email_enabled: settings.emailEnabled,
      p_whatsapp_enabled: settings.whatsappEnabled,
      p_whatsapp_numbers: settings.whatsappNumbers,
    });
    if (error) { console.error('Failed to save notification settings', error); return { ok: false, error: error.message }; }
    setCurrentCompany(prev => prev ? {
      ...prev, alertEmailEnabled: settings.emailEnabled, alertWhatsappEnabled: settings.whatsappEnabled, alertWhatsappNumbers: settings.whatsappNumbers,
    } : prev);
    return { ok: true };
  }, [currentCompany, setCurrentCompany]);

  // AUDIT fix D8 (Code Review and Change Report, Phase 3): "Fixed financial-year rule (Low).
  // fiscalYear assumes an April start. Fix: company-level fiscal calendar setting." Same
  // RPC-based pattern as saveNotificationSettings just above (Admin/Management/Superadmin of
  // the company, not just Superadmin -- see supabase/34_company_fiscal_calendar.sql's
  // save_fiscal_year_start_month for the server-side role check).
  const saveFiscalYearSettings = useCallback(async (startMonth: number): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCompany) return { ok: false, error: 'No company selected.' };
    const { error } = await supabase.rpc('save_fiscal_year_start_month', {
      p_company_id: currentCompany.id,
      p_start_month: startMonth,
    });
    if (error) { console.error('Failed to save fiscal year settings', error); return { ok: false, error: error.message }; }
    setCurrentCompany(prev => (prev ? { ...prev, fiscalYearStartMonth: startMonth } : prev));
    return { ok: true };
  }, [currentCompany, setCurrentCompany]);

  const value: AssetContextValue = {
    state, currentUser, profileLoading, profileError, retryProfileLoad, completePasswordReset, mfaStatusLoading, refreshMfaStatus, currentCompany, users, setCurrentUser, setCurrentCompany, me,
    saveCategory, saveVariant, saveLocation, saveDepartment, saveVendor, saveEmployee, deleteEmployee, deleteCategory, deleteLocation, deleteVendor, deleteDepartment,
    createAssetManually, bulkUploadAssets, splitAsset, mergeAssets, reserveAsset, checkOutReservation, checkInReservation, cancelReservation, deleteAsset, restoreAsset, deleteAssetUploadBatch, addComponent, retireComponent, updateAssetFields,
    submitRequisition, saveRequisitionDraft, actOnRequisition, convertRequisitionToPo, recordVendorQuotation,
    createPurchaseOrder, actOnPurchaseOrder, postGrn, updateGrnLineRejection,
    createTransfer, actOnTransfer, dispatchTransfer, receiveTransfer,
    createGatePass, actOnGatePass, issueGatePass, returnGatePass,
    createAmcContract, actOnAmc, logAmcVisit, renewAmcContract, setAmcAutoRenew,
    createServiceTicket, actOnServiceTicket, startServiceTicket, closeServiceTicket, decideCapitalUpgrade,
    fileInsuranceClaim, updateInsuranceClaimStatus,
    createAssetRevaluation, actOnAssetRevaluation, applyAssetRevaluation,
    createConsumableItem, updateConsumableItem, recordConsumableTxn,
    recordMeterReading,
    schedulePmMaintenance, recordPmVisit,
    createReplacement, actOnReplacement, completeReplacement,
    createDisposal, actOnDisposal, completeDisposal,
    saveDoaRule, toggleDoaRule, saveDelegation, toggleDelegation, hasActiveDoaRules,
    saveTaxCode, toggleTaxCode,
    createAuditPlan, recordVerification, signOffAudit, decideAuditCorrection,
    createProject, updateProject, addProjectEntry, completeProject, assignInventoryItem, moveAssetsToInventory, requestCustodyAcks, signCustodyAck, declineCustodyAck, withdrawCustodyAck,
    saveCustomRole, deleteCustomRole,
    saveNumberingRules, saveDepreciationRateRule, deleteDepreciationRateRule, runDepreciationPeriod,
    saveBudget, deleteBudget,
    companyName: companySettings.companyName,
    companyLogoUrl: companySettings.companyLogoUrl,
    saveCompanySettings,
    saveNotificationSettings,
    saveFiscalYearSettings,
    syncError,
    failedWrites,
    retryFailedWrites,
  };

  return <AssetContext.Provider value={value}>{children}</AssetContext.Provider>;
};
import {
  ApprovalDocType,
  ApprovalStatus,
  ApprovalStep,
  ApproverType,
  Department,
  DoaDelegation,
  DoaRule,
  DocStatus,
  Employee,
  User,
  UserRole,
} from '../types';
import { nowStamp, today } from './format';

export interface DoaScope {
  categoryIds?: string[];
  locationIds?: string[];
  /** AUDIT fix A3: the employee who raised this document -- needed to resolve a
   *  RequesterManager rule (Employee.reportsTo). Omit when the document type has no single
   *  "requested by" person (resolveApprovalChain falls back to the rule's plain approverRole,
   *  same as a rule that isn't RequesterManager at all). */
  requesterEmployeeId?: string;
  /** AUDIT fix A3: the department this document belongs to -- needed to resolve a
   *  DepartmentHead rule (Department.headEmployeeId). Omit the same way as above when there's
   *  no single owning department (e.g. an AMC contract spanning several assets). */
  departmentId?: string;
}

/** AUDIT fix A3: employees/departments master data, needed only to resolve a NamedUser-adjacent
 *  RequesterManager or DepartmentHead rule to an actual person. Pure and tiny on purpose, same
 *  reasoning as every other context object in this file. */
export interface ApproverContext {
  employees: Employee[];
  departments: Department[];
}

/**
 * AUDIT fix A3: resolves one DoaRule to the specific person/role/custom-role a step should
 * actually be gated on. `Role` (the default/legacy value) is unchanged -- any user holding
 * approverRole. NamedUser and CustomRole resolve directly from the rule. RequesterManager and
 * DepartmentHead resolve from master data (Employee.reportsTo / Department.headEmployeeId); if
 * either can't be resolved (no requester on record, no manager/head configured), this falls
 * back to the rule's own approverRole rather than leaving the step with no real gate at all --
 * a known, intentional simplification for a misconfigured or incomplete record, not a silent
 * bypass (the step still has SOME approver, it's just back to the coarser role check).
 */
const resolveApprover = (
  rule: DoaRule,
  context: ApproverContext,
  requesterEmployeeId?: string,
  departmentId?: string,
): { approverRole: UserRole; approverEmployeeId?: string; approverCustomRoleId?: string } => {
  switch (rule.approverType) {
    case ApproverType.NamedUser:
      if (rule.approverUserId) return { approverRole: rule.approverRole, approverEmployeeId: rule.approverUserId };
      return { approverRole: rule.approverRole };
    case ApproverType.CustomRole:
      if (rule.approverCustomRoleId) return { approverRole: rule.approverRole, approverCustomRoleId: rule.approverCustomRoleId };
      return { approverRole: rule.approverRole };
    case ApproverType.RequesterManager: {
      const requester = requesterEmployeeId ? context.employees.find(e => e.id === requesterEmployeeId) : undefined;
      if (requester?.reportsTo) return { approverRole: rule.approverRole, approverEmployeeId: requester.reportsTo };
      return { approverRole: rule.approverRole };
    }
    case ApproverType.DepartmentHead: {
      const dept = departmentId ? context.departments.find(d => d.id === departmentId) : undefined;
      if (dept?.headEmployeeId) return { approverRole: rule.approverRole, approverEmployeeId: dept.headEmployeeId };
      return { approverRole: rule.approverRole };
    }
    case ApproverType.Role:
    default:
      return { approverRole: rule.approverRole };
  }
};

/**
 * A rule with no category/location list applies to every document. A scoped
 * rule only applies when the document touches one of the listed masters.
 */
const scopeMatches = (rule: DoaRule, scope: DoaScope): boolean => {
  const categoryOk =
    rule.categoryIds.length === 0 || (scope.categoryIds || []).some(id => rule.categoryIds.includes(id));
  const locationOk =
    rule.locationIds.length === 0 || (scope.locationIds || []).some(id => rule.locationIds.includes(id));
  return categoryOk && locationOk;
};

/**
 * True when at least one active DOA rule exists for this document type, at ANY amount — i.e.
 * whether the authority matrix has been configured for it at all. This is deliberately not the
 * same question `resolveApprovalChain` answers (whether a rule matches THIS document's amount):
 * a brand-new tenant, or one where the last rule for a doc type was deactivated by mistake, has
 * zero rules for every amount, and resolveApprovalChain's empty-chain result is indistinguishable
 * from "this amount is genuinely below every band" unless this check runs first. See AUDIT fix
 * GOV-01 — callers (pages/Requisitions.tsx, PurchaseOrders.tsx, Disposals.tsx, ...) must call
 * this before submitting a document and block submission if it returns false, rather than
 * letting an empty chain silently auto-approve.
 */
export const hasActiveRulesFor = (rules: DoaRule[], docType: ApprovalDocType): boolean =>
  rules.some(rule => rule.active && rule.docType === docType);

/**
 * Returns a Pending approval step for the HIGHEST configured level of this document type,
 * ignoring the document's amount entirely. Used to force an elevated sign-off onto a document
 * that bypassed the normal control it would otherwise need — specifically, a Purchase Order
 * raised under the "Emergency Purchase (no PR)" exception (see AUDIT fix PROC-01). Returns null
 * only when no active rule exists at all for this doc type; callers should already have checked
 * `hasActiveRulesFor` before reaching this point, since there is no DOA-based control to force
 * an emergency document through otherwise.
 */
export const forceTopLevelStep = (rules: DoaRule[], docType: ApprovalDocType): ApprovalStep | null => {
  const matching = rules.filter(rule => rule.active && rule.docType === docType);
  if (matching.length === 0) return null;
  const top = matching.reduce((best, rule) => (rule.level > best.level ? rule : best));
  return {
    level: top.level,
    ruleId: top.id,
    approverTitle: top.approverTitle,
    approverRole: top.approverRole,
    status: ApprovalStatus.Pending,
  };
};

/**
 * Builds the approval chain for a document from the authority matrix. Every
 * active rule whose value band contains the document amount contributes one
 * step, ordered by level. An empty chain means the document is within the
 * initiating function's own authority and needs no counter-signature.
 *
 * AUDIT fix A3: each step is now resolved to a specific approver (named user, requester's
 * manager, department head, or custom role) AT SUBMISSION -- "Resolve to named approvers at
 * submission" -- via `context` and `scope`'s requesterEmployeeId/departmentId; a plain Role
 * rule (the default) still resolves exactly as before. `context` defaults to empty so every
 * existing caller that hasn't been updated yet keeps compiling and behaving as a Role rule
 * would (NamedUser/RequesterManager/DepartmentHead rules simply fall back to approverRole until
 * their caller is updated to pass real employees/departments).
 */
export const resolveApprovalChain = (
  rules: DoaRule[],
  docType: ApprovalDocType,
  amount: number,
  scope: DoaScope = {},
  context: ApproverContext = { employees: [], departments: [] },
): ApprovalStep[] =>
  rules
    .filter(rule => rule.active && rule.docType === docType)
    .filter(rule => amount >= rule.minAmount && (rule.maxAmount === null || amount <= rule.maxAmount))
    .filter(rule => scopeMatches(rule, scope))
    .sort((a, b) => a.level - b.level)
    .map(rule => {
      const resolved = resolveApprover(rule, context, scope.requesterEmployeeId, scope.departmentId);
      return {
        level: rule.level,
        ruleId: rule.id,
        approverTitle: rule.approverTitle,
        approverRole: resolved.approverRole,
        approverEmployeeId: resolved.approverEmployeeId,
        approverCustomRoleId: resolved.approverCustomRoleId,
        status: ApprovalStatus.Pending,
      };
    });

/** The step awaiting action, i.e. the lowest level still pending. */
export const currentStep = (approvals: ApprovalStep[]): ApprovalStep | undefined =>
  approvals.filter(step => step.status === ApprovalStatus.Pending).sort((a, b) => a.level - b.level)[0];

export const chainOutcome = (approvals: ApprovalStep[]): DocStatus => {
  if (approvals.some(step => step.status === ApprovalStatus.Rejected)) return DocStatus.Rejected;
  if (approvals.some(step => step.status === ApprovalStatus.Pending)) return DocStatus.PendingApproval;
  return DocStatus.Approved;
};

/** Delegations that are live today and cover the document type. */
export const activeDelegations = (
  delegations: DoaDelegation[],
  docType: ApprovalDocType,
  asOf: string = today(),
): DoaDelegation[] =>
  delegations.filter(
    d => d.active && d.docTypes.includes(docType) && d.fromDate <= asOf && d.toDate >= asOf,
  );

export interface ActRight {
  allowed: boolean;
  /** Set when the user is acting under a delegation rather than their own authority. */
  onBehalfOf?: string;
  reason?: string;
}

/**
 * Decides whether the signed-in user may action the pending step. AUDIT fix A3: a step resolved
 * to one specific person (`approverEmployeeId`) or custom role (`approverCustomRoleId`) must be
 * actioned by exactly that person/role -- NOT "any user who happens to hold the step's legacy
 * approverRole", which was the bug (Department Manager and CFO both mapped to the single
 * Management role, so any Management user could approve any department's requisition or a
 * CFO-level step). A plain Role step (neither field set) keeps the original behaviour. Either
 * way, an approver holding the relevant authority may delegate it to someone else for a period;
 * initiators can never approve their own document.
 */
export const canAct = (
  user: User,
  step: ApprovalStep | undefined,
  options: {
    docType: ApprovalDocType;
    delegations: DoaDelegation[];
    employees: Employee[];
    initiatorId?: string;
  },
): ActRight => {
  if (!step) return { allowed: false, reason: 'No pending approval step.' };

  const me = options.employees.find(e => e.id === user.employeeId);
  if (me && options.initiatorId && me.id === options.initiatorId) {
    return { allowed: false, reason: 'Initiators cannot approve their own document (segregation of duty).' };
  }

  const holdsStepAuthority = step.approverEmployeeId
    ? me?.id === step.approverEmployeeId
    : step.approverCustomRoleId
      ? !!me && me.customRoleId === step.approverCustomRoleId
      : user.role === step.approverRole;
  if (holdsStepAuthority) return { allowed: true };

  if (me) {
    const delegation = activeDelegations(options.delegations, options.docType).find(d => {
      if (d.toEmployeeId !== me.id) return false;
      const from = options.employees.find(e => e.id === d.fromEmployeeId);
      if (step.approverEmployeeId) return d.fromEmployeeId === step.approverEmployeeId;
      if (step.approverCustomRoleId) return from?.customRoleId === step.approverCustomRoleId;
      return from?.role === step.approverRole;
    });
    if (delegation) {
      const from = options.employees.find(e => e.id === delegation.fromEmployeeId);
      return { allowed: true, onBehalfOf: from?.name };
    }
  }

  return {
    allowed: false,
    reason: `This step must be actioned by ${step.approverTitle} (${step.approverRole}).`,
  };
};

/** Records a decision against the current step and returns the updated chain. */
export const applyDecision = (
  approvals: ApprovalStep[],
  decision: ApprovalStatus.Approved | ApprovalStatus.Rejected,
  actor: string,
  remarks?: string,
  onBehalfOf?: string,
): ApprovalStep[] => {
  const step = currentStep(approvals);
  if (!step) return approvals;
  return approvals.map(row =>
    row.level === step.level && row.status === ApprovalStatus.Pending
      ? { ...row, status: decision, actedBy: actor, actedOn: nowStamp(), remarks, onBehalfOf }
      : decision === ApprovalStatus.Rejected && row.status === ApprovalStatus.Pending
        ? { ...row, status: ApprovalStatus.Skipped }
        : row,
  );
};

/** Highest value a role can clear for a document type — used by the DOA matrix view. */
export const authorityLimit = (
  rules: DoaRule[],
  role: UserRole,
  docType: ApprovalDocType,
): number | null => {
  const matching = rules.filter(r => r.active && r.docType === docType && r.approverRole === role);
  if (matching.length === 0) return 0;
  if (matching.some(r => r.maxAmount === null)) return null;
  return Math.max(...matching.map(r => r.maxAmount || 0));
};

export const describeChain = (approvals: ApprovalStep[]): string => {
  if (approvals.length === 0) return 'No approval required (within DOA limit)';
  return approvals.map(step => `L${step.level} ${step.approverTitle}`).join(' → ');
};
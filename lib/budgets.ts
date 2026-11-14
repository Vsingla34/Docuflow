// AUDIT fix C9 ("capex budget check at requisition", the eighth of C9's remaining capabilities).
//
// Context: `Budget` (a department/category/fiscal-year capex allocation) and its store actions
// (saveBudget/deleteBudget in store/AssetStore.tsx) have existed since "roadmap item 7", long
// before this finding -- and types.ts's own comment on Budget already promised "spend against a
// budget is ... recomputed on the fly from Purchase Order lines (see lib/budgets.ts)". None of
// that was ever true in practice: this file didn't exist, saveBudget/deleteBudget were never
// exposed on AssetContextValue (so no page could call them), the 'budgets' entry already sitting
// in PERMISSION_MODULES governed nothing, and nothing anywhere ever checked a requisition against
// an allocation. This finding is what actually finishes that half-built feature end to end: this
// file (the spend computation its own comment always promised), a new Budgets page to set
// allocations, and the requisition-time check the finding is named for.
//
// Matching: a Budget with BOTH departmentId and categoryId set governs only that combination;
// leaving either blank (per types.ts's own Budget doc) widens it to "every department" or "every
// category" on that one dimension. A requisition line can therefore fall under more than one
// matching Budget at once (e.g. a department-wide one AND a category-wide one) -- every one that
// matches is checked independently; there is no single "the" governing budget.
//
// Scope cuts (disclosed): this is advisory, never a hard block -- see checkRequisitionBudget's own
// doc and store/AssetStore.tsx's submitRequisition. A requisition that would exceed a budget still
// submits and goes through the normal DOA approval chain exactly as before; the breach is shown to
// the requester at submission time and kept as a snapshot on the record (Requisition.overBudget/
// overBudgetDetail) so an approver sees it too, in the drawer, without this app adding an entirely
// separate finance sign-off step the audit finding didn't ask for. Spend is computed pre-tax
// (quantity x unit price/cost, matching how PurchaseOrderLine/RequisitionLine themselves state a
// line amount) and, for an already-converted requisition, is counted once -- via its resulting
// Purchase Order, not also via the requisition itself (poId set excludes it from the requisition
// side of the sum below) -- so converting never double-counts a requisition's own committed spend.
// No multi-year carry-forward or mid-year budget revision history -- a Budget row is simply
// replaced in place when edited (saveBudget's own existing behaviour, unchanged here).

import { AssetState, Budget, PurchaseOrder, PurchaseOrderLine, Requisition, RequisitionLine, UserRole } from '../types';
import { DEFAULT_FISCAL_YEAR_START_MONTH, fiscalYear, formatCurrency } from './format';

const INACTIVE_DOC_STATUSES = new Set(['Rejected', 'Cancelled']);

/** Same OPS-role gate as Insurance Claims/Impairment & Revaluation/Consumables -- setting a capex
 *  allocation is a finance/management decision, not something every Employee role should reach. */
export const canManageBudgets = (role: UserRole): boolean =>
    [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(role);

/** A whole, positive amount -- Budget.amount is a capex allocation, not a figure that makes sense
 *  at zero or negative. departmentId/categoryId are left to the caller (at least one must be set
 *  per types.ts's own Budget doc, but this file doesn't enforce that -- pages/Budgets.tsx's form
 *  does, the same split between UI-level required-field validation and pure business-rule
 *  validation this codebase uses elsewhere, e.g. ConsumableItem's name/unit vs its txn rules). */
export const validateBudgetDraft = (draft: { fiscalYear?: string; amount?: number }): { ok: true } | { ok: false; error: string } => {
    if (!draft.fiscalYear) return { ok: false, error: 'Fiscal year is required.' };
    if (draft.amount == null || !(draft.amount > 0)) return { ok: false, error: 'Amount must be a positive number.' };
    return { ok: true };
};

/** department matches when the budget leaves it blank (applies to every department) or it's the
 *  same one; same reasoning for category. */
export const matchesBudgetScope = (budget: Pick<Budget, 'departmentId' | 'categoryId'>, departmentId: string, categoryId?: string): boolean =>
    (!budget.departmentId || budget.departmentId === departmentId)
    && (!budget.categoryId || !categoryId || budget.categoryId === categoryId);

const poLineAmount = (line: PurchaseOrderLine): number => line.quantity * line.unitPrice;
const reqLineAmount = (line: RequisitionLine): number => line.quantity * line.estimatedUnitCost;

/** Every Purchase Order line, and every not-yet-converted Requisition line, that falls within
 *  this budget's fiscal year and department/category scope -- summed pre-tax. See this file's own
 *  header for why a converted requisition (poId set) is excluded here: its spend is already
 *  counted through the Purchase Order it became. */
export const budgetSpend = (budget: Budget, state: Pick<AssetState, 'purchaseOrders' | 'requisitions'>, fiscalYearStartMonth?: number): number => {
    const startMonth = fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH;

    const poSpend = state.purchaseOrders.reduce((total, po: PurchaseOrder) => {
        if (INACTIVE_DOC_STATUSES.has(po.status)) return total;
        if (fiscalYear(po.orderDate, startMonth) !== budget.fiscalYear) return total;
        if (budget.departmentId && budget.departmentId !== po.departmentId) return total;
        const lines = budget.categoryId ? po.lines.filter(l => l.categoryId === budget.categoryId) : po.lines;
        return total + lines.reduce((t, l) => t + poLineAmount(l), 0);
    }, 0);

    const reqSpend = state.requisitions.reduce((total, r: Requisition) => {
        if (r.poId) return total; // already counted via its Purchase Order above
        if (INACTIVE_DOC_STATUSES.has(r.status)) return total;
        if (fiscalYear(r.createdOn, startMonth) !== budget.fiscalYear) return total;
        if (budget.departmentId && budget.departmentId !== r.departmentId) return total;
        const lines = budget.categoryId ? r.lines.filter(l => l.categoryId === budget.categoryId) : r.lines;
        return total + lines.reduce((t, l) => t + reqLineAmount(l), 0);
    }, 0);

    return poSpend + reqSpend;
};

export const remainingBudget = (budget: Budget, spend: number): number => budget.amount - spend;

/** 0-100+ (deliberately not clamped -- callers decide how to render an over-100% bar/figure). */
export const budgetUtilizationPct = (budget: Budget, spend: number): number => (budget.amount > 0 ? (spend / budget.amount) * 100 : 0);

export interface BudgetBreach {
    budgetId: string;
    fiscalYear: string;
    departmentId?: string;
    categoryId?: string;
    alreadyCommitted: number;
    thisRequest: number;
    projected: number;
    budgetAmount: number;
    overBy: number;
}

/** Checks a requisition draft (as it stands right before/at submission -- NOT a draft saved via
 *  saveRequisitionDraft, which never runs this check) against every Budget that matches its
 *  department and at least one of its lines' categories. A breach is reported per matching
 *  budget, not per line: several lines under the same budget are summed together before
 *  comparing against that budget's single allocation. Advisory only -- see this file's own
 *  header for why nothing here blocks submission. `asOf` lets a caller check as of a specific
 *  date (defaults to the requisition's own createdOn when checking an existing record, or today
 *  when checking a draft that hasn't been created yet); the fiscal year itself always comes from
 *  that date, never from requiredBy (a future delivery date a requisition raised today may name). */
export const checkRequisitionBudget = (
    draft: Pick<Requisition, 'departmentId' | 'lines'>,
    budgets: Budget[],
    state: Pick<AssetState, 'purchaseOrders' | 'requisitions'>,
    fiscalYearStartMonth?: number,
    asOf?: string,
): BudgetBreach[] => {
    const startMonth = fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH;
    const fy = fiscalYear(asOf, startMonth);
    const breaches: BudgetBreach[] = [];

    for (const budget of budgets) {
        if (budget.fiscalYear !== fy) continue;
        if (budget.departmentId && budget.departmentId !== draft.departmentId) continue;
        const matchingLines = budget.categoryId ? draft.lines.filter(l => l.categoryId === budget.categoryId) : draft.lines;
        if (matchingLines.length === 0) continue;

        const thisRequest = matchingLines.reduce((t, l) => t + reqLineAmount(l), 0);
        if (thisRequest <= 0) continue;

        const alreadyCommitted = budgetSpend(budget, state, startMonth);
        const projected = alreadyCommitted + thisRequest;
        if (projected > budget.amount) {
            breaches.push({
                budgetId: budget.id, fiscalYear: budget.fiscalYear, departmentId: budget.departmentId, categoryId: budget.categoryId,
                alreadyCommitted, thisRequest, projected, budgetAmount: budget.amount, overBy: projected - budget.amount,
            });
        }
    }

    return breaches;
};

/** One plain-language line per breach, for the submission-time warning banner and for the
 *  snapshot kept on Requisition.overBudgetDetail. */
export const describeBudgetBreach = (
    breach: BudgetBreach,
    departments: { id: string; name: string }[],
    categories: { id: string; name: string }[],
): string => {
    const scope = breach.departmentId && breach.categoryId
        ? `${departments.find(d => d.id === breach.departmentId)?.name || 'that department'} / ${categories.find(c => c.id === breach.categoryId)?.name || 'that category'}`
        : breach.departmentId
            ? departments.find(d => d.id === breach.departmentId)?.name || 'that department'
            : breach.categoryId
                ? `${categories.find(c => c.id === breach.categoryId)?.name || 'that category'} (all departments)`
                : 'all departments and categories';
    return `FY ${breach.fiscalYear} capex budget for ${scope} would be exceeded by ${formatCurrency(breach.overBy)} `
        + `(${formatCurrency(breach.projected)} projected vs ${formatCurrency(breach.budgetAmount)} allocated).`;
};
import { ConsumableItem, ConsumableTxn, ConsumableTxnType, UserRole } from '../types';

/**
 * AUDIT fix C9 (Code Review and Change Report, Phase 3): "Missing lifecycle capabilities ...
 * consumables and low-value items ... Fix: build in the priority order given in section 5."
 * Fifth of C9's remaining capabilities to ship (after Attachments & Photos, insurance details and
 * claims, impairment and revaluation, and leased-in/loaned-out assets).
 *
 * The gap: lib/capitalization.ts's belowCapitalizationThreshold has, since AUDIT fix B3, actively
 * REFUSED to let a low-value purchase (a mouse, a keyboard, a box of stationery) into the Fixed
 * Asset Register at all -- correct, since it genuinely isn't a depreciable fixed asset, but it
 * left nowhere for the organisation to still track custody/quantity of the things it refused.
 * Today the refusal message just says "expense it directly instead" -- this fix gives that
 * sentence something real to point to: a lightweight, separate stock register for exactly these
 * items, modelled as a simple running quantity ledger (receive / issue / adjust / write off)
 * rather than anything resembling the Fixed Asset Register's per-unit tracking (no asset tag, no
 * depreciation, no individual serial number, no custodian-of-record -- a low-value item is
 * tracked as a QUANTITY of stock, the way a stationery cupboard actually works).
 *
 * Deliberately NOT built as a new AssetCategory/Asset variant with capitalizationThreshold=0 or
 * DepreciationMethod.None (the leased-in-asset fix's own approach for a *different* problem): an
 * asset is inherently a single, individually-tracked unit, while "50 reams of paper" or "200
 * cable ties" has no individual identity to track -- forcing it through the Asset Register would
 * mean creating one asset row per stapler, which is both what belowCapitalizationThreshold exists
 * to prevent and not how any organisation actually manages a stationery cupboard.
 *
 * Scope note (disclosed, matching this engagement's convention for a fix narrower than its
 * broadest possible reading):
 *   - Gated to Admin/Management/Superadmin (canManageConsumables below), the same OPS-role gate
 *     every other document-creating workflow in this app uses (Insurance Claims, Disposals,
 *     Transfers, ...) -- there is no employee-initiated "request a pen" flow here; an employee
 *     asks their admin, who logs the Issued transaction. A self-service request queue is a
 *     natural next increment, not required for the capability to exist.
 *   - No automatic link to Purchase Orders/GRNs: a below-threshold GRN line still just shows
 *     belowCapitalizationThreshold's refusal (now pointing here); the admin then logs the receipt
 *     separately under this register. Auto-diverting a rejected GRN line straight into a new
 *     consumable item/transaction is a materially larger integration (it would need to thread a
 *     brand-new "or track as a consumable instead" branch through the GRN receiving flow) than
 *     this single finding calls for.
 *   - No reorder/purchase-requisition workflow -- isLowStock below only flags an item whose
 *     quantity has fallen to or below its configured reorderLevel for display purposes (a badge
 *     in pages/Consumables.tsx); it does not raise a Requisition automatically.
 *   - Persisted via the generic app_records mechanism (like Insurance Claims/Impairment &
 *     Revaluation above), not a typed table -- consumable items are nowhere near the volume that
 *     justified D1's typed tables for POs/GRNs/disposals, and each item's own transaction history
 *     is embedded on the record (ConsumableItem.transactions) rather than a separate collection,
 *     the same "small list of records" reasoning insuranceClaims/assetRevaluations already use.
 */

export const canManageConsumables = (role: UserRole): boolean =>
    [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.MANAGEMENT].includes(role);

export const validateConsumableItemDraft = (
    draft: { name?: string; unit?: string; unitCost?: number },
): { ok: true } | { ok: false; error: string } => {
    if (!draft.name?.trim()) return { ok: false, error: 'Item name is required.' };
    if (!draft.unit?.trim()) return { ok: false, error: 'Unit of measure (e.g. Nos, Box, Ltr) is required.' };
    if (draft.unitCost == null || draft.unitCost < 0) return { ok: false, error: 'Unit cost cannot be negative.' };
    return { ok: true };
};

/** Signed effect of one transaction on quantityOnHand: Received always adds, Issued/Written Off
 *  always subtract (both captured as a positive magnitude in ConsumableTxn.quantity -- the type
 *  carries the direction), and Adjusted is itself signed (a correction can go either way, e.g. a
 *  physical recount finding fewer or more units than the ledger shows). */
export const consumableTxnDelta = (txn: Pick<ConsumableTxn, 'type' | 'quantity'>): number => {
    if (txn.type === ConsumableTxnType.Received) return txn.quantity;
    if (txn.type === ConsumableTxnType.Adjusted) return txn.quantity;
    return -txn.quantity; // Issued, Written Off
};

export const recomputeQuantityOnHand = (transactions: Pick<ConsumableTxn, 'type' | 'quantity'>[]): number =>
    transactions.reduce((sum, t) => sum + consumableTxnDelta(t), 0);

/** Guards every new transaction before it's appended: a non-Adjusted quantity must be a positive
 *  number (direction is implied by type, so a negative or zero "Received 0" is never meaningful);
 *  an Adjusted quantity must be non-zero (a zero-adjustment is a no-op, not worth logging); a
 *  reason is required for Adjusted/Written Off (unlike Received/Issued, which are routine and
 *  self-explanatory); and the resulting balance can never go negative -- the same "never let a
 *  ledger go below zero" discipline lib/disposal.ts and lib/revaluation.ts apply to their own
 *  running figures. */
export const validateConsumableTxn = (
    type: ConsumableTxnType,
    quantity: number,
    currentQuantityOnHand: number,
    reason?: string,
): { ok: true } | { ok: false; error: string } => {
    if (type === ConsumableTxnType.Adjusted) {
        if (!quantity) return { ok: false, error: 'Adjustment quantity cannot be zero.' };
    } else if (!(quantity > 0)) {
        return { ok: false, error: 'Quantity must be greater than zero.' };
    }
    if ((type === ConsumableTxnType.Adjusted || type === ConsumableTxnType.WrittenOff) && !reason?.trim()) {
        return { ok: false, error: `A reason is required to ${type === ConsumableTxnType.Adjusted ? 'adjust' : 'write off'} stock.` };
    }
    const delta = consumableTxnDelta({ type, quantity });
    if (currentQuantityOnHand + delta < 0) {
        return { ok: false, error: `Only ${currentQuantityOnHand} unit(s) are on hand -- this would take stock below zero.` };
    }
    return { ok: true };
};

/** Flagged in the list/drawer (pages/Consumables.tsx) once stock falls to or below the
 *  configured reorder level -- display only, see this file's own header for why no automatic
 *  requisition is raised. An item with no reorderLevel set is never flagged. */
export const isLowStock = (item: Pick<ConsumableItem, 'quantityOnHand' | 'reorderLevel'>): boolean =>
    item.reorderLevel != null && item.quantityOnHand <= item.reorderLevel;

export const stockValue = (item: Pick<ConsumableItem, 'quantityOnHand' | 'unitCost'>): number =>
    item.quantityOnHand * item.unitCost;

export const describeConsumableTxn = (txn: Pick<ConsumableTxn, 'type' | 'quantity' | 'reason'>): string => {
    if (txn.type === ConsumableTxnType.Received) return `Received ${txn.quantity} unit(s).`;
    if (txn.type === ConsumableTxnType.Issued) return `Issued ${txn.quantity} unit(s).`;
    if (txn.type === ConsumableTxnType.WrittenOff) return `Wrote off ${txn.quantity} unit(s)${txn.reason ? `: ${txn.reason}` : '.'}`;
    return `Adjusted stock by ${txn.quantity > 0 ? '+' : ''}${txn.quantity} unit(s)${txn.reason ? `: ${txn.reason}` : '.'}`;
};
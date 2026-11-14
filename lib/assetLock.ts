// AUDIT fix C1 (Code Review and Change Report, Phase 2): "One asset in several open documents."
//
// Finding: "Transfer creation only checks status In Store or In Use. The same asset can be in
// several open transfers, gate passes, disposals or replacements at once." Each page's asset
// picker (Transfers, Gate Passes, Disposals, Replacements) filtered candidates by AssetStatus
// only, and the create* functions in store/AssetStore.tsx didn't check anything at all -- so
// the same asset could be picked into, say, an open Transfer AND an open Disposal
// simultaneously, with nothing to say which one actually "has" it.
//
// Fix: a single open-document lock per asset, checked BOTH at creation (the create* guards in
// store/AssetStore.tsx) and in the picker itself (so a locked asset is hidden before the user
// can even try), with the claiming document named in the asset's own record (the existing
// openRefs display in pages/AssetRegister.tsx now reuses this module instead of a separate,
// slightly different hand-rolled copy of the same logic).
//
// Scope note: service tickets are deliberately NOT part of this lock -- an asset under repair
// is already governed by AssetStatus (UnderRepair), a narrower, pre-existing mechanism this fix
// doesn't touch. Audit plans are also deliberately left out of the BLOCKING set: an audit can
// legitimately span weeks and dozens of assets, and freezing every one of them out of all other
// movement for that whole window would halt normal operations rather than fix a bug. (The report
// that listed "audits" among the overlapping document types is read here as "the asset can look
// like it's in five different open things with no way to tell which one actually has custody of
// it" -- the fix is the claim-and-show mechanism below, not a hard freeze during every audit.)

import { AssetReservation, Disposal, DocStatus, GatePass, ReservationStatus, Replacement, Transfer } from '../types';

export type LockingCollection = 'transfers' | 'gatePasses' | 'disposals' | 'replacements' | 'assetReservations';

export interface OpenDocumentRef {
    collection: LockingCollection;
    id: string;
    docNo: string;
    status: DocStatus;
    label: string;
}

/** The slice of AssetState this module needs. A structural (not exact) type, so the real
 *  AssetState -- and lighter stand-ins in tests -- both satisfy it without extra mapping. */
export interface LockSourceState {
    transfers: Pick<Transfer, 'id' | 'transferNo' | 'status' | 'assetIds'>[];
    gatePasses: Pick<GatePass, 'id' | 'gatePassNo' | 'status' | 'assetIds'>[];
    disposals: Pick<Disposal, 'id' | 'disposalNo' | 'status' | 'lines'>[];
    replacements: Pick<Replacement, 'id' | 'replacementNo' | 'status' | 'oldAssetId'>[];
    /** Bug fix (audit finding #8): a Reserved / CheckedOut reservation also holds the asset. Optional
     *  so lighter stand-ins (tests) that do not carry reservations still satisfy this type. */
    assetReservations?: Pick<AssetReservation, 'id' | 'assetId' | 'status' | 'startDate' | 'endDate'>[];
}

// A document in one of these statuses no longer holds the asset. Gate passes use "Returned"
// rather than "Completed" for the equivalent terminal idea -- see GatePass's own lifecycle.
const TERMINAL_DEFAULT: DocStatus[] = [DocStatus.Completed, DocStatus.Cancelled, DocStatus.Rejected];
const TERMINAL_GATE_PASS: DocStatus[] = [DocStatus.Returned, DocStatus.Cancelled, DocStatus.Rejected];

/** Every still-open transfer/gate pass/disposal/replacement that already claims this asset. */
export const findOpenDocumentRefs = (assetId: string, state: LockSourceState): OpenDocumentRef[] => {
    const refs: OpenDocumentRef[] = [];
    for (const t of state.transfers) {
        if (t.assetIds.includes(assetId) && !TERMINAL_DEFAULT.includes(t.status)) {
            refs.push({ collection: 'transfers', id: t.id, docNo: t.transferNo, status: t.status, label: `Transfer ${t.transferNo} (${t.status})` });
        }
    }
    for (const g of state.gatePasses) {
        if (g.assetIds.includes(assetId) && !TERMINAL_GATE_PASS.includes(g.status)) {
            refs.push({ collection: 'gatePasses', id: g.id, docNo: g.gatePassNo, status: g.status, label: `Gate pass ${g.gatePassNo} (${g.status})` });
        }
    }
    for (const d of state.disposals) {
        if (d.lines.some(l => l.assetId === assetId) && !TERMINAL_DEFAULT.includes(d.status)) {
            refs.push({ collection: 'disposals', id: d.id, docNo: d.disposalNo, status: d.status, label: `Disposal ${d.disposalNo} (${d.status})` });
        }
    }
    for (const r of state.replacements) {
        if (r.oldAssetId === assetId && !TERMINAL_DEFAULT.includes(r.status)) {
            refs.push({ collection: 'replacements', id: r.id, docNo: r.replacementNo, status: r.status, label: `Replacement ${r.replacementNo} (${r.status})` });
        }
    }
    for (const r of state.assetReservations || []) {
        // Only a CheckedOut reservation physically holds the asset (a future "Reserved" booking
        // does not block a transfer today); disposal / split / merge additionally refuse any
        // active booking -- see activeReservationFor below.
        if (r.assetId === assetId && r.status === ReservationStatus.CheckedOut) {
            refs.push({ collection: 'assetReservations', id: r.id, docNo: `${r.startDate} to ${r.endDate}`, status: DocStatus.Draft, label: `Reservation ${r.startDate} to ${r.endDate} (${r.status})` });
        }
    }
    return refs;
};

/** True if ANY open document already claims this asset -- used to hide/disable it in a picker. */
export const isAssetLocked = (assetId: string, state: LockSourceState): boolean =>
    findOpenDocumentRefs(assetId, state).length > 0;

/** Checks a whole batch of candidate asset ids (a transfer/gate pass can cover several at once)
 *  and returns the first one that's already locked, or null if every asset is free. `opts` lets
 *  a future EDIT-time check (not used yet -- only creation is guarded today) ignore the
 *  document's own still-open row rather than reporting itself as a conflict. */
export const findFirstLockedAsset = (
    assetIds: string[],
    state: LockSourceState,
    opts?: { excludeCollection?: LockingCollection; excludeId?: string },
): { assetId: string; refs: OpenDocumentRef[] } | null => {
    for (const assetId of assetIds) {
        const refs = findOpenDocumentRefs(assetId, state).filter(
            r => !(opts?.excludeCollection === r.collection && opts?.excludeId === r.id),
        );
        if (refs.length > 0) return { assetId, refs };
    }
    return null;
};

/** The "already in ..." clause of a lock-conflict error message -- joins multiple simultaneous
 *  claims (which shouldn't normally happen post-fix, but could on data from before this fix
 *  shipped) into one readable list. */
export const describeLock = (refs: OpenDocumentRef[]): string => refs.map(r => r.label).join(' and ');

/** Any Reserved or CheckedOut booking on the asset. Disposing of, splitting or merging an asset
 *  that someone has booked would leave that booking pointing at a record that no longer exists. */
export const activeReservationFor = (
    assetId: string,
    reservations: Pick<AssetReservation, 'assetId' | 'status' | 'startDate' | 'endDate'>[] | undefined,
): { startDate: string; endDate: string; status: ReservationStatus } | undefined =>
    (reservations || []).find(r => r.assetId === assetId && (r.status === ReservationStatus.Reserved || r.status === ReservationStatus.CheckedOut));
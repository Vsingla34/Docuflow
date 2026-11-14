// AUDIT fix C9 ("reservation or check-out", the tenth and final capability on the report's own
// C9 list).
//
// Context: there was no way to book a shared asset ahead of time, or see at a glance who
// currently has a pooled asset checked out and when it's due back. See types.ts's
// AssetReservation for the record shape and its own header for the full disclosed scope (this
// deliberately does not touch Asset.status/custodianId -- Gate Pass/Transfer remain the formal
// custody-change flows; this is the missing booking/visibility layer alongside them).
//
// This file holds the pure logic: draft validation, overlap/conflict detection between
// reservations on the same asset, and small read helpers (what's currently checked out, what's
// upcoming) the drawer uses to render without re-deriving the same thing inline.

import { AssetReservation, ReservationStatus } from '../types';

/** Reserved and CheckedOut both tie up the asset for their date range; Returned/Cancelled don't
 *  -- conflict checks and "what's currently out" only ever look at these two. */
export const isActiveReservationStatus = (status: ReservationStatus): boolean =>
    status === ReservationStatus.Reserved || status === ReservationStatus.CheckedOut;

export const validateReservationDraft = (draft: {
    reservedForId?: string;
    startDate?: string;
    endDate?: string;
}): { ok: true } | { ok: false; error: string } => {
    if (!draft.reservedForId) return { ok: false, error: 'Select who this is reserved for.' };
    if (!draft.startDate || !draft.endDate) return { ok: false, error: 'Start and end dates are both required.' };
    if (draft.endDate < draft.startDate) return { ok: false, error: 'End date cannot be before the start date.' };
    return { ok: true };
};

/** Inclusive date-range overlap -- two reservations conflict if either range contains the
 *  other's start, i.e. they are not entirely before/after one another. */
export const datesOverlap = (aStart: string, aEnd: string, bStart: string, bEnd: string): boolean =>
    aStart <= bEnd && bStart <= aEnd;

/** The first existing active (Reserved/CheckedOut) reservation on this asset whose date range
 *  overlaps the requested one, or undefined if the asset is free throughout. `excludeId` lets a
 *  caller re-validate a reservation against itself (not currently used by any flow in this fix,
 *  but kept so editing a reservation's dates later wouldn't need new logic). */
export const findConflictingReservation = (
    assetId: string,
    startDate: string,
    endDate: string,
    reservations: AssetReservation[],
    excludeId?: string,
): AssetReservation | undefined =>
    reservations.find(r => r.assetId === assetId && r.id !== excludeId && isActiveReservationStatus(r.status) && datesOverlap(r.startDate, r.endDate, startDate, endDate));

/** The reservation (if any) this asset is currently checked out against. */
export const currentCheckout = (assetId: string, reservations: AssetReservation[]): AssetReservation | undefined =>
    reservations.find(r => r.assetId === assetId && r.status === ReservationStatus.CheckedOut);

/** Every reservation for this asset, soonest start date first -- Returned/Cancelled included, so
 *  the drawer's history list shows the full picture, not just what's still active. */
export const sortReservationsByStart = (reservations: AssetReservation[]): AssetReservation[] =>
    [...reservations].sort((a, b) => a.startDate.localeCompare(b.startDate));

export const describeReservation = (reservation: AssetReservation, employees: { id: string; name: string }[]): string => {
    const name = employees.find(e => e.id === reservation.reservedForId)?.name || 'Unknown employee';
    return `Reserved for ${name}, ${reservation.startDate} to ${reservation.endDate}${reservation.purpose ? ` (${reservation.purpose})` : ''}.`;
};
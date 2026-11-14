// AUDIT fix C9 ("preventive maintenance without AMC", the seventh of C9's remaining capabilities;
// see types.ts's Asset.pmIntervalDays/pmNextDueOn/pmLastDoneOn and PmVisit for the data shape).
//
// Context: AMC contracts already have their own preventive-maintenance machinery --
// AmcContract.preventiveVisitsPerYear and AmcVisit (type: 'Preventive' | 'Breakdown') -- so an
// asset covered by an active AMC contract is already on a schedule someone (the vendor, via the
// contract's SLA) is responsible for. The gap this finding closes is every OTHER asset: nothing
// in this app lets an admin say "service the DG set every 90 days" for equipment with no AMC,
// and nothing surfaces when that self-service schedule is coming due or has been missed.
//
// Modelled as a simple interval schedule living on the asset itself (Asset.pmIntervalDays, a
// whole number of days), with a maintained "next due" cache (Asset.pmNextDueOn) recomputed
// whenever the interval is set/changed or a visit is logged -- the same cache pattern
// latestMeterReading/latestMeterReadingOn already use for meter readings, chosen for the same
// reason: the drawer can show "when is this due" without ever loading the full visit history.
// Completed visits themselves are a separate, append-only PmVisit log (persisted through the
// generic app_records JSON path, like MeterReading/ConsumableItem), not another asset field.
//
// Gating: an asset already covered by an active AMC contract does not get this schedule at all --
// see isUnderAmc below, which deliberately reuses the exact same signal (Asset.amcContractId
// being set) the Asset Register drawer's pre-existing "Under AMC" pill already reads, rather
// than introducing a second, slightly different notion of "covered" with its own edge cases.
//
// Scope cuts (disclosed): no automatic Service Ticket is raised when a schedule becomes overdue
// -- that would need a background job (a cron/Edge Function, the same mechanism AUDIT fix C8's
// expiry-alert digest needed and only partly has in place), not something a client-side-only fix
// can add; an overdue/due-soon schedule surfaces in-app, in lib/notifications.ts's listAlerts,
// exactly like the warranty/insurance/AMC-renewal/gate-pass-overdue alerts beside it, but is not
// wired into C8's server-side get_due_alerts digest RPC (a further SQL change outside this
// finding's own scope). No usage-based ("every 500 hours") scheduling -- only a fixed day
// interval -- since that would need reading against AUDIT fix C9's separate meter-readings
// capability, and the two findings are deliberately kept independent of each other.

import { Asset, PmVisit } from '../types';
import { addDays, daysFromToday } from './format';

/** How many days out a next-due date counts as "Due Soon" rather than plain "OK". Kept shorter
 *  than lib/notifications.ts's 30-day EXPIRY_REMINDER_DAYS (warranty/insurance/AMC renewal are
 *  naturally multi-month horizons; a maintenance interval is usually weeks, so a 30-day warning
 *  window would almost always be showing "due soon" for a 90-day-interval asset). */
export const PM_DUE_SOON_DAYS = 14;

export type PmStatus = 'Not Scheduled' | 'OK' | 'Due Soon' | 'Overdue';

/** True once this asset is covered by an AMC contract -- the same truthy check on
 *  Asset.amcContractId the drawer's existing "Under AMC" pill already uses (see
 *  pages/AssetRegister.tsx). A preventive-maintenance schedule is deliberately not offered for
 *  such an asset: the AMC contract's own preventiveVisitsPerYear/visits already cover it. */
export const isUnderAmc = (asset: Pick<Asset, 'amcContractId'>): boolean => !!asset.amcContractId;

/** A whole, positive number of days -- anything else (0, negative, a fraction, NaN) is refused. */
export const validatePmInterval = (intervalDays: number): { ok: true } | { ok: false; error: string } => {
    if (!Number.isFinite(intervalDays) || intervalDays <= 0 || Math.floor(intervalDays) !== intervalDays) {
        return { ok: false, error: 'Interval must be a whole number of days, greater than zero.' };
    }
    return { ok: true };
};

/** The next-due date a given interval produces from a given date -- either the day the schedule
 *  was set/changed (for a schedule that's never had a visit; see schedulePmMaintenance in
 *  store/AssetStore.tsx, which always baselines from today rather than from the asset's purchase
 *  date, so a years-old asset doesn't come out already overdue the moment a schedule is first put
 *  on it), or the date of the most recently completed visit. */
export const computeNextPmDue = (intervalDays: number, fromDate: string): string => addDays(fromDate, intervalDays);

/** 'Not Scheduled' when the asset has no interval configured (including: it's under AMC, so one
 *  was never offered); otherwise how its maintained pmNextDueOn cache compares to today. */
export const pmStatus = (asset: Pick<Asset, 'pmIntervalDays' | 'pmNextDueOn'>): PmStatus => {
    if (!asset.pmIntervalDays || !asset.pmNextDueOn) return 'Not Scheduled';
    const days = daysFromToday(asset.pmNextDueOn);
    if (days === null) return 'Not Scheduled';
    if (days < 0) return 'Overdue';
    if (days <= PM_DUE_SOON_DAYS) return 'Due Soon';
    return 'OK';
};

export const describePmVisit = (visit: Pick<PmVisit, 'completedOn' | 'technician'>): string =>
    `Preventive maintenance completed ${visit.completedOn}${visit.technician ? ` by ${visit.technician}` : ''}.`;

/** Newest-first, matching lib/meterReadings.ts's sortReadingsDesc / lib/consumables.ts's
 *  transaction-history ordering convention for a per-asset log like this one. */
export const sortPmVisitsDesc = (visits: PmVisit[]): PmVisit[] =>
    [...visits].sort((a, b) => (a.completedOn === b.completedOn ? b.recordedOn.localeCompare(a.recordedOn) : b.completedOn.localeCompare(a.completedOn)));
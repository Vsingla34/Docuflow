import { MeterReading, MeterType } from '../types';
import { formatDate } from './format';

/**
 * AUDIT fix C9 (Code Review and Change Report, Phase 3): "Missing lifecycle capabilities ...
 * meter or usage readings ... Fix: build in the priority order given in section 5." Sixth of C9's
 * remaining capabilities to ship (after Attachments & Photos, insurance details and claims,
 * impairment and revaluation, leased-in/loaned-out assets, and consumables and low-value items).
 *
 * The gap: nothing in this app ever captured a meter/odometer/hour-meter/page-count reading
 * against an asset, so there was no way to see how much a vehicle, generator or printer had
 * actually been used -- only when it was last physically verified (AUDIT fix C8's "Last
 * Verified" field, a presence check, not a usage figure).
 *
 * Modelled as per-asset operational telemetry rather than a standalone document type with its own
 * list page: a reading belongs to one asset, is read off a physical gauge, and the thing worth
 * seeing is a TREND over time for THAT asset -- not a cross-asset worklist the way Insurance
 * Claims or Impairment & Revaluation are. It therefore lives in the Asset Register's own detail
 * drawer (a new "Usage" section), the same way the Attachments & Photos slice (C9's first
 * capability) does, rather than getting a new page or a new custom-role PermissionModule -- see
 * types.ts's comment next to PERMISSION_MODULES.
 *
 * Scope note (disclosed, matching this engagement's convention for a fix narrower than its
 * broadest possible reading):
 *   - Recording a reading is gated by the SAME permission that gates editing the asset at all
 *     (AssetRegister.tsx's existing `canEdit`), not a new, separate role check -- consistent with
 *     how addComponent (store/AssetStore.tsx) already works for the structurally identical
 *     "append an entry to this asset's own sub-record" shape. This is deliberately a narrower
 *     gate than Attachments & Photos (which any role that can view the asset can upload to) --
 *     a usage figure feeds depreciation/maintenance decisions a photo doesn't, so it is held to
 *     the same bar as every other asset edit.
 *   - No maintenance trigger is raised from a reading, however high it is. "Preventive
 *     maintenance without AMC" -- the very next capability in C9's own priority order -- is where
 *     a usage- or meter-based trigger belongs; building it here would duplicate that finding's
 *     own scope before it exists.
 *   - No usage-based (units-of-production) depreciation method is added. DepreciationMethod stays
 *     SLM/WDV/None; computeDepreciation (lib/depreciation.ts) is untouched. Readings are captured
 *     for visibility and (eventually) maintenance triggers, not as an alternate depreciation base.
 *   - A reading that goes backward is refused by default (meters are cumulative) UNLESS the
 *     person recording it explicitly marks it a reset/replacement (MeterReading.isReset) -- see
 *     validateMeterReading. There is no separate "meter replaced" document or asset-history event
 *     beyond the ordinary MeterReadingRecorded entry; the isReset flag on the reading itself is
 *     the record.
 */

export const METER_TYPES: MeterType[] = ['Odometer (km)', 'Odometer (mi)', 'Running Hours', 'Page Count', 'Cycle Count', 'Other'];

/** Short unit label per closed MeterType, used next to a reading's value. */
const METER_UNIT_LABELS: Record<Exclude<MeterType, 'Other'>, string> = {
    'Odometer (km)': 'km',
    'Odometer (mi)': 'mi',
    'Running Hours': 'hrs',
    'Page Count': 'pages',
    'Cycle Count': 'cycles',
};

/** The unit label to show next to a reading's value -- a short label per closed MeterType, or the
 *  asset/reading's own free-text meterUnit (falling back to a generic "units") for 'Other'. */
export const meterUnitLabel = (meterType: MeterType, meterUnit?: string): string =>
    meterType === 'Other' ? (meterUnit || 'units') : METER_UNIT_LABELS[meterType];

/** Guards a new reading before it's appended: the value must be a non-negative number, and (the
 *  one real business rule here) it can't go backward from the asset's current latest reading
 *  unless the caller has explicitly flagged it as a reset/replacement -- the same "never silently
 *  let a meter tell a different story than its own history" discipline as everywhere else in this
 *  app that guards a running figure. */
export const validateMeterReading = (
    readingValue: number,
    previousReading: number | undefined,
    isReset: boolean | undefined,
): { ok: true } | { ok: false; error: string } => {
    if (!(readingValue >= 0)) return { ok: false, error: 'Reading must be zero or a positive number.' };
    if (previousReading != null && readingValue < previousReading && !isReset) {
        return {
            ok: false,
            error: `This reading (${readingValue}) is lower than the last recorded reading (${previousReading}). If the meter was reset or replaced, mark this as a reset to confirm.`,
        };
    }
    return { ok: true };
};

/** The change since the previous reading, for display (e.g. "+1,250 km since last reading") --
 *  null when there's nothing to compare against yet (the first reading) or the reading was a
 *  reset (comparing across a reset is meaningless). */
export const usageSincePrevious = (readingValue: number, previousReading: number | undefined, isReset?: boolean): number | null =>
    (previousReading == null || isReset) ? null : readingValue - previousReading;

export const describeMeterReading = (reading: Pick<MeterReading, 'meterType' | 'meterUnit' | 'readingValue' | 'isReset'>): string => {
    const unit = meterUnitLabel(reading.meterType, reading.meterUnit);
    return reading.isReset
        ? `Meter reset/replaced -- recorded at ${reading.readingValue} ${unit}.`
        : `Reading recorded: ${reading.readingValue} ${unit}.`;
};

/** Sorted newest-first, the convention every other history/log list in this app uses. */
export const sortReadingsDesc = (readings: MeterReading[]): MeterReading[] =>
    [...readings].sort((a, b) => (a.readingDate === b.readingDate ? b.recordedOn.localeCompare(a.recordedOn) : b.readingDate.localeCompare(a.readingDate)));

export const formatReadingDate = (reading: Pick<MeterReading, 'readingDate'>): string => formatDate(reading.readingDate);
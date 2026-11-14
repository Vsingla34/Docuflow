// AUDIT fix D4 (Code Review and Change Report, Phase 3): "God-file store ... Fix: split by
// domain with a service layer." See store/slices/README.md for the full scope/disclosure.
//
// Document numbering is its own small, genuinely cross-cutting domain: nearly every create*
// action across every other domain (requisitions, POs, GRNs, transfers, gate passes, AMC
// contracts, service tickets, replacements, disposals, audits, projects, and the auto-generated
// asset-tag sequence) draws a number through drawDocNo before its own setState. That's exactly
// why it's pulled out as its own slice rather than folded into Masters: it isn't "master data"
// at all, it's a utility every domain depends on, so it belongs in a file of its own instead of
// being owned by whichever domain happened to need it first.
//
// Moved here verbatim from store/AssetStore.tsx (originally AUDIT fix A6, Phase 0) -- no
// behaviour changed, only the file it lives in.

import { useCallback } from 'react';
import { Company } from '../../types';
import { supabase } from '../../lib/supabase';
import { counterKeyForSeries, formatDocNo, SeriesKey } from '../../lib/numbering';

export interface NumberingSlice {
    drawCounter: (key: string, count?: number) => Promise<number>;
    drawDocNo: (series: SeriesKey) => Promise<string>;
}

export function useNumbering(currentCompany: Company | null): NumberingSlice {
    // AUDIT fix A6 (Code Review and Change Report, Phase 0): every document number and the
    // auto-generated asset-tag sequence used to be drawn from state.counters -- a JSON blob read
    // into this component's own React state, incremented in memory, and written back to
    // app_records. That read-increment-write round trip is not atomic: two users creating a
    // Purchase Order (or two GRNs each capitalising a new asset) within the same moment could both
    // read the same "last number issued" and both save the same "next" one. drawCounter/drawDocNo
    // below replace that with a single call to next_counter_batch, a SECURITY DEFINER Postgres
    // function that does the whole increment as one atomic UPSERT inside the database (see
    // supabase/21_atomic_document_counters.sql) -- two concurrent callers are serialized by
    // Postgres's own row lock and are guaranteed two different numbers, never the same one twice.
    // Every create*/renew*/completeProject action elsewhere now awaits one of these BEFORE its
    // own setState, rather than reading/writing prev.counters inside it.
    const drawCounter = useCallback(async (key: string, count: number = 1): Promise<number> => {
        if (!currentCompany) throw new Error('No company selected.');
        const { data, error } = await supabase.rpc('next_counter_batch', {
            p_company_id: currentCompany.id,
            p_counter_key: key,
            p_count: count,
        });
        if (error) {
            // Most likely cause during rollout: 21_atomic_document_counters.sql hasn't been applied
            // to this Supabase project yet, so the RPC doesn't exist. Surface that plainly instead of
            // a raw Postgres error code.
            const friendly = /function .* does not exist/i.test(error.message)
                ? 'Server-side numbering function is not installed yet. Ask your Superadmin to run the latest database migration.'
                : error.message;
            throw new Error(friendly);
        }
        return Number(data);
    }, [currentCompany]);

    // AUDIT fix D8 (Code Review and Change Report, Phase 3): "fiscalYear assumes an April start.
    // Fix: company-level fiscal calendar setting." currentCompany.fiscalYearStartMonth now flows
    // into both halves of the number (the counter KEY, so a company with e.g. a January start
    // rolls its counters over on its own January 1st rather than every April 1st, and the
    // formatted label) -- undefined falls back to April inside counterKeyForSeries/formatDocNo
    // themselves, so a company that hasn't set this keeps today's exact behaviour.
    const fiscalYearStartMonth = currentCompany?.fiscalYearStartMonth;

    /** Draws and formats the next number in a document series, e.g. "PO/2026-27/0042". */
    const drawDocNo = useCallback(async (series: SeriesKey): Promise<string> => {
        const ending = await drawCounter(counterKeyForSeries(series, fiscalYearStartMonth));
        return formatDocNo(series, ending, fiscalYearStartMonth);
    }, [drawCounter, fiscalYearStartMonth]);

    return { drawCounter, drawDocNo };
}
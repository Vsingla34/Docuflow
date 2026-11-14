// AUDIT fix A7 (Code Review and Change Report, Phase 2): "Whole-record last-write-wins sync" --
// pure, testable helpers around the versioned save_app_records/save_assets RPC results (see
// supabase/25_optimistic_concurrency.sql and store/dbSync.ts). Kept separate from dbSync.ts so
// the conflict-handling logic itself -- not just the Supabase plumbing around it -- has unit
// tests.

/** One element of the array `save_app_records`/`save_assets` returns, after the two RPCs'
 *  slightly different shapes (doc rows carry collection+id, asset rows carry only id) are
 *  normalized to a single key by the caller before these helpers see them. */
export interface SaveResult {
    key: string;
    ok: boolean;
    version?: number;
    conflict?: boolean;
    serverVersion?: number | null;
    error?: string;
}

export interface PartitionedSaveResults {
    /** Saved successfully -- caller should record the returned version as the new baseline. */
    succeeded: SaveResult[];
    /** Lost an optimistic-concurrency race -- someone else changed (or deleted) this record since
     *  the client last read it. The caller's write was NOT applied. */
    conflicted: SaveResult[];
    /** A hard failure unrelated to concurrency (e.g. the governance-collection write check). */
    failed: SaveResult[];
}

/** Splits a batch of RPC results into the three buckets `send()` needs to react to differently:
 *  update the known-good baseline for successes, drop (and re-surface) conflicts, and report
 *  everything else as a plain save error. */
export const partitionSaveResults = (results: SaveResult[]): PartitionedSaveResults => {
    const succeeded: SaveResult[] = [];
    const conflicted: SaveResult[] = [];
    const failed: SaveResult[] = [];
    for (const r of results) {
        if (r.ok) succeeded.push(r);
        else if (r.conflict) conflicted.push(r);
        else failed.push(r);
    }
    return { succeeded, conflicted, failed };
};

/** Turns a batch of conflicts into the one-line, human-readable message shown in the app's
 *  "Database sync problem" banner (see App.tsx's Layout / AssetStore's setSyncError). Keeps the
 *  wording generic ("you" / "someone else") since the caller only has record keys, not the
 *  display name of who made the conflicting edit -- the UI invites a reload rather than
 *  pretending to know who to blame. */
export const describeConflicts = (conflicts: SaveResult[], reloadedAutomatically = false): string | null => {
    if (conflicts.length === 0) return null;
    const deleted = conflicts.filter(c => c.serverVersion == null).length;
    const changed = conflicts.length - deleted;
    const parts: string[] = [];
    if (changed > 0) {
        parts.push(
            changed === 1
                ? '1 record was changed by someone else before your edit could be saved'
                : `${changed} records were changed by someone else before your edits could be saved`,
        );
    }
    if (deleted > 0) {
        parts.push(
            deleted === 1
                ? '1 record was deleted by someone else'
                : `${deleted} records were deleted by someone else`,
        );
    }
    // Phase 2.6: when the app reloads the winning copy by itself, say so instead of telling the
    // user to reload the page.
    return reloadedAutomatically
        ? `${parts.join('; ')}. Your change was NOT saved. The latest version has been loaded; please reapply your change.`
        : `${parts.join('; ')}. Your change was NOT saved -- please reload the page and reapply it.`;
};
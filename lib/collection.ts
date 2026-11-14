// AUDIT fix D4 (Code Review and Change Report, Phase 3): "God-file store. AssetStore.tsx is
// 2,241 lines mixing auth, masters and every workflow. Fix: split by domain with a service
// layer." See store/slices/README.md for the full scope of this fix and what's split so far.
//
// This one helper -- "insert or update by id" -- used to be a private function re-declared
// inline in store/AssetStore.tsx (right above the Masters functions) and was reused, as a
// closure, by several workflow actions too (DOA rules, delegations, tax codes, custom roles).
// Pulling it out here means a domain slice extracted into its own file (store/slices/*.ts)
// doesn't need its own private copy, or a dependency back on AssetStore.tsx's internals.

import { uid } from './format';

export function upsertById<T extends { id: string }>(list: T[], row: T): T[] {
    return list.some(r => r.id === row.id) ? list.map(r => (r.id === row.id ? row : r)) : [{ ...row, id: row.id || uid('row') }, ...list];
}
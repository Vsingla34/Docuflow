// AUDIT fix C7 (Code Review and Change Report, Phase 2): "Assets are hard deleted."
//
// Finding: "deleteAsset removes the row and history. Fix: soft delete or archive after
// capitalisation, and allow hard delete only for never-capitalised drafts."
//
// Scope note: this app has no separate "draft" asset state to check against -- every asset gets
// capitalizedOn set the moment it's created (manually, by GRN, by bulk upload, or by completing a
// CWIP project), so there is no literal capitalised/not-yet-capitalised flag on the row the way
// the finding's wording implies. The closest honest proxy for "this record is a mistake, nothing
// has actually happened to it yet" is that its history holds nothing beyond its own Created
// entry -- no verification, no transfer, no component, no financial edit, no disposal, nothing.
// canHardDelete below checks exactly that. Anything with real history is archived, not deleted.

import { Asset } from '../types';

/** True once an asset has been archived (soft-deleted) rather than being active. */
export const isArchived = (asset: Asset): boolean => !!asset.archivedOn;

/** See the scope note above -- this is a proxy for "never-capitalised draft", since the app has
 *  no literal draft/capitalised distinction to check. An asset whose history is empty or holds
 *  only its own Created entry has had nothing done to it since it was made, so permanently
 *  deleting it loses nothing an audit trail would ever need. Anything with more history than
 *  that is archived instead (see archiveAsset in store/AssetStore.tsx), never hard-deleted. */
export const canHardDelete = (asset: Asset): boolean => (asset.history || []).length <= 1;
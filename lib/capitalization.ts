import { formatCurrency } from './format';

// AUDIT fix B3 (Code Review and Change Report, Phase 0): AssetCategory.capitalizationThreshold
// has existed since the category form was built (see pages/Categories.tsx's "Capitalisation
// Threshold" field) and is persisted faithfully -- but nothing anywhere ever READ it. Every
// asset-creation path (manual add, bulk upload, GRN receipt, CWIP capitalisation) capitalised
// whatever cost it was given, no matter how far below the category's own configured threshold,
// so a ₹200 USB cable filed under a category with a ₹5,000 threshold became a tracked fixed
// asset indistinguishable from a ₹200,000 server.
//
// Pulled out of store/AssetStore.tsx (where it's called from all four creation paths) into its
// own module so it can be unit tested (D3) without importing that ~2,500-line component file.
// A threshold of 0 (or an unknown category) is treated as "no threshold configured" and never
// blocks anything, preserving today's behaviour for any company that hasn't set one.
export const belowCapitalizationThreshold = (
    cost: number,
    category: { name: string; capitalizationThreshold: number } | undefined,
): string | null => {
    if (!category || !category.capitalizationThreshold || category.capitalizationThreshold <= 0) return null;
    if (cost >= category.capitalizationThreshold) return null;
    // AUDIT fix C9 ("consumables and low-value items"): this refusal used to dead-end at "expense it
    // directly instead", with nowhere in the app for a refused low-value item to actually go. It now
    // points at the new Consumables & Low-Value Items register (lib/consumables.ts/pages/
    // Consumables.tsx) -- a quantity-based stock ledger, not another Fixed Asset Register entry.
    return `Cost of ${formatCurrency(cost)} is below the ${formatCurrency(category.capitalizationThreshold)} capitalisation threshold configured for "${category.name}" -- it does not qualify for the Fixed Asset Register. Expense it directly, or log it under Maintenance → Consumables & Low-Value Items to still track quantity on hand, or raise the category's threshold under Masters → Categories if this was intentional.`;
};
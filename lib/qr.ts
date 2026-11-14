/**
 * QR code generation utilities.
 * Wraps the `qrcode` npm package into promise-based helpers.
 *
 * AUDIT fix D5 (Code Review and Change Report, Phase 3): "... on-demand import of exceljs,
 * qrcode and jsqr." `qrcode` is only ever needed on the few screens that render a printable QR
 * label (components/ui/AssetLabel.tsx, components/ui/BulkLabelSheet.tsx) or scan one
 * (components/ui/QrScannerModal.tsx, for jsqr) -- previously it was a static top-level import
 * here, so its code shipped in every user's main bundle even if they never opened one of those
 * screens. Loading it lazily, inside the one function that actually calls it, moves it into its
 * own chunk that's fetched only the first time a label or lookup screen is actually used. The
 * exported signature is unchanged (still `Promise<string>`), so every caller is untouched.
 */

/**
 * Generates a QR code data-URL (PNG) for the given text.
 * Used to encode asset tags so they can be embedded in print labels.
 */
export const generateQrDataUrl = async (text: string): Promise<string> => {
  const QRCode = (await import('qrcode')).default;
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 256,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
};

/**
 * Returns the canonical URL-safe lookup URL for an asset tag.
 * When the QR is scanned the browser opens this path so the app
 * can deep-link directly to the asset lookup page.
 */
export const assetLookupUrl = (assetTag: string): string =>
  `${window.location.origin}${window.location.pathname}#lookup/${encodeURIComponent(assetTag)}`;
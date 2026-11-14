// AUDIT fix C8 (Code Review and Change Report, Phase 3): "Notifications are in-app only."
// Small pure helper for the Settings page's WhatsApp-numbers field: the user types one number
// per line (or comma-separated) into a plain textarea, and this turns that free text into the
// clean string[] the save_notification_settings RPC and the send-expiry-alerts Edge Function
// both expect -- E.164-ish (a leading '+' and 8-15 digits, per the WhatsApp Cloud API's own
// requirement that a destination number be in that format), de-duplicated, with the obviously
// wrong rows reported back separately rather than silently dropped.

export interface ParsedWhatsappNumbers {
    numbers: string[];
    invalid: string[];
}

// Deliberately a bit more permissive than a full E.164 validator (no country-code allow-list) --
// the Edge Function's call to the WhatsApp Cloud API is the real, authoritative check; this is
// just enough to catch typos (missing '+', letters, too short) before they're saved.
const E164_ISH = /^\+[1-9]\d{7,14}$/;

/** Strips everything but leading '+' and digits, so "+91 98765-43210" and "0091 9876543210"-ish
 *  typos still normalise to a comparable form -- but a '+' is still required for the result to be
 *  treated as valid, since without one there's no way to know which country code was intended. */
const normalise = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const hasPlus = trimmed.startsWith('+');
    const digits = trimmed.replace(/[^0-9]/g, '');
    return (hasPlus ? '+' : '') + digits;
};

export const parseWhatsappNumbers = (text: string): ParsedWhatsappNumbers => {
    const rawLines = text.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    const numbers: string[] = [];
    const invalid: string[] = [];
    const seen = new Set<string>();
    for (const raw of rawLines) {
        const normalised = normalise(raw);
        if (!E164_ISH.test(normalised)) { invalid.push(raw); continue; }
        if (seen.has(normalised)) continue;
        seen.add(normalised);
        numbers.push(normalised);
    }
    return { numbers, invalid };
};

/** Inverse of parseWhatsappNumbers, for re-populating the textarea from what's stored. */
export const formatWhatsappNumbers = (numbers: string[] | undefined): string => (numbers || []).join('\n');
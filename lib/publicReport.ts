/**
 * Public "report a problem" flow. Anyone who scans an asset's QR sticker can describe a fault
 * without signing in. The page talks only to two anonymous database functions (see
 * supabase/51_public_problem_reports.sql); nothing here widens access to company data.
 * Staff review each report in "Reported Problems" and convert it to a normal service ticket.
 */
import { TicketPriority, TicketType } from '../types';

export const REPORT_PATH_PREFIX = '/report/';
export const DESCRIPTION_MIN = 10;
export const DESCRIPTION_MAX = 1000;
export const NAME_MAX = 80;
export const CONTACT_MAX = 120;

export type ReportSeverity = 'Not working' | 'Partly working' | 'Minor issue';
export const SEVERITIES: ReportSeverity[] = ['Not working', 'Partly working', 'Minor issue'];

export interface ReportInput {
    name: string;
    contact: string;
    description: string;
    severity: ReportSeverity | '';
}

export interface PublicReportRow {
    id: string;
    assetId: string;
    reporterName: string;
    reporterContact: string;
    description: string;
    severity: ReportSeverity;
    status: 'New' | 'Converted' | 'Dismissed';
    ticketId?: string;
    createdAt: string;
}

/** The token is a long random hex string; anything else is not a valid report link. */
export function tokenFromPath(pathname: string): string | null {
    if (!pathname.startsWith(REPORT_PATH_PREFIX)) return null;
    const t = decodeURIComponent(pathname.slice(REPORT_PATH_PREFIX.length)).replace(/\/+$/, '');
    return /^[a-f0-9]{32,128}$/i.test(t) ? t.toLowerCase() : null;
}

export function isReportPath(pathname: string): boolean {
    return pathname.startsWith(REPORT_PATH_PREFIX);
}

export function reportUrl(origin: string, token: string): string {
    return `${origin.replace(/\/+$/, '')}${REPORT_PATH_PREFIX}${token}`;
}

export function cleanText(s: string, max: number): string {
    // eslint-disable-next-line no-control-regex
    return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
}

/** Returns a message for the first problem, or null. */
export function validateReport(i: ReportInput): string | null {
    if (!i.severity) return 'Tell us how badly it is affected.';
    if (!SEVERITIES.includes(i.severity)) return 'Choose one of the options for how badly it is affected.';
    const d = cleanText(i.description, DESCRIPTION_MAX + 1);
    if (d.length < DESCRIPTION_MIN) return `Describe the problem in at least ${DESCRIPTION_MIN} characters.`;
    if (i.description.trim().length > DESCRIPTION_MAX) return `Please keep the description under ${DESCRIPTION_MAX} characters.`;
    if (i.name.trim().length > NAME_MAX) return 'That name is too long.';
    if (i.contact.trim().length > CONTACT_MAX) return 'That contact detail is too long.';
    const c = i.contact.trim();
    if (c && !/^[\w.+\-@ ()]{3,}$/.test(c)) return 'Enter an email address or phone number, or leave it blank.';
    return null;
}

export function priorityForSeverity(s: ReportSeverity): TicketPriority {
    if (s === 'Not working') return TicketPriority.High;
    if (s === 'Partly working') return TicketPriority.Medium;
    return TicketPriority.Low;
}

/** Fault text shown on the service ticket: who said what, clearly marked as unverified. */
export function faultTextFor(r: Pick<PublicReportRow, 'description' | 'reporterName' | 'reporterContact' | 'severity'>): string {
    const who = r.reporterName ? r.reporterName : 'Anonymous';
    const how = r.reporterContact ? ` (${r.reporterContact})` : '';
    return `${r.description}\n\nReported via QR scan by ${who}${how}. Status: ${r.severity}. Unverified public report.`;
}

export function buildTicketDraft(r: PublicReportRow, reportedById: string, todayIso: string) {
    return {
        assetId: r.assetId,
        type: TicketType.Breakdown,
        priority: priorityForSeverity(r.severity),
        reportedById,
        reportedOn: todayIso,
        faultDescription: faultTextFor(r),
        underAmc: false,
        estimatedCost: 0,
        downtimeStart: todayIso,
        recommendReplacement: false,
    };
}

/** Maps a database row (snake_case) to the app shape. */
export function rowFromDb(r: any): PublicReportRow {
    return {
        id: String(r.id), assetId: String(r.asset_id),
        reporterName: r.reporter_name || '', reporterContact: r.reporter_contact || '',
        description: r.description || '', severity: SEVERITIES.includes(r.severity) ? r.severity : 'Minor issue',
        status: r.status === 'Converted' || r.status === 'Dismissed' ? r.status : 'New',
        ticketId: r.ticket_id || undefined, createdAt: r.created_at || '',
    };
}

/** Turns the anonymous RPC's reply into a user-facing message. */
export function submitMessage(res: { ok?: boolean; error?: string } | null | undefined): { ok: boolean; message: string } {
    if (res?.ok) return { ok: true, message: 'Thank you. Your report has been sent to the asset team.' };
    switch (res?.error) {
        case 'rate_limited': return { ok: false, message: 'Too many reports for this item right now. Please try again later or contact the asset team directly.' };
        case 'invalid_token': return { ok: false, message: 'This QR link is no longer valid. Please contact the asset team.' };
        case 'invalid_input': return { ok: false, message: 'Please check the details and try again.' };
        default: return { ok: false, message: 'Could not send your report. Please try again in a moment.' };
    }
}
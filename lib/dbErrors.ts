/**
 * Phase 1.2 / 1.4: turns raw Postgres / PostgREST / RPC error text into a message a person can act
 * on. The unique constraints and role gates added in supabase/41_security_fixes.sql make the
 * database reject things the app used to accept silently, so those rejections now reach the
 * Sync Issues panel and toasts; "duplicate key value violates unique constraint
 * \"assets_company_asset_tag_key\"" is no help to a store clerk.
 *
 * Pure on purpose (no imports) so it is trivially unit-tested.
 */

const FIELD_LABELS: Record<string, string> = {
    asset_tag: 'asset tag',
    project_no: 'project number',
    email: 'email address',
    po_no: 'PO number',
    pr_no: 'requisition number',
    grn_no: 'GRN number',
    disposal_no: 'disposal number',
    transfer_no: 'transfer number',
    pass_no: 'gate pass number',
    contract_no: 'AMC contract number',
    audit_no: 'audit number',
    replacement_no: 'replacement number',
    ticket_no: 'service ticket number',
};

const CHECK_MESSAGES: Record<string, string> = {
    assets_cost_chk: 'Purchase cost cannot be negative.',
    assets_life_chk: 'Useful life must be greater than zero.',
    assets_salvage_chk: 'Salvage value must be between 0% and 100%.',
    assets_capdate_chk: 'The capitalisation date cannot be before the purchase date.',
};

const textOf = (message: string, err: unknown): { text: string; code?: string } => {
    const parts: string[] = [message];
    let code: string | undefined;
    if (typeof err === 'string') parts.push(err);
    else if (err && typeof err === 'object') {
        const e = err as Record<string, unknown>;
        if (typeof e.message === 'string') parts.push(e.message);
        if (typeof e.error === 'string') parts.push(e.error);
        if (typeof e.details === 'string') parts.push(e.details);
        if (typeof e.code === 'string') code = e.code;
    }
    return { text: parts.join(' | '), code };
};

/** Returns a friendlier message when the failure is a known database rule, otherwise `message` unchanged. */
export const friendlyDbMessage = (message: string, err?: unknown): string => {
    const { text, code } = textOf(message, err);

    // Unique violation (23505): which rule was it?
    if (code === '23505' || /duplicate key value violates unique constraint/i.test(text)) {
        const name = /unique constraint "([^"]+)"/i.exec(text)?.[1] ?? '';
        if (name === 'assets_company_serial_uq') {
            return 'Another active asset in this company already has that serial number.';
        }
        const m = /^[a-z_]+?_company_([a-z_]+?)_key$/.exec(name);
        const label = m ? FIELD_LABELS[m[1]] : undefined;
        if (label) return `That ${label} already exists in this company. Use a different one.`;
        return 'A record with the same unique value (number, tag or email) already exists.';
    }

    // Check violation (23514)
    if (code === '23514' || /violates check constraint/i.test(text)) {
        const name = /check constraint "([^"]+)"/i.exec(text)?.[1] ?? '';
        return CHECK_MESSAGES[name] ?? 'A value is outside the allowed range for this field.';
    }

    // Row-level security / permission (42501)
    if (code === '42501' || /row-level security|permission denied|not allowed/i.test(text)) {
        return 'You do not have permission to make this change. Ask an Admin if you need access.';
    }

    // Not-null (23502) and foreign key (23503)
    if (code === '23502' || /violates not-null constraint/i.test(text)) {
        return 'A required field is empty.';
    }
    if (code === '23503' || /violates foreign key constraint/i.test(text)) {
        return 'This record refers to something that no longer exists (or is still used elsewhere).';
    }

    return message;
};
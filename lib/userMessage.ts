/**
 * Turns the app's raw error strings into a structured, readable message:
 *   title  - one short sentence saying what happened
 *   detail - the explanation, if any
 *   steps  - what the person can do about it (shown as a short list)
 * Pure (no imports) so it is unit-tested. Unknown messages are split sensibly rather than hidden.
 */

export interface UserMessage {
    title: string;
    detail?: string;
    steps?: string[];
}

const RULES: { test: RegExp; build: (m: RegExpExecArray, raw: string) => UserMessage }[] = [
    {
        test: /Cost of (.+?) is below the (.+?) capitalisation threshold configured for "(.+?)"/i,
        build: m => ({
            title: 'Below the capitalisation threshold',
            detail: `${m[1]} is under the ${m[2]} minimum set for the "${m[3]}" category, so it cannot go into the Fixed Asset Register.`,
            steps: [
                'Expense it directly, or',
                'Log it under Maintenance → Consumables & Low-Value Items to track quantity, or',
                'Lower the category threshold under Masters → Categories if this is intended.',
            ],
        }),
    },
    {
        test: /permission|not allowed|row-level security|only (superadmin|admin)/i,
        build: (_m, raw) => ({
            title: 'You do not have permission for this',
            detail: raw.length < 160 ? raw : undefined,
            steps: ['Ask an Admin to give your role access, or sign in with an account that has it.'],
        }),
    },
    {
        test: /already exists|already has|duplicate/i,
        build: (_m, raw) => ({ title: 'This already exists', detail: raw, steps: ['Use a different value, or open the existing record instead.'] }),
    },
    {
        test: /changed by someone else|conflict/i,
        build: (_m, raw) => ({ title: 'Someone else changed this first', detail: raw, steps: ['Your screen has been refreshed with the latest data. Review it and try again.'] }),
    },
    {
        test: /failed to fetch|network|timed? ?out|offline/i,
        build: () => ({ title: 'Could not reach the server', detail: 'Your change was not saved.', steps: ['Check your internet connection and try again.'] }),
    },
    {
        test: /required field is empty|is required|must be (selected|entered)/i,
        build: (_m, raw) => ({ title: 'Some required details are missing', detail: raw, steps: ['Fill in the highlighted fields and try again.'] }),
    },
];

const splitSentences = (raw: string): string[] =>
    raw.replace(/\s+--\s+/g, '. ').split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map(s => s.trim()).filter(Boolean);

export const describeProblem = (raw: string): UserMessage => {
    const text = (raw || '').trim();
    if (!text) return { title: 'Something went wrong', steps: ['Please try again. If it keeps happening, contact your administrator.'] };
    for (const rule of RULES) {
        const m = rule.test.exec(text);
        if (m) return rule.build(m, text);
    }
    const parts = splitSentences(text);
    if (parts.length <= 1) return { title: text.replace(/\.$/, '') };
    return { title: parts[0].replace(/\.$/, ''), detail: parts.slice(1).join(' ') };
};
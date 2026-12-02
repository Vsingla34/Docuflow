import { PageKey } from '../components/layout/nav';

/**
 * Keyboard shortcuts, kept free of React so the rules can be tested. Letters only act when the
 * person is not typing in a field and no Ctrl/Alt/Cmd is held (those belong to the browser and to
 * Ctrl+K). Navigation uses a two-key "go to" sequence: press G, then a letter.
 */
export type ShortcutAction =
    | { type: 'go'; page: PageKey }
    | { type: 'search' }
    | { type: 'help' }
    | { type: 'theme' };

export const GO_KEYS: Record<string, PageKey> = {
    d: 'dashboard', a: 'assets', i: 'inventory', r: 'requisitions', o: 'purchaseOrders', g: 'grns',
    t: 'transfers', s: 'serviceTickets', p: 'myApprovals', u: 'audits', e: 'reports',
};

export interface ShortcutDoc { keys: string; does: string }
export const SHORTCUT_DOCS: { group: string; items: ShortcutDoc[] }[] = [
    {
        group: 'Anywhere', items: [
            { keys: 'Ctrl/Cmd + K', does: 'Open the command palette' },
            { keys: '/', does: 'Jump to the search box' },
            { keys: '?', does: 'Show this list' },
            { keys: 'Shift + D', does: 'Switch light / dark / match device' },
            { keys: 'Esc', does: 'Close a window or the palette' },
        ]
    },
    {
        group: 'Go to (press G, then…)', items: [
            { keys: 'G then D', does: 'Dashboard' }, { keys: 'G then A', does: 'Asset Register' }, { keys: 'G then I', does: 'Inventory' },
            { keys: 'G then R', does: 'Requisitions' }, { keys: 'G then O', does: 'Purchase Orders' }, { keys: 'G then G', does: 'Goods Receipt' },
            { keys: 'G then T', does: 'Transfers' }, { keys: 'G then S', does: 'Repairs & Service' }, { keys: 'G then P', does: 'My Approvals' },
            { keys: 'G then U', does: 'Physical Audit' }, { keys: 'G then E', does: 'Reports' },
        ]
    },
];

export interface KeyInfo { key: string; ctrl?: boolean; meta?: boolean; alt?: boolean; shift?: boolean; typing?: boolean; at: number }
export interface ShortcutState { pendingG: number | null }
export const INITIAL_SHORTCUT_STATE: ShortcutState = { pendingG: null };
const SEQUENCE_MS = 1500;

/** True for fields where letters are text, not shortcuts. */
export const isTypingTarget = (el: { tagName?: string; isContentEditable?: boolean } | null | undefined): boolean => {
    if (!el) return false;
    const tag = (el.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable;
};

/**
 * Feeds one key press in, gets back what to do (if anything) and the new sequence state.
 * `canGo` says which pages this person may open, so a shortcut never leads to a page they can't see.
 */
export const handleShortcut = (
    state: ShortcutState,
    e: KeyInfo,
    canGo: (page: PageKey) => boolean,
): { action?: ShortcutAction; state: ShortcutState } => {
    if (e.typing || e.ctrl || e.meta || e.alt) return { state: INITIAL_SHORTCUT_STATE };

    const waitingForSecondKey = state.pendingG !== null && e.at - state.pendingG <= SEQUENCE_MS;
    if (waitingForSecondKey) {
        const page = GO_KEYS[e.key.toLowerCase()];
        return page && canGo(page) ? { action: { type: 'go', page }, state: INITIAL_SHORTCUT_STATE } : { state: INITIAL_SHORTCUT_STATE };
    }
    if (e.key === 'g' && !e.shift) return { state: { pendingG: e.at } };
    if (e.key === '/') return { action: { type: 'search' }, state: INITIAL_SHORTCUT_STATE };
    if (e.key === '?') return { action: { type: 'help' }, state: INITIAL_SHORTCUT_STATE };
    if (e.key === 'D' && e.shift) return { action: { type: 'theme' }, state: INITIAL_SHORTCUT_STATE };
    return { state: INITIAL_SHORTCUT_STATE };
};
/**
 * In-app error log -- a small ring buffer of recent errors, kept in memory and surfaced in the
 * UI, instead of errors only ever reaching a "banner or console log" nobody but a developer with
 * devtools open will ever see.
 *
 * AUDIT fix D7 (Code Review and Change Report, Phase 3): "Weak observability (Low). Save
 * failures only show a banner or console log. Fix: error tracking, a failed-write queue view,
 * and retry visibility." This file is the "error tracking" half of that fix; the "failed-write
 * queue view, and retry visibility" half lives in store/dbSync.ts (SyncEngine's new
 * failedWrites queue + retryFailedWrites) and components/ui/SyncIssuesPanel.tsx (the UI that
 * shows both).
 *
 * Scope note (disclosed, matching this engagement's convention for anything narrower than the
 * fix text's broadest reading): "error tracking" here means a structured, in-memory, in-app
 * log the user can open from the header -- NOT a third-party APM/error-tracking service (Sentry,
 * Rollbar, Bugsnag, etc.). Wiring one of those needs an external account, a DSN/API key and a
 * decision about what PII is allowed to leave the browser -- all outside what this engagement
 * can decide unilaterally. What's implemented instead is the in-app equivalent: every error this
 * app already encounters (a failed database write, a conflict, an uncaught exception, an
 * unhandled promise rejection) is recorded here with a timestamp and context, kept across the
 * session (not just the single most recent one, which is all the old single-line banner could
 * show), and visible in one place instead of only in the browser console. If a real APM is
 * wanted later, `recordError` below is the one function every call site already funnels through,
 * so wiring a third-party SDK there is a one-file change.
 */

export interface LoggedError {
    /** Unique within this session -- stable enough to use as a React list key. */
    id: string;
    /** Short, human-readable description of what failed. */
    message: string;
    /** Optional extra detail -- a stack trace, a raw server error, etc. Not shown by default. */
    detail?: string;
    /** Where this error came from, e.g. "sync: assets", "sync: conflict", "uncaught exception". */
    context: string;
    /** epoch ms. */
    at: number;
}

/** Keeps memory bounded -- this is a session-lifetime log, not a database, so old entries are
 *  dropped once there are more than this many. */
const MAX_ERRORS = 50;

let errors: LoggedError[] = [];
let nextId = 1;
const listeners = new Set<(errors: LoggedError[]) => void>();

/** Records one error and returns it. Newest first; capped at MAX_ERRORS. */
export function recordError(context: string, message: string, detail?: string): LoggedError {
    const entry: LoggedError = { id: `err-${nextId++}`, context, message, detail, at: Date.now() };
    errors = [entry, ...errors].slice(0, MAX_ERRORS);
    listeners.forEach(l => l(errors));
    return entry;
}

/** Current log, newest first. */
export function getErrors(): LoggedError[] {
    return errors;
}

/** Clears the log (e.g. a "Dismiss all" action in the UI). */
export function clearErrors(): void {
    errors = [];
    listeners.forEach(l => l(errors));
}

/** Subscribes to log changes; returns an unsubscribe function. */
export function subscribeErrorLog(listener: (errors: LoggedError[]) => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/** Test-only reset so tests don't leak state into each other via this module's shared singleton
 *  log -- never called from application code. */
export function _resetErrorLogForTests(): void {
    errors = [];
    nextId = 1;
    listeners.clear();
}

/**
 * Wires `window.onerror`/`unhandledrejection` so an uncaught exception or a rejected promise
 * nobody explicitly caught is recorded here too, not just the errors this app already catches
 * and reports itself (database writes, etc.). Call once, before the app renders (see index.tsx).
 * Not unit-tested directly -- it's a thin side-effecting wrapper around browser-only globals this
 * repo's vitest config (environment: 'node', no jsdom) doesn't provide; `recordError` itself,
 * which is what it calls, is fully covered by tests/errorLog.test.ts.
 */
export function installGlobalErrorLogging(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('error', event => {
        recordError('uncaught exception', event.message || 'An unexpected error occurred.', event.error?.stack);
    });
    window.addEventListener('unhandledrejection', event => {
        const reason: any = event.reason;
        recordError('unhandled promise rejection', reason?.message || String(reason), reason?.stack);
    });
}
import React, { useEffect, useState } from 'react';
import Icon from '../icons/Icon';
import { useAssetStore } from '../../store/AssetStore';
import { getErrors, subscribeErrorLog, clearErrors, LoggedError } from '../../lib/errorLog';

/**
 * AUDIT fix D7 (Code Review and Change Report, Phase 3): "Weak observability (Low). Save
 * failures only show a banner or console log. Fix: error tracking, a failed-write queue view,
 * and retry visibility." This is that fix's whole UI surface -- a header button (mirrors the
 * existing notification bell in Header.tsx) that opens a dropdown with two sections:
 *   - "Unsaved changes" -- the live failed-write queue (AssetStore's failedWrites /
 *     retryFailedWrites, backed by SyncEngine in store/dbSync.ts). Each row is one record that
 *     could NOT be saved to the database, with a Retry button -- this is the "failed-write
 *     queue view, and retry visibility" half of the fix text.
 *   - "App errors" -- the shared in-app error log (lib/errorLog.ts), covering sync failures,
 *     sync conflicts, and any uncaught exception/unhandled promise rejection the app hits. This
 *     is the "error tracking" half -- see lib/errorLog.ts's own header comment for the scope
 *     note on why this is an in-app log rather than a third-party APM integration.
 *
 * The button only renders a red badge (and bothers rendering itself at all in a visually loud
 * way) when there's something to see -- an empty queue and an empty error log is the common
 * case, and this should stay invisible then, the same way the existing notification bell only
 * pings when there's something pending.
 */
const SyncIssuesPanel: React.FC = () => {
    const { failedWrites, retryFailedWrites } = useAssetStore();
    const [open, setOpen] = useState(false);
    const [errors, setErrors] = useState<LoggedError[]>(() => getErrors());
    const [retrying, setRetrying] = useState(false);

    useEffect(() => subscribeErrorLog(setErrors), []);

    const issueCount = failedWrites.length;

    const handleRetryAll = async () => {
        setRetrying(true);
        retryFailedWrites();
        // Give the user a moment of feedback -- the actual retry is async and will update
        // failedWrites via the SyncEngine callback whenever it resolves; this just debounces the
        // button itself so a slow connection doesn't look like nothing happened.
        setTimeout(() => setRetrying(false), 800);
    };

    if (issueCount === 0 && errors.length === 0) {
        // Nothing to show. A tiny, unobtrusive icon still lets a user find this panel (e.g. to
        // confirm the error log really is empty after a prior incident) without it competing for
        // attention the way the notification bell does.
        return (
            <div className="relative">
                <button
                    onClick={() => setOpen(o => !o)}
                    className="text-gray-400 hover:text-primary p-1.5"
                    title="Sync status: all changes saved"
                >
                    <Icon name="shield" className="w-5 h-5" />
                </button>
                {open && (
                    <div className="absolute right-0 mt-2 w-80 bg-card border border-border rounded-lg shadow-xl z-20 p-4 text-sm text-text-light">
                        All changes are saved, and there are no recent errors to show.
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className="relative">
            <button
                onClick={() => setOpen(o => !o)}
                className="relative text-amber-500 hover:text-amber-600 p-1.5"
                title={issueCount > 0 ? `${issueCount} change${issueCount === 1 ? '' : 's'} could not be saved` : 'Recent app errors'}
            >
                <Icon name="alertCircle" className="w-5 h-5" />
                {issueCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4">
                        <span className="relative inline-flex rounded-full h-4 w-4 bg-amber-500 text-white text-[10px] items-center justify-center font-semibold">
                            {issueCount > 9 ? '9+' : issueCount}
                        </span>
                    </span>
                )}
            </button>
            {open && (
                <div className="absolute right-0 mt-2 w-96 bg-card border border-border rounded-lg shadow-xl z-20 max-h-[32rem] overflow-y-auto">
                    <div className="p-3 font-semibold text-sm border-b border-border sticky top-0 bg-card flex items-center justify-between">
                        <span>Sync status</span>
                        <button onClick={() => setOpen(false)} className="text-gray-400 hover:text-gray-600">
                            <Icon name="close" className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="p-3 border-b border-border">
                        <div className="flex items-center justify-between mb-2">
                            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                                Unsaved changes {issueCount > 0 && `(${issueCount})`}
                            </p>
                            {issueCount > 0 && (
                                <button
                                    onClick={handleRetryAll}
                                    disabled={retrying}
                                    className="text-xs font-semibold text-primary hover:underline disabled:opacity-50"
                                >
                                    {retrying ? 'Retrying...' : 'Retry all'}
                                </button>
                            )}
                        </div>
                        {issueCount === 0 ? (
                            <p className="text-sm text-text-light">Nothing waiting to be retried.</p>
                        ) : (
                            <ul className="space-y-2">
                                {failedWrites.map(f => (
                                    <li key={f.key} className="rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium text-amber-900">{f.label}</p>
                                                <p className="text-xs text-amber-700 mt-0.5 break-words">{f.message}</p>
                                                <p className="text-[11px] text-amber-600 mt-1">
                                                    {f.attempts > 1 ? `Failed ${f.attempts} times` : 'Failed once'} -- last tried {new Date(f.failedAt).toLocaleTimeString()}
                                                </p>
                                            </div>
                                            <button
                                                onClick={() => retryFailedWrites([f.key])}
                                                className="shrink-0 text-xs font-semibold text-primary hover:underline"
                                            >
                                                Retry
                                            </button>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>

                    <div className="p-3">
                        <div className="flex items-center justify-between mb-2">
                            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Recent app errors</p>
                            {errors.length > 0 && (
                                <button onClick={() => clearErrors()} className="text-xs font-semibold text-slate-500 hover:underline">
                                    Clear
                                </button>
                            )}
                        </div>
                        {errors.length === 0 ? (
                            <p className="text-sm text-text-light">No recent errors.</p>
                        ) : (
                            <ul className="space-y-1.5">
                                {errors.slice(0, 20).map(e => (
                                    <li key={e.id} className="text-xs border-b border-border/60 pb-1.5 last:border-0">
                                        <span className="font-semibold text-slate-600">{e.context}</span>
                                        <span className="text-slate-400"> -- {new Date(e.at).toLocaleTimeString()}</span>
                                        <p className="text-slate-500 mt-0.5 break-words">{e.message}</p>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default SyncIssuesPanel;
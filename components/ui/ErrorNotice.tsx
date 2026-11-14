// Inline error panel for forms and modals: same structure as the error toast, but it stays in
// place next to the thing that failed instead of disappearing after a few seconds.
import React from 'react';
import { Icon } from '../icons/Icon';
import { describeProblem } from '../../lib/userMessage';

export const ProblemView: React.FC<{ message: string; onClose?: () => void; className?: string }> = ({ message, onClose, className = '' }) => {
    const p = describeProblem(message);
    return (
        <div role="alert" className={`flex gap-3 rounded-lg border border-red-200 bg-red-50 border-l-4 border-l-red-500 p-3 text-left ${className}`}>
            <Icon name="alert" className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-red-800">{p.title}</p>
                {p.detail && <p className="text-sm text-red-700 mt-0.5">{p.detail}</p>}
                {p.steps && p.steps.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5 text-sm text-red-700 list-disc pl-4">
                        {p.steps.map((s, i) => <li key={i}>{s}</li>)}
                    </ul>
                )}
            </div>
            {onClose && <button type="button" onClick={onClose} aria-label="Dismiss" className="text-red-400 hover:text-red-700 text-lg leading-none self-start">&times;</button>}
        </div>
    );
};

/** Renders nothing when there is no message. */
const ErrorNotice: React.FC<{ message?: string | null; onClose?: () => void; className?: string }> = ({ message, onClose, className }) =>
    message ? <ProblemView message={message} onClose={onClose} className={className} /> : null;

export default ErrorNotice;
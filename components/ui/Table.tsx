import React from 'react';

/** A consistent card-wrapped table shell reused across every list page. */
export const TableCard: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <div className={`bg-card rounded-xl shadow-sm overflow-hidden ${className}`}>
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">{children}</table>
    </div>
  </div>
);

export const THead: React.FC<{ columns: string[]; className?: string }> = ({ columns, className = '' }) => (
  <thead className={`bg-slate-50 border-b border-border text-xs text-text-light uppercase tracking-wide ${className}`}>
    <tr>
      {columns.map(col => (
        <th key={col} className="py-3 px-4 font-semibold whitespace-nowrap">{col}</th>
      ))}
    </tr>
  </thead>
);

export const Tr: React.FC<{ children: React.ReactNode; onClick?: () => void; className?: string }> = ({ children, onClick, className = '' }) => (
  <tr onClick={onClick} className={`border-b border-border last:border-0 hover:bg-slate-50 transition-colors ${onClick ? 'cursor-pointer' : ''} ${className}`}>
    {children}
  </tr>
);

export const Td: React.FC<{ children?: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <td className={`py-3 px-4 align-middle ${className}`}>{children}</td>
);

/** Simple toolbar row for a list page: title + count on the left, filters/actions on the right. */
export const ListToolbar: React.FC<{ title: string; count?: number; children?: React.ReactNode }> = ({ title, count, children }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
    <div className="flex items-baseline gap-2">
      <h2 className="text-xl font-bold text-text-main">{title}</h2>
      {typeof count === 'number' && <span className="text-sm text-text-light">({count})</span>}
    </div>
    <div className="flex flex-wrap items-center gap-2 min-w-0">{children}</div>
  </div>
);

export const SearchInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder?: string }> = ({ value, onChange, placeholder = 'Search...' }) => (
  <input
    value={value}
    onChange={e => onChange(e.target.value)}
    placeholder={placeholder}
    className="w-full sm:w-56 px-3 py-2 border border-border rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-primary outline-none transition bg-white"
  />
);

export const FilterSelect: React.FC<{ value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }> = ({ value, onChange, options }) => (
  <select value={value} onChange={e => onChange(e.target.value)} className="px-3 py-2 border border-border rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary outline-none">
    {options.map(o => (
      <option key={o.value} value={o.value}>{o.label}</option>
    ))}
  </select>
);

const PAGE_SIZE_OPTIONS = [25, 50, 100];

/** Page-size + prev/next control for a paginated list (AUDIT fix D2 -- see lib/pagination.ts for
 *  the full scope/disclosure). Rendered as its own bar directly under a TableCard; omitted
 *  entirely by pages whose list is small and bounded by nature. */
export const Pager: React.FC<{
  page: number;
  pageCount: number;
  pageSize: number;
  rangeLabel: string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}> = ({ page, pageCount, pageSize, rangeLabel, onPageChange, onPageSizeChange }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mt-2 px-4 py-2.5 border border-border rounded-xl bg-card text-sm">
    <span className="text-text-light text-xs">{rangeLabel}</span>
    <div className="flex items-center gap-2">
      <select
        value={pageSize}
        onChange={e => onPageSizeChange(Number(e.target.value))}
        className="px-2 py-1 border border-border rounded-lg text-xs bg-white focus:ring-2 focus:ring-primary outline-none"
      >
        {PAGE_SIZE_OPTIONS.map(n => <option key={n} value={n}>{n} / page</option>)}
      </select>
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        className="px-2.5 py-1 border border-border rounded-lg text-xs disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 transition-colors"
      >
        Prev
      </button>
      <span className="text-text-light text-xs whitespace-nowrap">Page {page} of {pageCount}</span>
      <button
        type="button"
        disabled={page >= pageCount}
        onClick={() => onPageChange(page + 1)}
        className="px-2.5 py-1 border border-border rounded-lg text-xs disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 transition-colors"
      >
        Next
      </button>
    </div>
  </div>
);
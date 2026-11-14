
export interface CsvColumn<T> {
    header: string;
    value: (row: T) => string | number | null | undefined;
}

const escapeCsvField = (value: string | number | null | undefined): string => {
    const s = value === null || value === undefined ? '' : String(value);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
};

export function rowsToCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
    const header = columns.map(c => escapeCsvField(c.header)).join(',');
    const lines = rows.map(row => columns.map(c => escapeCsvField(c.value(row))).join(','));
    return [header, ...lines].join('\r\n');
}


export function downloadCsv<T>(filename: string, rows: T[], columns: CsvColumn<T>[]): void {
    const csv = rowsToCsv(rows, columns);
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}
// Reads a date typed or exported by a person (CSV cells, Excel) into the ISO yyyy-mm-dd the
// database needs. Day-first for numeric dates (15-01-2023 = 15 January), as used in India.
// Returns null for anything that is not a real calendar date; never guesses.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const build = (y: number, m: number, d: number): string | null => {
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); // days in that month (handles leap years)
    if (d > last) return null;
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

export const parseFlexibleDate = (raw: string | undefined | null): string | null => {
    const v = (raw || '').trim().replace(/^"|"$/g, '');
    if (!v) return null;
    let m: RegExpExecArray | null;

    // 2023-01-15 (also 2023/01/15, 2023.01.15)
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v))) return build(+m[1], +m[2], +m[3]);

    // 15-01-2023, 15/01/2023, 15.01.2023, 15-01-23 (two-digit years are read as 20xx)
    if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(v))) {
        const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
        return build(year, +m[2], +m[1]);
    }

    // 15-Jan-2023, 15 January 2023
    if ((m = /^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]*(\d{4})$/.exec(v))) {
        const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
        return mon >= 0 ? build(+m[3], mon + 1, +m[1]) : null;
    }
    return null;
};
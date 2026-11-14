/** Formatting and date helpers shared across the asset module. */

export const formatCurrency = (value: number, compact = false): string => {
  if (value === undefined || value === null || Number.isNaN(value)) return '—';
  if (compact) {
    if (Math.abs(value) >= 10000000) return `₹${(value / 10000000).toFixed(2)} Cr`;
    if (Math.abs(value) >= 100000) return `₹${(value / 100000).toFixed(2)} L`;
    if (Math.abs(value) >= 1000) return `₹${(value / 1000).toFixed(1)} K`;
  }
  return `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
};

export const today = (): string => new Date().toISOString().split('T')[0];

export const nowStamp = (): string => new Date().toISOString().replace('T', ' ').substring(0, 16);

export const formatDate = (value?: string): string => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const daysBetween = (from: string, to: string): number =>
  Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000);

export const daysFromToday = (value?: string): number | null => {
  if (!value) return null;
  return daysBetween(today(), value);
};

export const addMonths = (value: string, months: number): string => {
  const date = new Date(value);
  date.setMonth(date.getMonth() + months);
  return date.toISOString().split('T')[0];
};

export const addDays = (value: string, days: number): string => {
  const date = new Date(value);
  date.setDate(date.getDate() + days);
  return date.toISOString().split('T')[0];
};

// AUDIT fix D8 (Code Review and Change Report, Phase 3): "Fixed financial-year rule (Low).
// fiscalYear assumes an April start. Fix: company-level fiscal calendar setting." fiscalYear
// used to hardcode month index 3 (April, 0-indexed) as every financial year's start -- correct
// for India's own fiscal year, which is what every existing caller in this app was written
// against, but wrong for a company that reports on a calendar year or any other start month.
// `startMonth` (1-12, 1 = January) is now a parameter instead of a hardcoded constant, defaulting
// to DEFAULT_FISCAL_YEAR_START_MONTH (= April) so every existing call site that doesn't pass one
// keeps computing EXACTLY the same FY label it always has -- this is purely additive.
//
// Scope note (disclosed): only the *computation* of which FY a date falls in changes with
// startMonth; the "YYYY-YY" label SHAPE itself (e.g. "2026-27") is unchanged even for a
// calendar-year company, where "2026-27" reads oddly for what is really just "2026". Changing
// the label format itself would ripple through every document-number series (lib/numbering.ts),
// every Budget record (types.ts's Budget.fiscalYear), and every report that parses this string
// back into a year with `.slice(0, 4)` -- a much larger, riskier change than this Low-priority,
// Effort-S finding calls for. A calendar-year company instead sees "2026-27" mean "the FY
// starting Jan 2026", which is self-consistent even if the label's suffix is vestigial for that
// configuration.
export const DEFAULT_FISCAL_YEAR_START_MONTH = 4;

/** True for a valid calendar month number (1-12). A corrupt/out-of-range setting (0, 13, 4.5,
 *  NaN, ...) falls back to DEFAULT_FISCAL_YEAR_START_MONTH wherever this is used, rather than
 *  being clamped to the nearest in-range month -- clamping 13 to 12 (December) would silently
 *  produce a DIFFERENT, equally arbitrary fiscal calendar instead of the one every caller
 *  actually intends as the safe fallback. */
export const isValidMonth = (month: number): boolean => Number.isInteger(month) && month >= 1 && month <= 12;

export const fiscalYear = (value: string = today(), startMonth: number = DEFAULT_FISCAL_YEAR_START_MONTH): string => {
  const date = new Date(value);
  const startMonthIndex = (isValidMonth(startMonth) ? startMonth : DEFAULT_FISCAL_YEAR_START_MONTH) - 1;
  const year = date.getMonth() >= startMonthIndex ? date.getFullYear() : date.getFullYear() - 1;
  return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
};

/**
 * Generates a RFC4122 v4 UUID. The `prefix` argument is accepted only for call-site
 * readability; ids must be real UUIDs so they can be stored in Supabase `uuid` columns.
 */
export const uid = (_prefix?: string): string => {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/**
 * Generates a random, unique temporary password for a newly created login (bulk user import,
 * admin-created account). Never reused across users and never a fixed string — see AUDIT fix
 * BUG-02, which replaced a hardcoded 'Password123!' default with this. The account this is
 * issued to must also be created with `must_change_password = true` (the default on
 * public.profiles as of supabase/12_force_password_reset.sql) so the temporary value is only
 * ever valid for the very first sign-in.
 */
export const generateTempPassword = (): string => {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  // Guarantee at least one of each character class so it always clears a typical complexity
  // policy, then fill the rest randomly from the full alphabet.
  const pick = (set: string, byte: number) => set[byte % set.length];
  const upper = pick('ABCDEFGHJKLMNPQRSTUVWXYZ', bytes[0]);
  const lower = pick('abcdefghijkmnopqrstuvwxyz', bytes[1]);
  const digit = pick('23456789', bytes[2]);
  const symbol = pick('!@#$%', bytes[3]);
  const rest = Array.from(bytes.slice(4), b => alphabet[b % alphabet.length]).join('');
  return `${upper}${lower}${digit}${symbol}${rest}`;
};

export const sum = <T,>(rows: T[], pick: (row: T) => number): number =>
  rows.reduce((total, row) => total + (pick(row) || 0), 0);

export const pct = (part: number, total: number): number => (total > 0 ? Math.round((part / total) * 100) : 0);
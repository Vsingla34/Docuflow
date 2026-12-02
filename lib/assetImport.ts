import { Asset, AssetCategory, AssetCondition, AssetStatus, Criticality, DepreciationRateRule } from '../types';
import { belowCapitalizationThreshold } from './capitalization';
import { defaultDepreciationFor, parseDepreciationCells } from './depreciationInput';
import { parseFlexibleDate } from './dateInput';
import { today } from './format';

/**
 * Asset import: read a CSV, check EVERY row, and report exactly what is wrong with each one --
 * before anything is saved. Nothing here touches the database; the import wizard shows the result
 * as a preview and only the rows with no errors are handed to the store.
 *
 * Unlike the old inline importer, a category/location/department that cannot be found is an
 * error (it used to silently fall back to the first one in the list, which put assets in the
 * wrong place without telling anyone), and there is no fuzzy "name contains" matching.
 */

export const IMPORT_HEADERS = ['AssetTag', 'Name', 'CategoryCode', 'LocationCode', 'DepartmentCode', 'PurchaseCost', 'PurchaseDate', 'DepreciationMethod', 'UsefulLifeYears', 'SalvagePct'] as const;
type ImportHeader = typeof IMPORT_HEADERS[number];

export const TEMPLATE_ROWS: string[][] = [
    ['AST-1001', 'MacBook Pro 16', 'CAT-LAPTOP', 'LOC-01', 'DEPT-IT', '120000', '2023-01-15', 'WDV', '3', '5'],
    ['', 'Office Chair', 'CAT-FURN', 'LOC-02', 'DEPT-HR', '8500', '20-05-2023', '', '', ''],
];

const escapeField = (value: string): string => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
export const toCsv = (rows: string[][]): string => rows.map(r => r.map(escapeField).join(',')).join('\r\n');
export const templateCsv = (): string => toCsv([[...IMPORT_HEADERS], ...TEMPLATE_ROWS]);

/** RFC-4180 style reader: quoted fields may hold commas, quotes ("") and line breaks; BOM and CRLF are fine. */
export const parseCsv = (input: string): string[][] => {
    const text = input.replace(/^﻿/, '');
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
            } else field += ch;
        } else if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(field); field = '';
            rows.push(row); row = [];
        } else field += ch;
    }
    if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
    // Blank lines (a lone empty cell, or only empty cells) carry no data.
    return rows.filter(r => r.some(c => c.trim() !== ''));
};

export interface ImportContext {
    categories: AssetCategory[];
    locations: { id: string; code: string; name: string }[];
    departments: { id: string; code: string; name: string }[];
    /** Tags already used by assets (and inventory) in this company. */
    existingTags: string[];
    depreciationRateRules?: DepreciationRateRule[];
}

export type ImportDraft = Omit<Asset, 'id' | 'history'>;

export interface ImportRow {
    /** Spreadsheet line number (header is line 1), so the person can find it in Excel. */
    line: number;
    cells: string[];
    errors: string[];
    warnings: string[];
    draft?: ImportDraft;
}

export interface ImportAnalysis {
    /** Set when the file as a whole cannot be read (no rows, missing columns). */
    fatal?: string;
    headers: string[];
    rows: ImportRow[];
    okCount: number;
    errorCount: number;
    warningCount: number;
}

const norm = (s: string | undefined) => (s || '').trim().toLowerCase();

/** Exact match on code, id or name -- never a partial one. */
const findMaster = <T extends { id: string; code: string; name: string }>(list: T[], key: string): T | undefined => {
    const k = norm(key);
    if (!k) return undefined;
    return list.find(x => norm(x.code) === k) || list.find(x => norm(x.id) === k) || list.find(x => norm(x.name) === k);
};

const parseMoney = (raw: string): number | null => {
    const cleaned = raw.replace(/[₹\s,]|rs\.?|inr/gi, '');
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
    return Number(cleaned);
};

export const analyseAssetImport = (text: string, ctx: ImportContext): ImportAnalysis => {
    const empty = (fatal: string, headers: string[] = []): ImportAnalysis => ({ fatal, headers, rows: [], okCount: 0, errorCount: 0, warningCount: 0 });
    const table = parseCsv(text);
    if (table.length === 0) return empty('The file is empty.');
    const headers = table[0].map(h => h.trim());
    const idx = (h: ImportHeader) => headers.findIndex(x => x.toLowerCase() === h.toLowerCase());
    const missing = (['Name', 'CategoryCode', 'LocationCode', 'DepartmentCode', 'PurchaseCost'] as ImportHeader[]).filter(h => idx(h) < 0);
    if (missing.length) return empty(`These columns are missing from the first row: ${missing.join(', ')}. Download the template to see the expected columns.`, headers);
    if (table.length === 1) return empty('The file has a header row but no assets under it.', headers);

    const col = (cells: string[], h: ImportHeader): string => { const i = idx(h); return i < 0 ? '' : (cells[i] ?? '').trim(); };
    const taken = new Set(ctx.existingTags.map(t => t.trim().toLowerCase()).filter(Boolean));
    const seenInFile = new Map<string, number>();

    const rows: ImportRow[] = table.slice(1).map((cells, n) => {
        const line = n + 2;
        const row: ImportRow = { line, cells, errors: [], warnings: [] };
        if (cells.length > headers.length && cells.slice(headers.length).some(c => c.trim())) {
            row.errors.push(`Has ${cells.length} values but the header has ${headers.length} columns. A text value with a comma in it needs to be wrapped in quotes.`);
            return row;
        }

        const name = col(cells, 'Name');
        if (!name) row.errors.push('Name is required.');

        const tag = col(cells, 'AssetTag');
        if (tag) {
            const key = tag.toLowerCase();
            if (taken.has(key)) row.errors.push(`Tag ${tag} is already used by an existing asset.`);
            else if (seenInFile.has(key)) row.errors.push(`Tag ${tag} appears twice in this file (first on line ${seenInFile.get(key)}).`);
            else seenInFile.set(key, line);
        } else {
            row.warnings.push('No tag given; the next number in your numbering series will be used.');
        }

        const lookup = <T extends { id: string; code: string; name: string }>(list: T[], key: string, label: string): T | undefined => {
            if (!key) { row.errors.push(`${label} is required.`); return undefined; }
            const hit = findMaster(list, key);
            if (!hit) row.errors.push(`${label} '${key}' was not found. Use the code or exact name from Masters.`);
            return hit;
        };
        const cat = lookup(ctx.categories, col(cells, 'CategoryCode'), 'Category');
        const loc = lookup(ctx.locations, col(cells, 'LocationCode'), 'Location');
        const dept = lookup(ctx.departments, col(cells, 'DepartmentCode'), 'Department');

        const costRaw = col(cells, 'PurchaseCost');
        let cost: number | null = null;
        if (!costRaw) row.errors.push('Purchase cost is required.');
        else {
            cost = parseMoney(costRaw);
            if (cost === null) row.errors.push(`Purchase cost '${costRaw}' is not a number. Use digits only, e.g. 120000.`);
            else if (cost < 0) row.errors.push('Purchase cost cannot be negative.');
            else if (cost === 0) row.warnings.push('Purchase cost is 0.');
            else if (cat) {
                const below = belowCapitalizationThreshold(cost, cat);
                if (below) row.errors.push(below.split(' -- ')[0] + '.');
            }
        }

        const dateRaw = col(cells, 'PurchaseDate');
        let purchaseIso = today();
        if (!dateRaw) row.warnings.push("No purchase date; today's date will be used.");
        else {
            const parsed = parseFlexibleDate(dateRaw);
            if (!parsed) row.errors.push(`Purchase date '${dateRaw}' is not a valid date. Use DD-MM-YYYY or YYYY-MM-DD.`);
            else {
                purchaseIso = parsed;
                if (parsed > today()) row.warnings.push('Purchase date is in the future.');
            }
        }

        let dep: { method: any; usefulLifeYears: number; salvageValuePct: number } | undefined;
        if (cat) {
            const d = defaultDepreciationFor(cat, ctx.depreciationRateRules);
            const parsed = parseDepreciationCells(
                { method: col(cells, 'DepreciationMethod'), life: col(cells, 'UsefulLifeYears'), salvage: col(cells, 'SalvagePct') },
                { method: d.method, usefulLifeYears: d.usefulLifeYears, salvageValuePct: d.salvageValuePct },
            );
            if (parsed.error) row.errors.push(parsed.error);
            else dep = parsed.value;
        }

        if (row.errors.length === 0 && cat && loc && dept && dep && cost !== null) {
            row.draft = {
                assetTag: tag,
                name,
                categoryId: cat.id,
                locationId: loc.id,
                departmentId: dept.id,
                purchaseCost: cost,
                purchaseDate: purchaseIso,
                capitalizedOn: purchaseIso,
                status: AssetStatus.InStore,
                condition: AssetCondition.New,
                criticality: Criticality.Low,
                serialNumber: '',
                usefulLifeYears: dep.usefulLifeYears,
                salvageValuePct: dep.salvageValuePct,
                depreciationMethod: dep.method,
            };
        }
        return row;
    });

    return {
        headers,
        rows,
        okCount: rows.filter(r => r.errors.length === 0).length,
        errorCount: rows.filter(r => r.errors.length > 0).length,
        warningCount: rows.filter(r => r.errors.length === 0 && r.warnings.length > 0).length,
    };
};

/** The rows that failed, in the original column layout plus Line and Problems, ready to fix and re-upload. */
export const errorRowsCsv = (analysis: ImportAnalysis): string => {
    const failed = analysis.rows.filter(r => r.errors.length > 0);
    const width = analysis.headers.length;
    return toCsv([
        [...analysis.headers, 'Line', 'Problems'],
        ...failed.map(r => [...Array.from({ length: width }, (_, i) => r.cells[i] ?? ''), String(r.line), r.errors.join(' | ')]),
    ]);
};

/** The drafts to import: valid rows only, in file order. */
export const validDrafts = (analysis: ImportAnalysis): ImportDraft[] =>
    analysis.rows.filter(r => r.errors.length === 0 && r.draft).map(r => r.draft as ImportDraft);
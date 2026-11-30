/**
 * Readers for codeburn's JSON output. Codeburn changes its JSON between
 * releases, so every caller reads it through these functions, which accept
 * the current shape (0.9.x) and the older one (0.8.x). All pure.
 */

/** Spend and usage for one period. */
export interface CodeburnSummary {
    readonly cost: number;
    readonly tokens?: number;
    readonly sessions?: number;
    readonly calls?: number;
}

/** One row of `codeburn models`. */
export interface CodeburnModelRow {
    readonly model: string;
    readonly provider: string;
    readonly tokens: number;
    readonly cost: number;
    readonly calls: number;
}

/** One row of the `summary` list in a `codeburn export -f json` file. */
export interface CodeburnExportPeriod extends CodeburnSummary {
    readonly period: string;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const firstNum = (...vs: unknown[]): number | undefined => vs.map(num).find((n) => n !== undefined);

/** Sum a token object (`{input, output, cacheRead, cacheWrite}`) or read a plain number / `{total}`. */
function tokenCount(v: unknown): number | undefined {
    if (num(v) !== undefined) return num(v);
    if (!isObj(v)) return undefined;
    if (num(v.total) !== undefined) return num(v.total);
    const parts = Object.values(v).map(num).filter((n): n is number => n !== undefined);
    return parts.length ? parts.reduce((a, b) => a + b, 0) : undefined;
}

/**
 * Read cost, tokens, sessions and calls from `report --format json`
 * (`overview.*`), `status --format json` (`today.*`) or the 0.8 shape
 * (`cost.total`, `tokens.total`, `sessions`). Undefined when none match.
 */
export function readSummary(json: unknown): CodeburnSummary | undefined {
    if (!isObj(json)) return undefined;
    const src = isObj(json.overview) ? json.overview : isObj(json.today) ? json.today : json;
    const cost = isObj(src.cost) ? num(src.cost.total) : firstNum(src.cost, src.netCost);
    if (cost === undefined) return undefined;
    return {
        cost,
        tokens: tokenCount(src.tokens),
        sessions: num(src.sessions),
        calls: firstNum(src.calls, src.apiCalls),
    };
}

/** Rows of `codeburn models --format json`: a bare list (0.9) or `{models: [...]}`. */
export function readModelRows(json: unknown): CodeburnModelRow[] {
    const rows = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.models) ? json.models : [];
    return rows.filter(isObj).map((r) => ({
        model: String(r.modelDisplayName ?? r.model ?? r.name ?? 'unknown'),
        provider: String(r.providerDisplayName ?? r.provider ?? '-'),
        tokens: firstNum(r.totalTokens, r.tokens) ?? 0,
        cost: firstNum(r.costUSD, r.cost, r.totalCost) ?? 0,
        calls: num(r.calls) ?? 0,
    }));
}

/** The Today / 7 Days / 30 Days rows of an export file. */
export function readExportPeriods(json: unknown): CodeburnExportPeriod[] {
    if (!isObj(json) || !Array.isArray(json.summary)) return [];
    return json.summary.filter(isObj).flatMap((row) => {
        const summary = readSummary(row);
        return summary && typeof row.period === 'string' ? [{ period: row.period, ...summary }] : [];
    });
}

/**
 * Period names codeburn accepts for `report -p`. Older names this extension
 * used (`7days`, `7d`, `30d`) are mapped so they keep working.
 */
export function normalizePeriod(period: string): string {
    const p = period.trim().toLowerCase();
    if (p === '7days' || p === '7d' || p === 'week') return 'week';
    if (p === '30d' || p === '30days') return '30days';
    return p;
}

/** `$1,234.56`. */
export function formatUsd(n: number): string {
    return `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** `1,234`, or `-` when unknown. */
export function formatCount(n: number | undefined): string {
    return n === undefined ? '-' : Math.round(n).toLocaleString('en-US');
}

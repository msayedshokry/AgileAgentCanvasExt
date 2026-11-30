// ─── Coverage numbers and their trend ───────────────────────────────────────
// How much of the project is implemented, tested and passing, from the
// traceability matrix (so the three always agree), plus a dated history so a
// team can see the trend: one entry per day in coverage-history.json in the
// artifacts folder, written by the matrix export and `aac coverage --record`.
// Pure: rows / history text in, numbers / text out.

import type { MatrixRow } from './matrix';

export interface Coverage {
  requirements: number;
  implemented: number;
  tested: number;
  passing: number;
}

export interface CoverageEntry extends Coverage {
  /** Day of the snapshot, YYYY-MM-DD. */
  date: string;
}

export const COVERAGE_HISTORY_FILE = 'coverage-history.json';
/** Entries kept: about a year of daily snapshots. */
const HISTORY_LIMIT = 366;

export function coverageOf(rows: readonly MatrixRow[]): Coverage {
  return {
    requirements: rows.length,
    implemented: rows.filter(r => r.epics.length > 0 || r.stories.length > 0).length,
    tested: rows.filter(r => r.tests.length > 0).length,
    passing: rows.filter(r => r.proven).length,
  };
}

export const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

export function describeCoverage(c: Coverage): string {
  return `${c.requirements} requirements · ${percent(c.implemented, c.requirements)}% implemented · `
    + `${percent(c.tested, c.requirements)}% with test cases · ${percent(c.passing, c.requirements)}% passing`;
}

const isEntry = (e: unknown): e is CoverageEntry => {
  const r = e as Record<string, unknown> | null;
  return !!r && typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date)
    && ['requirements', 'implemented', 'tested', 'passing'].every(k => typeof r[k] === 'number');
};

/** The history file's entries, oldest first; junk (or no file) reads as none. */
export function readCoverageHistory(text: string | undefined): CoverageEntry[] {
  if (!text) return [];
  try {
    const entries = (JSON.parse(text) as { entries?: unknown }).entries;
    return Array.isArray(entries) ? entries.filter(isEntry).sort((a, b) => a.date.localeCompare(b.date)) : [];
  } catch {
    return [];
  }
}

/** The history with today's numbers added (replacing an earlier snapshot of the same day). */
export function recordCoverage(history: readonly CoverageEntry[], c: Coverage, date: string): CoverageEntry[] {
  return [...history.filter(e => e.date !== date), { date, ...c }]
    .sort((a, b) => a.date.localeCompare(b.date)).slice(-HISTORY_LIMIT);
}

export function historyText(entries: readonly CoverageEntry[]): string {
  return JSON.stringify({ entries }, null, 2) + '\n';
}

/** The latest snapshot on or before a date (YYYY-MM-DD), to compare against. */
export function entryOn(history: readonly CoverageEntry[], date: string): CoverageEntry | undefined {
  return [...history].reverse().find(e => e.date <= date);
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** "Since 2026-11-01: implemented +3 (60% → 72%), …". */
export function describeChange(then: CoverageEntry, now: Coverage): string {
  const part = (label: string, key: keyof Coverage) =>
    `${label} ${signed(now[key] - then[key])} (${percent(then[key], then.requirements)}% → ${percent(now[key], now.requirements)}%)`;
  return `Since ${then.date}: requirements ${signed(now.requirements - then.requirements)}, `
    + `${part('implemented', 'implemented')}, ${part('with test cases', 'tested')}, ${part('passing', 'passing')}`;
}

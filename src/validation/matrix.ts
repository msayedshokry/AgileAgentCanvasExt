// ─── Traceability matrix ────────────────────────────────────────────────────
// One row per requirement: what implements it (epics, stories), what verifies
// it (test cases, with their latest result), what decides it (architecture
// decisions) and the code behind it (files of its stories and automated
// tests). Built from the same trace as `aac trace`, so the two never differ.
// Pure: project index + config → rows → Markdown / CSV / JSON.

import type { ProjectIndex } from './project-index';
import { traceElement } from './queries';
import { testPassed } from './project-index';
import { coverageOf, describeCoverage } from './coverage';
import { storyCoverage } from './line-coverage';
import type { ValidationConfig } from './config';

export interface MatrixRow {
  id: string;
  title: string;
  category: string;
  status: string;
  epics: string[];
  stories: string[];
  /** "TC-1 (passed)" */
  tests: string[];
  decisions: string[];
  files: string[];
  /** At least one of its test cases passed. */
  proven: boolean;
  /** Line coverage of its stories' code, % (only with lcov reports). */
  lineCoverage?: number;
}

export function buildMatrix(index: ProjectIndex, config: ValidationConfig = {}): MatrixRow[] {
  return [...index.requirements.values()].map(r => {
    const rows = (traceElement(index, r.id, config) ?? []).filter(row => row.direction === 'downstream');
    const of = (type: string) => rows.filter(row => row.type === type);
    return {
      id: r.id,
      title: String(r.data.title ?? ''),
      category: r.category,
      status: String(r.data.status ?? ''),
      epics: of('epic').map(row => row.id),
      stories: of('story').map(row => row.id),
      tests: of('test-case').map(row => {
        const status = index.testCases.get(row.id)?.quarantined === true ? `${row.status || 'no result'}, quarantined` : row.status;
        return status ? `${row.id} (${status})` : row.id;
      }),
      decisions: of('decision').map(row => row.id),
      files: of('file').map(row => row.id),
      ...lineCoverageOf(index, of('story').map(row => row.id), config),
      proven: of('test-case').some(row => { const tc = index.testCases.get(row.id); return !!tc && testPassed(tc); }),
    };
  });
}

function lineCoverageOf(index: ProjectIndex, storyIds: readonly string[], config: ValidationConfig): { lineCoverage?: number } {
  let found = 0, hit = 0;
  for (const id of storyIds) {
    const c = storyCoverage(index, id, config);
    if (c) { found += c.found; hit += c.hit; }
  }
  return found ? { lineCoverage: Math.round((hit / found) * 100) } : {};
}

const COLUMNS: Array<[keyof MatrixRow, string]> = [
  ['id', 'Requirement'], ['title', 'Title'], ['category', 'Category'], ['status', 'Status'],
  ['epics', 'Epics'], ['stories', 'Stories'], ['tests', 'Test cases'], ['decisions', 'Decisions'], ['files', 'Files'],
];

/** The columns: line coverage only when lcov reports gave any. */
function columnsFor(rows: readonly MatrixRow[]): Array<[keyof MatrixRow, string]> {
  return rows.some(r => r.lineCoverage !== undefined) ? [...COLUMNS, ['lineCoverage', 'Line coverage %']] : COLUMNS;
}

type CellValue = string | string[] | boolean | number | undefined;
const cell = (v: CellValue) => (Array.isArray(v) ? v.join(', ') : v === undefined ? '' : String(v));

/** Markdown: a gap (no stories, no tests) shows as a dash so it stands out. */
export function matrixToMarkdown(rows: readonly MatrixRow[]): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const columns = columnsFor(rows);
  const head = `| ${columns.map(([, label]) => label).join(' | ')} |`;
  const rule = `| ${columns.map(() => '---').join(' | ')} |`;
  const body = rows.map(r => `| ${columns.map(([key]) => esc(cell(r[key])) || '—').join(' | ')} |`);
  const summary = describeCoverage(coverageOf(rows));
  return ['# Traceability matrix', '', summary, '', head, rule, ...body, ''].join('\n');
}

/** CSV (RFC 4180): quoted when needed; lists joined with "; ". */
export function matrixToCsv(rows: readonly MatrixRow[]): string {
  // A cell starting with = + - @ would run as a formula in a spreadsheet: make it text.
  const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
  const quote = (raw: string) => {
    const s = safe(raw);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const value = (v: CellValue) => quote(Array.isArray(v) ? v.join('; ') : v === undefined ? '' : String(v));
  const columns = columnsFor(rows);
  return [columns.map(([, label]) => label).join(','), ...rows.map(r => columns.map(([key]) => value(r[key])).join(','))].join('\r\n') + '\r\n';
}

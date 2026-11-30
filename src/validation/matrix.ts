// ─── Traceability matrix ────────────────────────────────────────────────────
// One row per requirement: what implements it (epics, stories), what verifies
// it (test cases, with their latest result), what decides it (architecture
// decisions) and the code behind it (files of its stories and automated
// tests). Built from the same trace as `aac trace`, so the two never differ.
// Pure: project index + config → rows → Markdown / CSV / JSON.

import type { ProjectIndex } from './project-index';
import { traceElement } from './queries';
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
      tests: of('test-case').map(row => (row.status ? `${row.id} (${row.status})` : row.id)),
      decisions: of('decision').map(row => row.id),
      files: of('file').map(row => row.id),
    };
  });
}

const COLUMNS: Array<[keyof MatrixRow, string]> = [
  ['id', 'Requirement'], ['title', 'Title'], ['category', 'Category'], ['status', 'Status'],
  ['epics', 'Epics'], ['stories', 'Stories'], ['tests', 'Test cases'], ['decisions', 'Decisions'], ['files', 'Files'],
];

const cell = (v: string | string[]) => (Array.isArray(v) ? v.join(', ') : v);

/** Markdown: a gap (no stories, no tests) shows as a dash so it stands out. */
export function matrixToMarkdown(rows: readonly MatrixRow[]): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const head = `| ${COLUMNS.map(([, label]) => label).join(' | ')} |`;
  const rule = `| ${COLUMNS.map(() => '---').join(' | ')} |`;
  const body = rows.map(r => `| ${COLUMNS.map(([key]) => esc(cell(r[key])) || '—').join(' | ')} |`);
  const untested = rows.filter(r => r.tests.length === 0).length;
  const unimplemented = rows.filter(r => r.stories.length === 0 && r.epics.length === 0).length;
  const summary = `${rows.length} requirements · ${unimplemented} not implemented · ${untested} without test cases`;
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
  const value = (v: string | string[]) => quote(Array.isArray(v) ? v.join('; ') : v);
  return [COLUMNS.map(([, label]) => label).join(','), ...rows.map(r => COLUMNS.map(([key]) => value(r[key])).join(','))].join('\r\n') + '\r\n';
}

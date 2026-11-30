// ─── Test results from real runs (JUnit XML) ────────────────────────────────
// Most runners write JUnit XML (vitest, jest, pytest, JUnit, cucumber, go
// test via go-junit-report…). A result belongs to a test case when the test
// case's id appears in the result's name or class name, e.g. a test called
// "TC-12 refunds a paid order" or a suite "1.1-ACC-001". Pure: text in,
// statuses out; reading files and saving artifacts is the caller's job.

import * as path from 'path';
import type { BmadArtifacts, TestCase, TestRun } from '../types';
import { workspaceRelative } from './config';
import { buildProjectIndex } from './project-index';
import { passHashes, readVerifiedAgainst } from './suspect-links';

export type RunOutcome = 'passed' | 'failed' | 'skipped';

export interface TestRunResult {
  name: string;
  classname: string;
  outcome: RunOutcome;
  /** The test's source file, when the report says (a `file` attribute, or a class name that is a path). */
  file?: string;
}

/** A class name that is a source path (vitest, jest and others use the file as the suite name). */
const SOURCE_PATH = /^[^\s<>"|?*]+[\\/][^\s<>"|?*]*\.(ts|tsx|js|jsx|mjs|cjs|py|go|rb|java|kt|cs|php|rs|swift|feature)$/i;

function testFile(fileAttr: string, classname: string): string | undefined {
  const candidate = fileAttr.trim() || (SOURCE_PATH.test(classname.trim()) ? classname.trim() : '');
  return candidate ? candidate.replace(/\\/g, '/').replace(/^\.\//, '') : undefined;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(parseInt(e.slice(1), 10));
    return ENTITIES[e];
  });
}

function attribute(attrs: string, name: string): string {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? decode(m[2] ?? m[3] ?? '') : '';
}

/** Every <testcase> in a JUnit XML report. Unknown markup is ignored. */
export function parseJUnit(xml: string): TestRunResult[] {
  const out: TestRunResult[] = [];
  const text = xml.replace(/<!--[\s\S]*?-->/g, '');
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase\s*>)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const attrs = m[1];
    const body = m[3] ?? '';
    const outcome: RunOutcome = /<(failure|error)\b/.test(body) ? 'failed' : /<skipped\b/.test(body) ? 'skipped' : 'passed';
    const classname = attribute(attrs, 'classname');
    const file = testFile(attribute(attrs, 'file'), classname);
    out.push({ name: attribute(attrs, 'name'), classname, outcome, ...(file ? { file } : {}) });
  }
  return out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `id` appears in `text` as a whole token (not inside a longer id). */
export function mentionsId(text: string, id: string): boolean {
  return !!id && idPattern(id).test(text);
}

/** A matcher for `id` as a whole token (not inside a longer id). */
function idPattern(id: string): RegExp {
  return new RegExp(`(^|[^A-Za-z0-9._-])${escapeRegExp(id)}($|[^A-Za-z0-9_-]|\\.(?![A-Za-z0-9]))`);
}

export interface ResultMatch {
  /** Test case id → its outcome in this run (failed wins over passed; skipped-only is left out). */
  statuses: Map<string, 'passed' | 'failed'>;
  /** Results that name no test case. */
  unmatched: number;
  /** Test case id → the source files of the tests that ran it (when the report names them). */
  files: Map<string, string[]>;
}

export function matchResults(testCases: readonly Readonly<TestCase>[], results: readonly TestRunResult[]): ResultMatch {
  const statuses = new Map<string, 'passed' | 'failed'>();
  const files = new Map<string, string[]>();
  let unmatched = 0;
  const patterns = testCases.filter(tc => tc.id).map(tc => ({ id: tc.id, re: idPattern(tc.id) })); // compiled once
  for (const r of results) {
    const haystack = `${r.classname} ${r.name}`;
    const hits = patterns.filter(p => p.re.test(haystack));
    if (!hits.length) { unmatched++; continue; }
    for (const { id } of hits) {
      if (r.file && !(files.get(id) ?? []).includes(r.file)) files.set(id, [...(files.get(id) ?? []), r.file]);
    }
    if (r.outcome === 'skipped') continue;
    for (const { id } of hits) {
      if (statuses.get(id) === 'failed') continue;
      statuses.set(id, r.outcome);
    }
  }
  return { statuses, unmatched, files };
}

/**
 * A report's test file as the project stores it: relative to the project root
 * ("tests/a.spec.ts"), never a machine's absolute path. Null for a file
 * outside the project.
 */
export function projectTestFile(file: string, root?: string): string | null {
  const unified = file.replace(/\\/g, '/');
  if (/^([a-zA-Z]:)?\//.test(unified)) {
    if (!root) return null;
    const rel = path.relative(root, file).replace(/\\/g, '/');
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null;
  }
  return workspaceRelative(unified);
}

/**
 * The test case's automated test files after a run: the files this run named
 * (project-relative), or what it had when the run named none. A run replaces
 * the list, so renamed or deleted tests drop out.
 */
export function mergeAutomatedIn(existing: unknown, found: readonly string[] | undefined, root?: string): string[] | undefined {
  const fresh = [...new Set((found ?? []).map(f => projectTestFile(f, root)).filter((f): f is string => !!f))];
  if (fresh.length) return fresh;
  const had = Array.isArray(existing) ? existing.filter((f): f is string => typeof f === 'string') : [];
  return had.length ? had : undefined;
}

/** Runs kept per test case. */
export const RUN_HISTORY_LIMIT = 10;

/** A test case's recorded runs, tolerant of junk (hand-edited files). */
export function readRunHistory(v: unknown): TestRun[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((r): TestRun[] => {
    const rec = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    if ((rec.status !== 'passed' && rec.status !== 'failed') || typeof rec.at !== 'string') return [];
    const evidence = Array.isArray(rec.evidence) ? rec.evidence.filter((e): e is string => typeof e === 'string') : [];
    return [{
      status: rec.status, at: rec.at,
      ...(rec.manual === true ? { manual: true } : {}),
      ...(typeof rec.by === 'string' ? { by: rec.by } : {}),
      ...(typeof rec.note === 'string' ? { note: rec.note } : {}),
      ...(evidence.length ? { evidence } : {}),
    }];
  });
}

export type ResultChanges = {
  status: 'passed' | 'failed'; lastRunAt: string; runHistory: TestRun[];
  verifiedAgainst?: Record<string, string>;
};

/**
 * What one run's result changes on a test case: its status, when it last
 * ran, and its run history. A pass also records the text it passed against
 * (`hashes`, see suspect-links.ts), so a later edit to it shows as suspect.
 */
export function resultChanges(
  testCase: unknown, status: 'passed' | 'failed', ranAt: string, hashes?: Record<string, string>,
  details: Omit<TestRun, 'status' | 'at'> = {},
): ResultChanges {
  const tc = testCase as { runHistory?: unknown; verifiedAgainst?: unknown } | undefined;
  // The same run imported again replaces its entry instead of adding one.
  const history = readRunHistory(tc?.runHistory).filter(r => r.at !== ranAt);
  const base = { status, lastRunAt: ranAt, runHistory: [...history, { status, at: ranAt, ...details }].slice(-RUN_HISTORY_LIMIT) };
  if (status !== 'passed' || !hashes || !Object.keys(hashes).length) return base;
  // Only targets not yet recorded: a pass proves the test still passes, not that it still fits
  // reworded text, so replacing a recorded hash is left to a person (suspect-link's quick fix).
  return { ...base, verifiedAgainst: { ...hashes, ...readVerifiedAgainst(tc?.verifiedAgainst) } };
}

/** The project with these results applied to its test cases (new objects; for read-only use, e.g. the CLI). */
export function withResults(
  state: Readonly<BmadArtifacts>, statuses: ReadonlyMap<string, 'passed' | 'failed'>, files: ReadonlyMap<string, string[]> = new Map(),
  ranAt: string = new Date().toISOString(), root?: string,
): BmadArtifacts {
  const index = buildProjectIndex(state);
  const testCases = (state.testCases ?? []).map(tc => {
    if (!statuses.has(tc.id) && !files.has(tc.id)) return tc;
    const automatedIn = mergeAutomatedIn(tc.automatedIn, files.get(tc.id), root);
    // A result from this run is as fresh as the run: the same as an import in VS Code.
    const result = statuses.has(tc.id) ? resultChanges(tc, statuses.get(tc.id)!, ranAt, passHashes(index, tc)) : {};
    return { ...tc, ...result, ...(automatedIn ? { automatedIn } : {}) };
  });
  return { ...state, testCases } as BmadArtifacts;
}

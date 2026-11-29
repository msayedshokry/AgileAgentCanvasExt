// ─── Test results from real runs (JUnit XML) ────────────────────────────────
// Most runners write JUnit XML (vitest, jest, pytest, JUnit, cucumber, go
// test via go-junit-report…). A result belongs to a test case when the test
// case's id appears in the result's name or class name, e.g. a test called
// "TC-12 refunds a paid order" or a suite "1.1-ACC-001". Pure: text in,
// statuses out; reading files and saving artifacts is the caller's job.

import type { BmadArtifacts, TestCase } from '../types';

export type RunOutcome = 'passed' | 'failed' | 'skipped';

export interface TestRunResult {
  name: string;
  classname: string;
  outcome: RunOutcome;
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
    out.push({ name: attribute(attrs, 'name'), classname: attribute(attrs, 'classname'), outcome });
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
}

export function matchResults(testCases: readonly Readonly<TestCase>[], results: readonly TestRunResult[]): ResultMatch {
  const statuses = new Map<string, 'passed' | 'failed'>();
  let unmatched = 0;
  const patterns = testCases.filter(tc => tc.id).map(tc => ({ id: tc.id, re: idPattern(tc.id) })); // compiled once
  for (const r of results) {
    const haystack = `${r.classname} ${r.name}`;
    const hits = patterns.filter(p => p.re.test(haystack));
    if (!hits.length) { unmatched++; continue; }
    if (r.outcome === 'skipped') continue;
    for (const { id } of hits) {
      if (statuses.get(id) === 'failed') continue;
      statuses.set(id, r.outcome);
    }
  }
  return { statuses, unmatched };
}

/** The project with these results applied to its test cases (new objects; for read-only use, e.g. the CLI). */
export function withResults(state: Readonly<BmadArtifacts>, statuses: ReadonlyMap<string, 'passed' | 'failed'>): BmadArtifacts {
  const testCases = (state.testCases ?? []).map(tc => (statuses.has(tc.id) ? { ...tc, status: statuses.get(tc.id)! } : tc));
  return { ...state, testCases } as BmadArtifacts;
}

// ─── Unit tests: coverage numbers and trend ─────────────────────────────────

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { coverageOf, describeChange, describeCoverage, entryOn, historyText, readCoverageHistory, recordCoverage } from './coverage';
import type { MatrixRow } from './matrix';
import { runCli } from '../cli/aac-cli';
import type { BmadArtifacts } from '../types';

const row = (over: Partial<MatrixRow>): MatrixRow =>
  ({ id: 'FR', title: '', category: 'functional', status: '', epics: [], stories: [], tests: [], decisions: [], files: [], proven: false, ...over });

describe('coverageOf', () => {
  it('counts implemented, tested and passing requirements', () => {
    const c = coverageOf([
      row({ stories: ['S-1'], tests: ['TC-1 (passed)'], proven: true }),
      row({ epics: ['E-1'], tests: ['TC-2 (draft)'] }),
      row({}),
      row({ stories: ['S-2'] }),
    ]);
    expect(c).toEqual({ requirements: 4, implemented: 3, tested: 2, passing: 1 });
    expect(describeCoverage(c)).toBe('4 requirements · 75% implemented · 50% with test cases · 25% passing');
    expect(describeCoverage(coverageOf([]))).toBe('0 requirements · 0% implemented · 0% with test cases · 0% passing');
  });
});

describe('coverage history', () => {
  const c1 = { requirements: 10, implemented: 5, tested: 4, passing: 2 };
  const c2 = { requirements: 11, implemented: 8, tested: 6, passing: 6 };

  it('keeps one snapshot per day, oldest first, and survives junk', () => {
    let h = recordCoverage([], c1, '2026-11-02');
    h = recordCoverage(h, c2, '2026-11-01');
    h = recordCoverage(h, c2, '2026-11-02');
    expect(h.map(e => `${e.date} ${e.passing}`)).toEqual(['2026-11-01 6', '2026-11-02 6']);
    expect(readCoverageHistory(historyText(h))).toEqual(h);
    expect(readCoverageHistory('{ nope')).toEqual([]);
    expect(readCoverageHistory(JSON.stringify({ entries: [{ date: 'x' }, { date: '2026-11-03', ...c1 }] }))).toHaveLength(1);
  });

  it('compares with the snapshot on or before a date', () => {
    const h = [{ date: '2026-11-01', ...c1 }, { date: '2026-11-10', ...c2 }];
    expect(entryOn(h, '2026-11-05')?.date).toBe('2026-11-01');
    expect(entryOn(h, '2026-10-01')).toBeUndefined();
    expect(describeChange(h[0], c2)).toBe(
      'Since 2026-11-01: requirements +1, implemented +3 (50% → 73%), with test cases +2 (40% → 55%), passing +4 (20% → 55%)');
  });
});

describe('aac coverage', () => {
  it('prints the numbers, records a snapshot, and compares with an earlier one', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-coverage-'));
    try {
      const folder = path.join(dir, '.ctx');
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, 'coverage-history.json'), historyText([{ date: '2026-01-01', requirements: 1, implemented: 0, tested: 0, passing: 0 }]));
      const state = {
        requirements: { functional: [{ id: 'FR-1', title: 'A' }], nonFunctional: [], additional: [] },
        epics: [{ id: 'EPIC-1', title: 'E', functionalRequirements: ['FR-1'], stories: [] }],
        testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }],
      } as unknown as BmadArtifacts;
      const out: string[] = [];
      const io = { stdout: (s: string) => out.push(s), stderr: (s: string) => out.push(s) };
      expect(await runCli(['coverage', '--folder', folder, '--record', '--compare', '2026-06-01'], io, async () => state, dir)).toBe(0);
      expect(out.join('')).toContain('1 requirements · 100% implemented · 100% with test cases · 100% passing');
      expect(out.join('')).toContain('Since 2026-01-01: requirements 0, implemented +1 (0% → 100%)');
      expect(readCoverageHistory(fs.readFileSync(path.join(folder, 'coverage-history.json'), 'utf8'))).toHaveLength(2);
      expect(await runCli(['coverage', '--folder', folder, '--compare', 'last week'], io, async () => state, dir)).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

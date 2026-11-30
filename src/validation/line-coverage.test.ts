// ─── Unit tests: line coverage per story ────────────────────────────────────

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { mergeCoverage, parseLcov, storyCoverage } from './line-coverage';
import { validateProject } from './validate';
import { buildMatrix, matrixToMarkdown } from './matrix';
import { runCli } from '../cli/aac-cli';

const LCOV = [
  'TN:', 'SF:src/order.ts', 'DA:1,1', 'DA:2,0', 'LF:10', 'LH:6', 'end_of_record',
  'SF:src/cart.ts', 'DA:1,1', 'DA:2,1', 'DA:3,0', 'DA:4,0', 'end_of_record',
  'SF:/elsewhere/lib.ts', 'LF:5', 'LH:5', 'end_of_record',
].join('\n');

const state = {
  projectName: 'T', currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'Order' }], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', functionalRequirements: ['FR-1'], stories: [
    { id: 'S-1.1', title: 'Place order', status: 'done', requirementRefs: ['FR-1'], devAgentRecord: { filesModified: ['src/order.ts', 'src/cart.ts', 'README.md'] } },
  ] }],
  testCases: [],
} as unknown as BmadArtifacts;

describe('line coverage', () => {
  it('reads lcov (LF/LH when given, else DA lines) and drops files outside the project', () => {
    const map = parseLcov(LCOV, '/repo');
    expect([...map.entries()]).toEqual([['src/order.ts', { found: 10, hit: 6 }], ['src/cart.ts', { found: 4, hit: 2 }]]);
  });

  it('keeps the better reading of a file found in two reports', () => {
    const a = parseLcov('SF:src/order.ts\nLF:10\nLH:2\nend_of_record');
    const b = parseLcov('SF:src/order.ts\nLF:10\nLH:9\nend_of_record');
    expect(mergeCoverage([a, b]).get('src/order.ts')).toEqual({ found: 10, hit: 9 });
  });

  it("sums a story's known code files, and the rule flags a done story below the threshold (only when on)", () => {
    const lineCoverage = parseLcov(LCOV);
    const index = buildProjectIndex(state);
    expect(storyCoverage(index, 'S-1.1', { lineCoverage })).toEqual({ found: 14, hit: 8, files: 2, pct: 57 });
    expect(storyCoverage(index, 'S-1.1', {})).toBeUndefined();
    const rule = (config: object) => validateProject(state, { lineCoverage, ...config }).findings.filter(f => f.ruleId === 'uncovered-story-code').map(f => f.message);
    expect(rule({})).toEqual([]); // off by default
    expect(rule({ rules: { 'uncovered-story-code': 'warning' } })).toEqual(['Its tests cover 57% of the lines in its 2 code files (below 80%)']);
    expect(rule({ rules: { 'uncovered-story-code': 'warning' }, coverageThreshold: 50 })).toEqual([]);
  });

  it('adds a line coverage column to the matrix only when reports exist', () => {
    const index = buildProjectIndex(state);
    expect(matrixToMarkdown(buildMatrix(index, {}))).not.toContain('Line coverage');
    const md = matrixToMarkdown(buildMatrix(index, { lineCoverage: parseLcov(LCOV) }));
    expect(md).toContain('| Line coverage % |');
    expect(md).toMatch(/\| FR-1 [^\n]*\| 57 \|/);
  });

  it('aac validate --coverage reads lcov reports', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-lcov-'));
    try {
      fs.writeFileSync(path.join(dir, 'lcov.info'), LCOV);
      fs.mkdirSync(path.join(dir, '.ctx'));
      const out: string[] = [];
      const io = { stdout: (s: string) => out.push(s), stderr: (s: string) => out.push(s) };
      await runCli(['matrix', '--folder', path.join(dir, '.ctx'), '--coverage', 'lcov.info'], io, async () => state, dir);
      expect(out.join('')).toContain('Line coverage %');
      expect(await runCli(['matrix', '--folder', path.join(dir, '.ctx'), '--coverage', 'missing.info'], io, async () => state, dir)).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

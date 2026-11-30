// ─── Unit tests: run history and flaky test cases ───────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { validateProject } from './validate';
import { buildProjectIndex } from './project-index';
import { nextUp } from './next-up';
import { readRunHistory, resultChanges, RUN_HISTORY_LIMIT } from './test-results';
import { planFix } from './fix-plans';

const runs = (statuses: string) => [...statuses].map((s, i) => ({ status: s === 'p' ? 'passed' : 'failed', at: `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00Z` }));

function project(history: unknown): BmadArtifacts {
  return {
    projectName: 'T', currentStep: 'vision',
    requirements: { functional: [{ id: 'FR-1', title: 'A' }], nonFunctional: [], additional: [] },
    epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
      { id: 'S-1.1', title: 'S', status: 'in-progress', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'] },
    ] }],
    testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'], runHistory: history }],
  } as unknown as BmadArtifacts;
}

const flaky = (s: BmadArtifacts) => validateProject(s, {}).findings.filter(f => f.ruleId === 'flaky-test-case').map(f => f.message);

describe('run history', () => {
  it('appends each run and keeps only the latest ones', () => {
    const tc = { runHistory: runs('p'.repeat(RUN_HISTORY_LIMIT)) };
    const next = resultChanges(tc, 'failed', '2026-11-30T00:00:00Z');
    expect(next.runHistory).toHaveLength(RUN_HISTORY_LIMIT);
    expect(next.runHistory.at(-1)).toEqual({ status: 'failed', at: '2026-11-30T00:00:00Z' });
    expect(next).toMatchObject({ status: 'failed', lastRunAt: '2026-11-30T00:00:00Z' });
    expect(resultChanges(undefined, 'passed', 'x').runHistory).toEqual([{ status: 'passed', at: 'x' }]);
  });

  it('ignores junk entries', () => {
    expect(readRunHistory([{ status: 'passed', at: 'x' }, { status: 'skipped', at: 'y' }, null, 'p'])).toEqual([{ status: 'passed', at: 'x' }]);
    expect(readRunHistory('nope')).toEqual([]);
  });
});

describe('flaky-test-case', () => {
  it('flags a test that passed and failed within its last five runs', () => {
    expect(flaky(project(runs('pppfp')))).toEqual(['Flaky: passed 4 and failed 1 of its last 5 runs']);
  });

  it('ignores one flip (a break or a fix) and a re-import of the same run', () => {
    expect(flaky(project(runs('ffpp')))).toEqual([]);
    expect(flaky(project(runs('ppf')))).toEqual([]);
    const again = resultChanges({ runHistory: runs('pf') }, 'failed', runs('pf')[1].at);
    expect(again.runHistory).toEqual(runs('pf'));
  });

  it('leaves steady tests alone, and forgets failures older than the last five runs', () => {
    expect(flaky(project(runs('ppppp')))).toEqual([]);
    expect(flaky(project(runs('fffff')))).toEqual([]);
    expect(flaky(project(runs('fppppp')))).toEqual([]);
    expect(flaky(project(undefined))).toEqual([]);
  });

  it('asks a developer to fix the flaky test, right after failures', () => {
    const rows = nextUp(buildProjectIndex(project(runs('pfp'))), { config: {}, role: 'dev' });
    expect(rows.map(r => `${r.rank} ${r.gap} ${r.id}`)).toContain('2 fix the flaky test TC-1');
  });
});

describe('quarantine', () => {
  const quarantined = (status: string) => {
    const s = project(runs('pfp')) as unknown as { testCases: Array<Record<string, unknown>> };
    s.testCases[0] = { ...s.testCases[0], status, quarantined: true };
    return s as unknown as BmadArtifacts;
  };
  const ids = (s: BmadArtifacts) => validateProject(s, {}).findings.map(f => `${f.ruleId}:${f.artifactId}`);

  it("counts a quarantined test's result neither as proof nor as a failure, and keeps it visible", () => {
    expect(ids(quarantined('passed'))).toEqual(expect.arrayContaining(['unproven-requirement:FR-1', 'quarantined-test-case:TC-1']));
    expect(ids(quarantined('failed'))).not.toContain('failing-test-case:TC-1');
    expect(ids(quarantined('failed'))).not.toContain('flaky-test-case:TC-1');
    const rows = nextUp(buildProjectIndex(quarantined('passed')), { config: {}, role: 'dev' });
    expect(rows.map(r => `${r.gap} ${r.id}`)).toContain('fix the quarantined test TC-1');
  });

  it('is offered as the fix for a flaky test, and released by the fix for a quarantined one', () => {
    const ctx = { artifact: () => ({ id: 'TC-1' }), decisions: () => [] };
    const f = (ruleId: string) => validateProject(ruleId === 'flaky-test-case' ? project(runs('pfp')) : quarantined('passed'), {})
      .findings.find(x => x.ruleId === ruleId)!;
    expect(planFix(f('flaky-test-case'), ctx)).toMatchObject({ title: 'Quarantine TC-1 until it is fixed', update: { metadata: { quarantined: true } } });
    expect(planFix(f('quarantined-test-case'), ctx)).toMatchObject({ title: 'Take TC-1 out of quarantine', update: { metadata: { quarantined: false } } });
  });
});

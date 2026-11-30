// ─── Unit tests: code links from dev records and git commits ────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { validateProject } from './validate';
import { traceElement } from './queries';
import { GIT_LOG_ARGS, parseGitLog, storiesForFile, storyCodeFiles } from './code-links';
import type { CommitInfo } from './code-links';
import { nextUp } from './next-up';

const R = '\x1e';
const F = '\x1f';

const state = {
  projectName: 'T', currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'Order' }], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
    { id: 'S-1.1', title: 'Place order', status: 'done', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'],
      devAgentRecord: { filesModified: ['src/order.ts'] } },
    { id: 'S-1.2', title: 'Refund', status: 'done', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'] },
    { id: 'S-1.12', title: 'Other', status: 'draft', acceptanceCriteria: [{ id: 'AC-1' }] },
  ] }],
  testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }],
} as unknown as BmadArtifacts;

const commits: CommitInfo[] = [
  { sha: 'aaaaaaa1111', message: 'S-1.2: refunds\n\nRefs S-1.2', files: ['src/refund.ts', 'src/order.ts'] },
  { sha: 'bbbbbbb2222', message: 'chore: S-1.12 tidy', files: ['src/other.ts'] },
];

describe('parseGitLog', () => {
  it('reads sha, full message and files from the format GIT_LOG_ARGS asks for', () => {
    expect(GIT_LOG_ARGS.join(' ')).toContain('--name-only');
    const text = `${R}abc${F}2026-11-30T10:00:00+01:00${F}S-1.2: refunds\n\nbody${F}\nsrc/a.ts\nsrc/b.ts\n\n${R}def${F}${F}empty${F}\n`;
    expect(parseGitLog(text)).toEqual([
      { sha: 'abc', date: '2026-11-30T10:00:00+01:00', message: 'S-1.2: refunds\n\nbody', files: ['src/a.ts', 'src/b.ts'] },
      { sha: 'def', message: 'empty', files: [] },
    ]);
  });
});

describe('storyCodeFiles', () => {
  const index = buildProjectIndex(state);

  it('adds files from commits that name the story, after its dev record, without duplicates', () => {
    expect(storyCodeFiles(index, 'S-1.1', { commits }).map(f => `${f.source} ${f.path}`)).toEqual(['record src/order.ts']);
    expect(storyCodeFiles(index, 'S-1.2', { commits }).map(f => `${f.source} ${f.path} ${f.action}`)).toEqual([
      'commit src/refund.ts commit aaaaaaa', 'commit src/order.ts commit aaaaaaa',
    ]);
    expect(storyCodeFiles(index, 'S-1.2', {})).toEqual([]);
  });

  it('counts commit files for done-story-without-code', () => {
    const rules = (c: object) => validateProject(state, c).findings.filter(f => f.ruleId === 'done-story-without-code').map(f => f.artifactId);
    expect(rules({})).toEqual(['S-1.2']);
    expect(rules({ commits })).toEqual([]);
  });

  it('finds the stories a file implements, and traces a file up to its requirements', () => {
    expect(storiesForFile(index, 'src\\order.ts', { commits })).toEqual(['S-1.1', 'S-1.2']);
    expect(traceElement(index, 'src/refund.ts', { commits })!.map(r => `${r.direction} ${r.id}`)).toEqual([
      'upstream S-1.2', 'upstream FR-1', 'upstream EPIC-1',
    ]);
    expect(traceElement(index, 'src/nothing.ts', { commits })).toBeNull();
  });
});

describe('stale test results', () => {
  const at = (iso: string) => ({ date: iso });
  const run = (lastRunAt: string, status = 'passed') => ({
    ...state,
    testCases: [{ id: 'TC-1', title: 'T', status, relatedRequirements: ['FR-1'], storyId: 'S-1.1', lastRunAt }],
  }) as unknown as BmadArtifacts;
  const changes: CommitInfo[] = [
    { sha: 'c1', ...at('2026-11-20T09:00:00Z'), message: 'S-1.1: first', files: ['src/order.ts'] },
    { sha: 'c2', ...at('2026-11-25T09:00:00Z'), message: 'refactor', files: ['src/order.ts'] }, // touches S-1.1's file, names no story
  ];
  const stale = (s: BmadArtifacts) => validateProject(s, { commits: changes }).findings.filter(f => f.ruleId === 'stale-test-result');

  it('flags a pass older than the last change to the code of the story it checks', () => {
    expect(stale(run('2026-11-22T00:00:00Z')).map(f => `${f.artifactId}: ${f.message}`))
      .toEqual(["TC-1: Passed on 2026-11-22, before S-1.1's code last changed (2026-11-25)"]);
  });

  it('checks a test linked only to a requirement against the stories implementing it', () => {
    const reqOnly = { ...run('2026-11-22T00:00:00Z'), testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'], lastRunAt: '2026-11-22T00:00:00Z' }] } as unknown as BmadArtifacts;
    expect(stale(reqOnly).map(f => f.message)).toEqual(["Passed on 2026-11-22, before S-1.1's code last changed (2026-11-25)"]);
  });

  it('leaves newer passes, failures, results without a run time, and projects without git alone', () => {
    expect(stale(run('2026-11-26T00:00:00Z'))).toEqual([]);
    expect(stale(run('2026-11-22T00:00:00Z', 'failed'))).toEqual([]);
    expect(stale({ ...run('x'), testCases: [{ id: 'TC-1', title: 'T', status: 'passed', storyId: 'S-1.1' }] } as unknown as BmadArtifacts)).toEqual([]);
    expect(validateProject(run('2026-11-22T00:00:00Z'), {}).findings.filter(f => f.ruleId === 'stale-test-result')).toEqual([]);
  });

  it('asks the tester to rerun it', () => {
    const rows = nextUp(buildProjectIndex(run('2026-11-22T00:00:00Z')), { config: { commits: changes }, role: 'tester' });
    expect(rows.map(r => `${r.rank} ${r.gap} ${r.id}`)).toContain('8 rerun the tests TC-1');
  });
});

describe('test files in traces', () => {
  it('traces a requirement down to the automated test files of its test cases', () => {
    const withFiles = { ...state, testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'], automatedIn: ['tests/order.spec.ts'] }] } as unknown as BmadArtifacts;
    const rows = traceElement(buildProjectIndex(withFiles), 'FR-1', {})!;
    expect(rows.filter(r => r.type === 'file' && r.status === 'test')).toEqual([
      { direction: 'downstream', id: 'tests/order.spec.ts', type: 'file', status: 'test', title: 'automated test for TC-1' },
    ]);
  });
});

describe('what counts as a code change', () => {
  it('leaves artifact files out of code links and stale checks, and ignores run times without a zone', () => {
    const commits: CommitInfo[] = [{ sha: 'c3', date: '2026-11-25T09:00:00Z', message: 'S-1.1: update story notes', files: ['.ctx/epics/epic-1/stories/S-1.1.json'] }];
    const s = { ...state, testCases: [{ id: 'TC-1', title: 'T', status: 'passed', storyId: 'S-1.1', lastRunAt: '2026-11-22T00:00:00Z' }] } as unknown as BmadArtifacts;
    const index = buildProjectIndex(s);
    expect(storyCodeFiles(index, 'S-1.1', { commits, artifactsDir: '.ctx' }).map(f => f.path)).toEqual(['src/order.ts']);
    expect(validateProject(s, { commits, artifactsDir: '.ctx' }).findings.filter(f => f.ruleId === 'stale-test-result')).toEqual([]);
    const local = { ...s, testCases: [{ ...s.testCases![0], lastRunAt: '2026-11-22' }] } as unknown as BmadArtifacts;
    const change: CommitInfo[] = [{ sha: 'c4', date: '2026-11-25T09:00:00Z', message: 'fix', files: ['src/order.ts'] }];
    expect(validateProject(local, { commits: change }).findings.filter(f => f.ruleId === 'stale-test-result')).toEqual([]);
  });

  it('reads commits by author date, which a rebase keeps', () => {
    expect(GIT_LOG_ARGS.join(' ')).toContain('%aI');
  });
});

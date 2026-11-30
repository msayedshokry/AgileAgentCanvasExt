// ─── Unit tests: code links from dev records and git commits ────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { validateProject } from './validate';
import { traceElement } from './queries';
import { GIT_LOG_ARGS, parseGitLog, storiesForFile, storyCodeFiles } from './code-links';
import type { CommitInfo } from './code-links';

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
    const text = `${R}abc${F}S-1.2: refunds\n\nbody${F}\nsrc/a.ts\nsrc/b.ts\n\n${R}def${F}empty${F}\n`;
    expect(parseGitLog(text)).toEqual([
      { sha: 'abc', message: 'S-1.2: refunds\n\nbody', files: ['src/a.ts', 'src/b.ts'] },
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

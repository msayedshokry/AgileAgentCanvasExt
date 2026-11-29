// ─── Unit tests: next-up (what the process says to do next) ─────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { nextUp, PROCESS_STEPS } from './next-up';

type Loose = Record<string, unknown>;
const ac = [{ id: 'AC-1' }];

function project(parts: { functional?: Loose[]; epics?: Loose[]; testCases?: Loose[] }): BmadArtifacts {
  return {
    projectName: 'T',
    currentStep: 'vision',
    requirements: { functional: parts.functional ?? [], nonFunctional: [], additional: [] },
    epics: parts.epics ?? [],
    testCases: parts.testCases ?? [],
  } as unknown as BmadArtifacts;
}

function rows(state: BmadArtifacts, role?: string): string[] {
  return nextUp(buildProjectIndex(state), { role }).map(r => `${r.rank} ${r.role} ${r.gap} ${r.id}`);
}

describe('nextUp', () => {
  it('ranks every kind of gap by its place in the process', () => {
    const state = project({
      functional: [
        { id: 'FR-1', title: 'Order' },          // implemented and tested
        { id: 'FR-2', title: 'Refund' },         // nothing implements it
        { id: 'FR-3', title: 'Invoice' },        // implemented, untested
      ],
      epics: [
        { id: 'EPIC-1', title: 'Ordering', status: 'in-progress', functionalRequirements: ['FR-1', 'FR-3'], stories: [
          { id: 'S-1.1', title: 'Place order', status: 'ready-for-dev', acceptanceCriteria: ac, requirementRefs: ['FR-1'] },
          { id: 'S-1.2', title: 'Send invoice', status: 'review', acceptanceCriteria: ac, requirementRefs: ['FR-3'] },
          { id: 'S-1.3', title: 'No AC yet', status: 'draft', requirementRefs: ['FR-9'] },
        ] },
        { id: 'EPIC-2', title: 'Empty', status: 'draft', stories: [] },
      ],
      testCases: [{ id: 'TC-1', title: 'Order two', relatedRequirements: ['FR-1'] }, { id: 'TC-2', title: 'Loose' }],
    });
    expect(rows(state)).toEqual([
      '1 pm fix the model S-1.3',
      '2 pm plan the delivery FR-2',
      '3 pm split into stories EPIC-2',
      '4 analyst write acceptance criteria S-1.3',
      '5 tester design the tests FR-2',
      '5 tester design the tests FR-3',
      '6 tester link the test TC-2',
      '7 dev implement S-1.1',
      '8 reviewer review S-1.2',
    ]);
  });

  it('does not offer a story to implement while a blocker is unfinished or its epic is still draft', () => {
    const state = project({
      functional: [{ id: 'FR-1', title: 'A' }],
      epics: [
        { id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
          { id: 'S-1.1', title: 'Blocker', status: 'in-progress', acceptanceCriteria: ac },
          { id: 'S-1.2', title: 'Blocked', status: 'ready-for-dev', acceptanceCriteria: ac, dependencies: { blockedBy: ['S-1.1'] } },
        ] },
        { id: 'EPIC-2', title: 'Draft', status: 'draft', stories: [
          { id: 'S-2.1', title: 'Under draft epic', status: 'ready-for-dev', acceptanceCriteria: ac },
        ] },
      ],
      testCases: [{ id: 'TC-1', title: 'T', relatedRequirements: ['FR-1'] }],
    });
    expect(rows(state).filter(r => r.includes(' implement '))).toEqual([]);
  });

  it('filters to one role', () => {
    const state = project({
      functional: [{ id: 'FR-1', title: 'A' }],
      epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
        { id: 'S-1.1', title: 'Ready', status: 'ready-for-dev', acceptanceCriteria: ac },
      ] }],
    });
    expect(rows(state, 'tester')).toEqual(['5 tester design the tests FR-1']);
    expect(rows(state, 'dev')).toEqual(['7 dev implement S-1.1']);
  });

  it('carries the title and a hint saying what to do', () => {
    const state = project({ functional: [{ id: 'FR-1', title: 'Order' }] });
    const [first] = nextUp(buildProjectIndex(state), {});
    expect(first).toMatchObject({ rank: 2, role: 'pm', gap: 'plan the delivery', id: 'FR-1', title: 'Order' });
    expect(first.hint.length).toBeGreaterThan(0);
  });

  it('defines the process in one ordered table with unique ranks per gap', () => {
    const ranks = PROCESS_STEPS.map(s => s.rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(PROCESS_STEPS.map(s => s.gap)).size).toBe(PROCESS_STEPS.length);
  });
});

// ─── Unit tests: what a canvas status chip offers when clicked ──────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { codeItems, testItems, uxItems } from './card-signal-actions';

const state = {
  projectName: 'T', currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'Order' }], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
    { id: 'S-1.1', title: 'Place order', status: 'done', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'],
      devAgentRecord: { filesModified: ['src/order.ts'] } },
  ] }],
  testCases: [
    { id: 'TC-1', title: 'Order ok', status: 'passed', storyId: 'S-1.1' },
    { id: 'TC-2', title: 'Bad card', status: 'failed', storyId: 'S-1.1' },
    { id: 'TC-3', title: 'Slow', status: 'draft', storyId: 'S-1.1' },
  ],
  uxDesigns: [{ id: 'ux-1', content: {
    userJourneys: [{ id: 'UJ-1', name: 'Checkout', relatedStories: ['S-1.1'] }],
    wireframes: [{ id: 'WF-1', title: 'Cart screen', relatedRequirements: ['FR-1'] }],
  } }],
} as unknown as BmadArtifacts;

const index = buildProjectIndex(state);

describe('card chip items', () => {
  it('lists covering tests failing first, with pass/fail/not-run icons', () => {
    expect(testItems(index, 'S-1.1').map(i => i.label)).toEqual(['$(error) TC-2', '$(circle-outline) TC-3', '$(pass) TC-1']);
    expect(testItems(index, 'S-1.1')[0]).toMatchObject({ target: 'TC-2', description: 'Bad card — failed' });
    expect(testItems(index, 'FR-1')).toEqual([]);
  });

  it('lists a story’s code files with where each link came from', () => {
    const items = codeItems(index, 'S-1.1', { commits: [{ sha: 'a', message: 'S-1.1: refunds', files: ['src/refund.ts'] }] });
    expect(items.map(i => [i.target, i.description])).toEqual([
      ['src/order.ts', 'from the dev record'],
      ['src/refund.ts', 'from a commit naming the story'],
    ]);
  });

  it('lists the UX journeys and wireframes covering a card, by name', () => {
    expect(uxItems(index, 'S-1.1')).toEqual([{ label: '$(layout) UJ-1', description: 'Checkout', target: 'UJ-1' }]);
    expect(uxItems(index, 'FR-1')).toEqual([{ label: '$(layout) WF-1', description: 'Cart screen', target: 'WF-1' }]);
  });
});

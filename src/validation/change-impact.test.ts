// ─── Unit tests: what an edit would affect ──────────────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { passHashes } from './suspect-links';
import { signOffHash } from './sign-off';
import { changeImpact, describeImpact } from './change-impact';

function project(): BmadArtifacts {
  const base = {
    projectName: 'T', currentStep: 'vision',
    requirements: { functional: [{ id: 'FR-1', title: 'Order', description: 'Place an order' }], nonFunctional: [{ id: 'NFR-1', title: 'Fast', description: 'Quick' }], additional: [] },
    epics: [{ id: 'EPIC-1', title: 'E', functionalRequirements: ['FR-1'], stories: [
      { id: 'S-1.1', title: 'Place order', status: 'done', requirementRefs: ['FR-1'], acceptanceCriteria: [{ id: 'AC-1', then: 'an order' }] },
    ] }],
    testCases: [
      { id: 'TC-1', title: 'Order', status: 'passed', storyId: 'S-1.1', relatedRequirements: ['FR-1', 'AC-1'] },
      { id: 'TC-2', title: 'Other', status: 'passed', relatedRequirements: ['NFR-1'] },
    ],
  } as unknown as BmadArtifacts & { requirements: { functional: Array<Record<string, unknown>> }; testCases: Array<Record<string, unknown>> };
  const index = buildProjectIndex(base);
  base.testCases[0].verifiedAgainst = passHashes(index, base.testCases[0]);
  base.testCases[1].verifiedAgainst = passHashes(index, base.testCases[1]);
  base.requirements.functional[0].signOffs = [{ by: 'Ada', at: '2026-11-01T09:00:00Z', hash: signOffHash(index, 'FR-1')! }];
  return base;
}

describe('changeImpact', () => {
  it('reports the sign-off and the checked tests a requirement rewording affects', () => {
    const impact = changeImpact(project(), 'requirement', 'FR-1', { description: 'Place an order with a coupon' })!;
    expect(impact.signOff?.by).toBe('Ada');
    expect(impact.suspects).toEqual(['TC-1']);
    expect(describeImpact('FR-1', impact).message).toBe("This change to FR-1 will outdate FR-1's sign-off by Ada (2026-11-01) and make 1 checked item suspect: TC-1.");
  });

  it('reports tests checked against a story criterion when it is reworded (webview metadata shape)', () => {
    const impact = changeImpact(project(), 'story', 'S-1.1', { metadata: { acceptanceCriteria: [{ id: 'AC-1', then: 'two orders' }] } })!;
    expect(impact.suspects).toEqual(['TC-1']);
  });

  it('asks nothing for a status change, an edit with no checks recorded, or a non-text artifact', () => {
    expect(changeImpact(project(), 'requirement', 'FR-1', { status: 'approved' })).toBeNull();
    expect(changeImpact(project(), 'story', 'S-1.1', { status: 'in-progress' })).toBeNull();
    expect(changeImpact(project(), 'epic', 'EPIC-1', { title: 'x' })).toBeNull();
  });

  it('works for non-functional requirements too', () => {
    expect(changeImpact(project(), 'requirement', 'NFR-1', { description: 'Under 100 ms' })?.suspects).toEqual(['TC-2']);
    expect(changeImpact(project(), 'nfr', 'NFR-1', { description: 'Under 100 ms' })?.suspects).toEqual(['TC-2']); // the canvas types NFRs as 'nfr'
  });
});

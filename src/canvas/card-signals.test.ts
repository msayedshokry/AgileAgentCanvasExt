// ─── Unit tests: per-card signals for the mind map and thread views ─────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from '../validation/project-index';
import type { CommitInfo } from '../validation/code-links';
import { attachCardSignals } from './card-signals';
import type { ValidationFinding } from '../validation/types';

const state = {
  projectName: 'T', currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'Order' }, { id: 'FR-2', title: 'Pay' }], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1', 'FR-2'], stories: [
    { id: 'S-1.1', title: 'Place order', status: 'done', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'],
      devAgentRecord: { filesModified: ['src/order.ts', 'src/cart.ts'] } },
    { id: 'S-1.2', title: 'Refund', status: 'draft', acceptanceCriteria: [{ id: 'AC-1' }] },
  ] }],
  testCases: [
    { id: 'TC-1', title: 'Order ok', status: 'passed', storyId: 'S-1.1' },
    { id: 'TC-2', title: 'Order bad card', status: 'failed', storyId: 'S-1.1' },
    { id: 'TC-3', title: 'Pay', status: 'draft', relatedRequirements: ['FR-2'] },
  ],
  uxDesigns: [{ id: 'ux-1', content: {
    userJourneys: [{ id: 'UJ-1', name: 'Checkout', relatedRequirements: ['FR-1'], relatedStories: ['S-1.1'] }],
  } }],
} as unknown as BmadArtifacts;

const cards = ['FR-1', 'FR-2', 'EPIC-1', 'S-1.1', 'S-1.2'].map(id => ({
  id, type: id.startsWith('FR') ? 'requirement' : id.startsWith('EPIC') ? 'epic' : 'story',
}));

const byId = <T extends { id: string }>(list: T[]) => new Map(list.map(c => [c.id, c]));

describe('attachCardSignals', () => {
  const index = buildProjectIndex(state);

  it('rolls up test results onto the cards the test cases cover', () => {
    const out = byId(attachCardSignals(cards, index, {}, []));
    expect(out.get('S-1.1')!.tests).toMatchObject({ passed: 1, failed: 1, total: 2, failing: [{ id: 'TC-2', title: 'Order bad card' }] });
    expect(out.get('S-1.1')!.tests!.cases!.map(c => [c.id, c.status])).toEqual([['TC-1', 'passed'], ['TC-2', 'failed']]);
    expect(out.get('FR-2')!.tests).toMatchObject({ passed: 0, failed: 0, total: 1 });
    expect(out.get('FR-2')!.tests!.cases).toEqual([{ id: 'TC-3', title: 'Pay', status: 'draft', runs: [], covers: ['FR-2'] }]);
    expect(out.get('S-1.2')!.tests).toBeUndefined();
  });

  it('counts code files from the dev record and from commits naming the story', () => {
    const commits: CommitInfo[] = [{ sha: 'a1', message: 'S-1.2: refunds', files: ['src/refund.ts'] }];
    const out = byId(attachCardSignals(cards, index, { commits }, []));
    expect(out.get('S-1.1')!.code).toEqual({ files: 2, commits: 0 });
    expect(out.get('S-1.2')!.code).toEqual({ files: 1, commits: 1 });
    expect(out.get('S-1.2')!.recentCommits).toEqual([{ sha: 'a1', message: 'S-1.2: refunds' }]);
    expect(out.get('FR-1')!.code).toBeUndefined();
  });

  it('lists the UX journeys covering a requirement or story', () => {
    const out = byId(attachCardSignals(cards, index, {}, []));
    expect(out.get('FR-1')!.ux).toEqual(['UJ-1']);
    expect(out.get('S-1.1')!.ux).toEqual(['UJ-1']);
    expect(out.get('FR-2')!.ux).toBeUndefined();
  });

  it('adds trace links between shown cards, but not parent containment', () => {
    const out = byId(attachCardSignals(cards, index, {}, []));
    expect(out.get('S-1.1')!.links).toEqual(['FR-1']);
    expect(out.get('EPIC-1')!.links).toEqual(['FR-1', 'FR-2']);
    expect(out.get('S-1.2')!.links).toBeUndefined(); // only "contains" EPIC-1
  });

  it('marks cards with their best-ranked Next Up row', () => {
    const rows = [
      { rank: 3, gap: 'test', role: 'tester', id: 'S-1.2' },
      { rank: 1, gap: 'implement', role: 'developer', id: 'S-1.2' },
    ];
    const out = byId(attachCardSignals(cards, index, {}, rows));
    expect(out.get('S-1.2')!.nextUp).toEqual({ rank: 1, step: 'implement', role: 'developer' });
    expect(out.get('S-1.1')!.nextUp).toBeUndefined();
  });

  it('flags flaky and stale test cases on the cards they cover', () => {
    const findings = [
      { ruleId: 'flaky-test-case', severity: 'warning', artifactId: 'TC-2', artifactType: 'test-case', message: 'Flaky', hint: '' },
      { ruleId: 'stale-test-result', severity: 'warning', artifactId: 'TC-1', artifactType: 'test-case', message: 'Passed before', hint: '' },
    ] as ValidationFinding[];
    const out = byId(attachCardSignals(cards, index, {}, [], { findings }));
    expect(out.get('S-1.1')!.tests).toMatchObject({ flaky: ['TC-2'], stale: ['TC-1'] });
    expect(out.get('FR-2')!.tests!.flaky).toBeUndefined();
  });

  it('lists the untested criteria and the Definition of Done checklist', () => {
    const findings = [{
      ruleId: 'untested-acceptance-criterion', severity: 'warning', artifactId: 'S-1.2', artifactType: 'story',
      message: 'Acceptance criterion AC-1 is not covered by any test case', hint: '',
    }] as ValidationFinding[];
    const dod = [{ id: 'DOD-1', item: 'Reviewed', required: true }, { id: 'DOD-2', item: 'Docs', required: false }];
    const withConfirmed = { ...state, epics: [{ ...state.epics![0], stories: [{ ...state.epics![0].stories![0], dodConfirmed: ['DOD-1'] }, state.epics![0].stories![1]] }] } as BmadArtifacts;
    const out = byId(attachCardSignals(cards, buildProjectIndex(withConfirmed), {}, [], { findings, dod }));
    expect(out.get('S-1.2')!.untestedAcs).toEqual(['AC-1']);
    expect(out.get('S-1.1')!.dod).toEqual([
      { id: 'DOD-1', item: 'Reviewed', required: true, confirmed: true },
      { id: 'DOD-2', item: 'Docs', required: false, confirmed: false },
    ]);
    expect(out.get('EPIC-1')!.dod).toBeUndefined();
  });

  it('returns cards with no signals unchanged', () => {
    const plain = [{ id: 'X', type: 'vision' }];
    expect(attachCardSignals(plain, index, {}, [])[0]).toBe(plain[0]);
  });
});

describe('trace states on cards', () => {
  it('shows suspect keys, quarantined tests and the latest sign-off (outdated when flagged)', () => {
    const s = JSON.parse(JSON.stringify(state)) as { requirements: { functional: Array<Record<string, unknown>> }; testCases: Array<Record<string, unknown>> };
    s.requirements.functional[0].signOffs = [{ by: 'Ada', at: '2026-11-01T09:00:00Z', hash: 'x' }];
    s.testCases[1].quarantined = true;
    const findings = [
      { ruleId: 'suspect-link', severity: 'warning', artifactId: 'S-1.1', artifactType: 'story', message: 'm', hint: 'h', ref: { field: 'verifiedAgainst', target: 'FR-1' } },
      { ruleId: 'outdated-sign-off', severity: 'warning', artifactId: 'FR-1', artifactType: 'requirement', message: 'm', hint: 'h' },
    ] as ValidationFinding[];
    const out = byId(attachCardSignals(cards, buildProjectIndex(s as unknown as BmadArtifacts), {}, [], { findings }));
    expect(out.get('S-1.1')!.suspect).toEqual(['FR-1']);
    expect(out.get('S-1.1')!.quarantined).toEqual(['TC-2']);
    expect(out.get('FR-1')!.signOff).toEqual({ by: 'Ada', at: '2026-11-01T09:00:00Z', outdated: true });
    expect(out.get('FR-2')!.signOff).toBeUndefined();
  });
});

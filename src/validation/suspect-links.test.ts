// ─── Unit tests: suspect links ──────────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { validateProject } from './validate';
import { planFix } from './fix-plans';
import { nextUp } from './next-up';
import { currentHash, passHashes, storyBaselines, storyTargets } from './suspect-links';
import { resultChanges } from './test-results';

type Loose = Record<string, unknown>;

function project(parts: { fr?: Loose; story?: Loose; tc?: Loose } = {}): BmadArtifacts {
  return {
    projectName: 'T', currentStep: 'vision',
    requirements: { functional: [{ id: 'FR-1', title: 'Order', description: 'Place an order', ...parts.fr }], nonFunctional: [], additional: [] },
    epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
      { id: 'S-1.1', title: 'S', status: 'done', requirementRefs: ['FR-1'], acceptanceCriteria: [{ id: 'AC-1', given: 'a cart', then: 'an order' }],
        devAgentRecord: { filesModified: ['src/a.ts'] }, ...parts.story },
    ] }],
    testCases: [{ id: 'TC-1', title: 'T', status: 'passed', storyId: 'S-1.1', relatedRequirements: ['FR-1', 'AC-1'], ...parts.tc }],
  } as unknown as BmadArtifacts;
}

const suspects = (s: BmadArtifacts) => validateProject(s, {}).findings.filter(f => f.ruleId === 'suspect-link').map(f => `${f.artifactId}: ${f.message}`);

describe('hashes', () => {
  it('change with the text, not with status or whitespace', () => {
    const index = (fr: Loose) => buildProjectIndex(project({ fr }));
    const base = currentHash(index({}), 'FR-1');
    expect(currentHash(index({ status: 'approved', priority: 'P0' }), 'FR-1')).toBe(base);
    expect(currentHash(index({ description: '  Place   an order ' }), 'FR-1')).toBe(base);
    expect(currentHash(index({ description: 'Place two orders' }), 'FR-1')).not.toBe(base);
    expect(currentHash(index({}), 'S-1.1/AC-1')).toMatch(/^[0-9a-f]{12}$/);
    expect(currentHash(index({}), 'NOPE')).toBeUndefined();
  });

  it('cover a test case\'s requirements and the criteria it names, and a story\'s own', () => {
    const index = buildProjectIndex(project());
    expect(Object.keys(passHashes(index, { storyId: 'S-1.1', relatedRequirements: ['FR-1', 'AC-1'] }))).toEqual(['FR-1', 'S-1.1/AC-1']);
    expect(storyTargets(index, 'S-1.1')).toEqual(['FR-1', 'S-1.1/AC-1']);
  });

  it('are recorded by a pass, not by a failure', () => {
    expect(resultChanges({}, 'passed', 't', { 'FR-1': 'abc' }).verifiedAgainst).toEqual({ 'FR-1': 'abc' });
    expect(resultChanges({ verifiedAgainst: { 'FR-1': 'old' } }, 'failed', 't', { 'FR-1': 'abc' }).verifiedAgainst).toBeUndefined();
  });
});

describe('suspect-link', () => {
  const recorded = () => {
    const index = buildProjectIndex(project());
    return { tc: passHashes(index, { storyId: 'S-1.1', relatedRequirements: ['FR-1', 'AC-1'] }), story: storyBaselines(index, s => s === 'done')[0].verifiedAgainst };
  };

  it('stays quiet until something was recorded, and while the text is unchanged', () => {
    expect(suspects(project())).toEqual([]);
    const { tc, story } = recorded();
    expect(suspects(project({ tc: { verifiedAgainst: tc }, story: { verifiedAgainst: story } }))).toEqual([]);
  });

  it('flags the passed test and the done story when a requirement or criterion changes', () => {
    const { tc, story } = recorded();
    const changed = project({
      fr: { description: 'Place an order with a coupon' },
      story: { verifiedAgainst: story, acceptanceCriteria: [{ id: 'AC-1', given: 'a cart', then: 'two orders' }] },
      tc: { verifiedAgainst: tc },
    });
    expect(suspects(changed)).toEqual([
      'TC-1: FR-1 changed after TC-1 last passed against it',
      'TC-1: S-1.1/AC-1 changed after TC-1 last passed against it',
      'S-1.1: FR-1 changed after S-1.1 was done against it',
      'S-1.1: S-1.1/AC-1 changed after S-1.1 was done against it',
    ]);
    const rows = nextUp(buildProjectIndex(changed), { config: {}, role: 'tester' });
    expect(rows.map(r => `${r.gap} ${r.id}`)).toContain('recheck after a change TC-1');
  });

  it('is fixed by confirming the new text', () => {
    const { tc } = recorded();
    const changed = project({ fr: { description: 'Place an order with a coupon' }, tc: { verifiedAgainst: tc } });
    const index = buildProjectIndex(changed);
    const finding = validateProject(changed, {}).findings.find(f => f.ruleId === 'suspect-link')!;
    const plan = planFix(finding, {
      artifact: id => index.testCases.get(id) as unknown as Record<string, unknown>,
      decisions: () => [],
      hashOf: key => currentHash(index, key),
    });
    expect(plan).toEqual({
      title: 'Confirm TC-1 still fits FR-1', storeType: 'test-case', storeId: 'TC-1',
      update: { metadata: { verifiedAgainst: { ...tc, 'FR-1': currentHash(index, 'FR-1') } } },
    });
  });

  it('baselines done stories once, never replacing a recorded hash', () => {
    const { story } = recorded();
    const changed = buildProjectIndex(project({ fr: { description: 'new' }, story: { verifiedAgainst: { 'FR-1': story['FR-1'] } } }));
    expect(storyBaselines(changed, s => s === 'done')).toEqual([
      { storyId: 'S-1.1', verifiedAgainst: { 'FR-1': story['FR-1'], 'S-1.1/AC-1': story['S-1.1/AC-1'] } },
    ]);
    expect(storyBaselines(buildProjectIndex(project({ story: { status: 'in-progress' } })), s => s === 'done')).toEqual([]);
  });
});

describe('review fixes', () => {
  it('a later pass never replaces a recorded hash (only the confirm fix does)', () => {
    const next = resultChanges({ verifiedAgainst: { 'FR-1': 'old' } }, 'passed', 't', { 'FR-1': 'new', 'FR-2': 'b' });
    expect(next.verifiedAgainst).toEqual({ 'FR-1': 'old', 'FR-2': 'b' });
  });

  it('skips done stories with open tasks (the store would move them back to in-progress)', () => {
    const index = buildProjectIndex(project({ story: { tasks: [{ id: 'T-1', status: 'completed' }] } }));
    expect(storyBaselines(index, s => s === 'done')).toEqual([]);
  });

  it('hashes criteria by their wording only', () => {
    const a = currentHash(buildProjectIndex(project({ story: { acceptanceCriteria: [{ id: 'AC-1', given: 'a cart', then: 'an order' }] } })), 'S-1.1/AC-1');
    const b = currentHash(buildProjectIndex(project({ story: { acceptanceCriteria: [{ then: 'an order', status: 'verified', id: 'AC-1', given: 'a cart' }] } })), 'S-1.1/AC-1');
    expect(a).toBe(b);
  });
});

// ─── Unit tests: Definition of Done ──────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { validateProject } from './validate';
import { buildProjectIndex } from './project-index';
import { nextUp } from './next-up';
import { sanitizeDodConfirmed, setDodConfirmed } from './dod';
import type { ArtifactStore } from '../state/artifact-store';

const ac = [{ id: 'AC-1' }];

function project(status: string, dodConfirmed?: string[], withDod = true): BmadArtifacts {
  return {
    projectName: 'T', currentStep: 'vision',
    requirements: { functional: [{ id: 'FR-1', title: 'A' }], nonFunctional: [], additional: [] },
    epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
      { id: 'S-1.1', title: 'S', status, acceptanceCriteria: ac, requirementRefs: ['FR-1'], dodConfirmed,
        devAgentRecord: { filesModified: ['src/a.ts'] } },
    ] }],
    testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }],
    ...(withDod ? { definitionOfDone: { id: 'dod', items: [
      { id: 'DOD-1', item: 'Types check', required: true },
      { id: 'DOD-2', item: 'Docs updated', required: false },
      { id: 'DOD-3', item: 'Reviewed', required: true },
    ] } } : {}),
  } as unknown as BmadArtifacts;
}

const dodFindings = (s: BmadArtifacts) => validateProject(s, {}).findings.filter(f => f.ruleId === 'definition-of-done-unconfirmed');

describe('definition-of-done-unconfirmed', () => {
  it('warns (not errors) for a story in review or done missing required items', () => {
    const [f] = dodFindings(project('review', ['DOD-1']));
    expect(f).toMatchObject({ severity: 'warning', artifactId: 'S-1.1', message: '1 required Definition of Done item not confirmed: DOD-3' });
    expect(dodFindings(project('done'))[0].message).toBe('2 required Definition of Done items not confirmed: DOD-1, DOD-3');
  });

  it('is quiet once required items are confirmed, before review, and without a Definition of Done', () => {
    expect(dodFindings(project('done', ['DOD-1', 'DOD-3']))).toEqual([]);
    expect(dodFindings(project('in-progress'))).toEqual([]);
    expect(dodFindings(project('done', [], false))).toEqual([]);
  });

  it('asks the reviewer to confirm it', () => {
    const rows = nextUp(buildProjectIndex(project('review')), { config: {} });
    expect(rows.map(r => `${r.rank} ${r.role} ${r.gap} ${r.id}`)).toContain('11 reviewer confirm the definition of done S-1.1');
  });
});

describe('saving confirmations', () => {
  it('keeps only items the project defines, once each, in its order', () => {
    expect(sanitizeDodConfirmed(project('done'), ['DOD-3', 'DOD-9', 'DOD-1', 'DOD-3', 4])).toEqual(['DOD-1', 'DOD-3']);
    expect(sanitizeDodConfirmed(project('done'), 'DOD-1')).toEqual([]);
  });

  it('updates the story through the store, and refuses unknown or non-story ids', async () => {
    const state = project('done');
    const updates: unknown[] = [];
    const store = {
      getState: () => state,
      findArtifactById: (id: string) => buildProjectIndex(state).lookup(id),
      updateArtifact: async (...args: unknown[]) => { updates.push(args); },
    } as unknown as ArtifactStore;
    expect(await setDodConfirmed(store, 'S-1.1', ['DOD-1', 'evil'])).toBe(true);
    expect(updates).toEqual([['story', 'S-1.1', { dodConfirmed: ['DOD-1'] }]]);
    expect(await setDodConfirmed(store, 'FR-1', ['DOD-1'])).toBe(false);
    expect(await setDodConfirmed(store, 42, ['DOD-1'])).toBe(false);
  });
});

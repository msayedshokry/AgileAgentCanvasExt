// ─── Unit tests: Definition of Done ──────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { validateProject } from './validate';
import { buildProjectIndex } from './project-index';
import { nextUp } from './next-up';
import { confirmDod, setDodConfirmed, toggleDodConfirmed } from './dod';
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
      { id: 'DOD-3', item: 'Reviewed', required: true, confirmBy: 'person' },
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
    const confirmed = project('done', ['DOD-1', 'DOD-3']) as unknown as { epics: Array<{ stories: Array<Record<string, unknown>> }> };
    confirmed.epics[0].stories[0].dodConfirmedBy = { 'DOD-3': 'you' };
    expect(dodFindings(confirmed as unknown as BmadArtifacts)).toEqual([]);
    // A person-only item ticked with no record of who did it doesn't count.
    expect(dodFindings(project('done', ['DOD-1', 'DOD-3'])).map(f => f.message)).toEqual(['1 required Definition of Done item not confirmed: DOD-3']);
    expect(dodFindings(project('in-progress'))).toEqual([]);
    expect(dodFindings(project('done', [], false))).toEqual([]);
  });

  it('asks the reviewer to confirm it', () => {
    const rows = nextUp(buildProjectIndex(project('review')), { config: {} });
    expect(rows.map(r => `${r.rank} ${r.role} ${r.gap} ${r.id}`)).toContain('11 reviewer confirm the definition of done S-1.1');
  });
});

describe('saving confirmations', () => {
  it('changes one item at a time and keeps every other confirmation, even ids the project no longer defines', () => {
    const state = project('done');
    expect(toggleDodConfirmed(state, ['DOD-1', 'DOD-OLD'], 'DOD-3', true)).toEqual(['DOD-1', 'DOD-OLD', 'DOD-3']);
    expect(toggleDodConfirmed(state, ['DOD-1', 'DOD-OLD'], 'DOD-1', false)).toEqual(['DOD-OLD']);
    expect(toggleDodConfirmed(state, ['DOD-1'], 'evil', true)).toBeNull();
    expect(toggleDodConfirmed(state, ['DOD-1'], 'DOD-3', 'yes')).toBeNull();
  });

  it('adds the items an agent reports with who confirmed them, never removes any, and returns ids the project lacks', () => {
    expect(confirmDod(project('done'), ['DOD-2'], ['DOD-1', 'DOD-2', 'nope'], 'agent:Dev', { 'DOD-2': 'you' })).toEqual({
      next: ['DOD-2', 'DOD-1'], nextBy: { 'DOD-2': 'you', 'DOD-1': 'agent:Dev' }, added: ['DOD-1'], unknown: ['nope'], personOnly: [],
    });
  });

  it('leaves items only a person may confirm to a person', () => {
    expect(confirmDod(project('done'), [], ['DOD-3'], 'agent:Dev')).toMatchObject({ next: [], added: [], personOnly: ['DOD-3'] });
  });

  it("doesn't count an agent's tick on a person-only item, but counts the user's", () => {
    const withBy = (by: string) => {
      const s = project('done', ['DOD-1', 'DOD-3']) as unknown as { epics: Array<{ stories: Array<Record<string, unknown>> }> };
      s.epics[0].stories[0].dodConfirmedBy = { 'DOD-1': 'agent:Dev', 'DOD-3': by };
      return s as unknown as BmadArtifacts;
    };
    expect(dodFindings(withBy('agent:Dev')).map(f => f.message)).toEqual(['1 required Definition of Done item not confirmed: DOD-3']);
    expect(dodFindings(withBy('you'))).toEqual([]);
  });

  it('updates the story through the store, and refuses unknown items or non-story ids', async () => {
    const state = project('done', ['DOD-1']);
    const updates: unknown[] = [];
    const store = {
      getState: () => state,
      findArtifactById: (id: string) => buildProjectIndex(state).lookup(id),
      updateArtifact: async (...args: unknown[]) => { updates.push(args); },
    } as unknown as ArtifactStore;
    expect(await setDodConfirmed(store, 'S-1.1', 'DOD-3', true)).toBe(true);
    expect(updates).toEqual([['story', 'S-1.1', { dodConfirmed: ['DOD-1', 'DOD-3'], dodConfirmedBy: { 'DOD-3': 'you' } }]]);
    expect(await setDodConfirmed(store, 'S-1.1', 'evil', true)).toBe(false);
    expect(await setDodConfirmed(store, 'FR-1', 'DOD-1', true)).toBe(false);
    expect(await setDodConfirmed(store, 42, 'DOD-1', true)).toBe(false);
  });
});

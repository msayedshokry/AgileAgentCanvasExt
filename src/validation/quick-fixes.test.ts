// ─── Unit tests: quick fixes for validation findings ────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { findingForDiagnostic, removeReferenceChanges, storeUpdate, traceabilityFilterFor } from './quick-fixes';
import { validateProject } from './validate';

describe('removeReferenceChanges', () => {
  it('drops a missing requirement from whichever epic list holds it', () => {
    const epic = { functionalRequirements: ['FR-1', 'FR-9'], nonFunctionalRequirements: ['FR-9'], additionalRequirements: ['ADD-1'] };
    expect(removeReferenceChanges('epic', epic, 'requirements', 'FR-9')).toEqual({
      functionalRequirements: ['FR-1'],
      nonFunctionalRequirements: [],
    });
  });

  it('drops story and test-case references, keeping other entries and fields', () => {
    expect(removeReferenceChanges('story', { requirementRefs: ['FR-1', 'FR-9'] }, 'requirementRefs', 'FR-9'))
      .toEqual({ requirementRefs: ['FR-1'] });
    expect(removeReferenceChanges('story', { dependencies: { blockedBy: ['S-1.1', { storyId: 'S-404' }], blocks: ['S-2.1'] } }, 'dependencies.blockedBy', 'S-404'))
      .toEqual({ dependencies: { blockedBy: ['S-1.1'], blocks: ['S-2.1'] } });
    expect(removeReferenceChanges('test-case', { relatedRequirements: ['NFR-7'] }, 'relatedRequirements', 'NFR-7'))
      .toEqual({ relatedRequirements: [] });
  });

  it('returns null when there is nothing to remove or the field is not a list it can fix', () => {
    expect(removeReferenceChanges('story', { requirementRefs: ['FR-1'] }, 'requirementRefs', 'FR-9')).toBeNull();
    expect(removeReferenceChanges('test-case', { storyId: 'S-9' }, 'storyId', 'S-9')).toBeNull();
    expect(removeReferenceChanges('decision', { relatedRequirements: ['NFR-9'] }, 'relatedRequirements', 'NFR-9')).toBeNull();
  });
});

describe('findingForDiagnostic', () => {
  it('matches a Problems-panel message back to its finding, with the broken reference', () => {
    const state = {
      projectName: 'T', currentStep: 'vision',
      requirements: { functional: [{ id: 'FR-1', title: 'A' }], nonFunctional: [], additional: [] },
      epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
        { id: 'S-1.1', title: 'S', status: 'draft', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-9'] },
      ] }],
      testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }],
    } as unknown as BmadArtifacts;
    const { findings } = validateProject(state, {});
    const message = 'S-1.1: requirementRefs points to FR-9, which does not exist. Create FR-9, or fix or remove the reference in S-1.1.requirementRefs.';
    expect(findingForDiagnostic(findings, message)).toMatchObject({ ruleId: 'dangling-reference', ref: { field: 'requirementRefs', target: 'FR-9' } });
    expect(findingForDiagnostic(findings, 'S-1.1: something else')).toBeUndefined();
  });
});

describe('storeUpdate', () => {
  it('puts test-case link fields in metadata, where the test-case reducer applies them', () => {
    expect(storeUpdate('test-case', { title: 'T', status: 'draft', relatedRequirements: ['FR-1'] }))
      .toEqual({ title: 'T', status: 'draft', metadata: { relatedRequirements: ['FR-1'] } });
    expect(storeUpdate('test-case', { relatedRequirements: [] })).toEqual({ metadata: { relatedRequirements: [] } });
  });

  it('passes epic and story changes through unchanged', () => {
    expect(storeUpdate('story', { requirementRefs: ['FR-1'] })).toEqual({ requirementRefs: ['FR-1'] });
  });
});

describe('traceabilityFilterFor', () => {
  it('sends requirement coverage gaps to the gaps filter and failures to the failing one', () => {
    expect(traceabilityFilterFor('unverified-requirement')).toBe('gaps');
    expect(traceabilityFilterFor('unimplemented-requirement')).toBe('gaps');
    expect(traceabilityFilterFor('unproven-requirement')).toBe('failing');
    expect(traceabilityFilterFor('failing-test-case')).toBe('failing');
    expect(traceabilityFilterFor('duplicate-id')).toBeUndefined();
  });
});

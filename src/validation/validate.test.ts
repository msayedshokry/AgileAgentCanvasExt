// ─── Unit tests: project validation rules and queries ───────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { validateProject } from './validate';
import { buildProjectIndex } from './project-index';
import { traceElement, unimplementedRequirements, unverifiedRequirements } from './queries';

type Loose = Record<string, unknown>;

function project(parts: { functional?: Loose[]; nonFunctional?: Loose[]; additional?: Loose[]; epics?: Loose[]; testCases?: Loose[] }): BmadArtifacts {
  return {
    projectName: 'T',
    currentStep: 'vision',
    requirements: {
      functional: parts.functional ?? [],
      nonFunctional: parts.nonFunctional ?? [],
      additional: parts.additional ?? [],
    },
    epics: parts.epics ?? [],
    testCases: parts.testCases ?? [],
  } as unknown as BmadArtifacts;
}

const ac = [{ id: 'AC-1', given: 'g', when: 'w', then: 't' }];

/** A small, fully consistent project: one requirement, epic, story and test. */
function cleanProject(overrides: { story?: Loose; epic?: Loose; req?: Loose; test?: Loose } = {}): BmadArtifacts {
  return project({
    functional: [{ id: 'FR-1', title: 'Order', ...overrides.req }],
    epics: [{
      id: 'EPIC-1', title: 'Ordering', status: 'in-progress', functionalRequirements: ['FR-1'],
      stories: [{ id: 'S-1.1', title: 'Place order', status: 'in-progress', acceptanceCriteria: ac, requirementRefs: ['FR-1'], ...overrides.story }],
      ...overrides.epic,
    }],
    testCases: [{ id: 'TC-1', title: 'Order two products', status: 'passed', relatedRequirements: ['FR-1'], storyId: 'S-1.1', ...overrides.test }],
  });
}

function ruleIds(state: BmadArtifacts): string[] {
  return validateProject(state).findings.map(f => `${f.severity}:${f.ruleId}:${f.artifactId}`);
}

describe('validateProject', () => {
  it('reports nothing for a consistent project', () => {
    const report = validateProject(cleanProject());
    expect(report.findings).toEqual([]);
    expect(report.counts).toEqual({ error: 0, warning: 0 });
    expect(report.artifactCount).toBe(4);
  });

  it('warns when an active requirement has no test case (verification method test or unset)', () => {
    const state = cleanProject({ test: { relatedRequirements: [] , storyId: 'S-1.1' } });
    expect(ruleIds(state)).toContain('warning:unverified-requirement:FR-1');
  });

  it('does not warn about verification for draft requirements or non-test verification methods', () => {
    expect(ruleIds(cleanProject({ req: { status: 'draft' }, test: { relatedRequirements: [] } })))
      .not.toContain('warning:unverified-requirement:FR-1');
    expect(ruleIds(cleanProject({ req: { verificationMethod: 'inspection' }, test: { relatedRequirements: [] } })))
      .not.toContain('warning:unverified-requirement:FR-1');
  });

  it('warns when no epic or story implements a requirement', () => {
    const state = cleanProject({ epic: { functionalRequirements: [] }, story: { requirementRefs: [] } });
    expect(ruleIds(state)).toContain('warning:unimplemented-requirement:FR-1');
  });

  it('counts requirement.relatedEpics as an implementing link', () => {
    const state = cleanProject({ epic: { functionalRequirements: [] }, story: { requirementRefs: [] }, req: { relatedEpics: ['EPIC-1'] } });
    expect(ruleIds(state)).not.toContain('warning:unimplemented-requirement:FR-1');
  });

  it('errors on references that do not resolve', () => {
    const state = cleanProject({ story: { requirementRefs: ['FR-1', 'FR-9'], dependencies: { blockedBy: ['S-404'] } }, test: { relatedRequirements: ['FR-1', 'NFR-7'] } });
    const report = validateProject(state);
    const dangling = report.findings.filter(f => f.ruleId === 'dangling-reference').map(f => f.message);
    expect(dangling).toEqual([
      'requirementRefs points to FR-9, which does not exist',
      'dependencies.blockedBy points to S-404, which does not exist',
      'relatedRequirements points to NFR-7, which does not exist',
    ]);
    expect(report.counts.error).toBe(3);
  });

  it('resolves short story and epic ids the way the extension does', () => {
    const state = cleanProject({ test: { storyId: '1.1', epicId: '1' } });
    expect(ruleIds(state).filter(r => r.includes('dangling'))).toEqual([]);
  });

  it('ignores free-text entries in epic requirement lists', () => {
    const state = cleanProject({ epic: { functionalRequirements: ['FR-1', 'Users can reorder past orders'] } });
    expect(ruleIds(state)).toEqual([]);
  });

  it('errors when a committed story sits under a draft epic', () => {
    const state = cleanProject({ epic: { status: 'draft' } });
    const f = validateProject(state).findings.find(x => x.ruleId === 'status-order');
    expect(f).toMatchObject({ severity: 'error', artifactId: 'S-1.1' });
    expect(f?.message).toBe('Story is "in-progress" but its epic EPIC-1 is "draft"');
  });

  it('errors when a started story has a blocker that is not done', () => {
    const state = project({
      functional: [{ id: 'FR-1', title: 'R' }],
      epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
        { id: 'S-1.1', title: 'A', status: 'ready-for-dev', acceptanceCriteria: ac },
        { id: 'S-1.2', title: 'B', status: 'in-progress', acceptanceCriteria: ac, dependencies: { blockedBy: [{ storyId: 'S-1.1' }] } },
      ] }],
      testCases: [{ id: 'TC-1', title: 'T', relatedRequirements: ['FR-1'] }],
    });
    const f = validateProject(state).findings.find(x => x.ruleId === 'status-order');
    expect(f?.message).toBe('Story is "in-progress" but its blocker S-1.1 is "ready-for-dev" (must be done)');
  });

  it('warns about epics without stories, stories without acceptance criteria, and orphan test cases', () => {
    const state = project({
      functional: [{ id: 'FR-1', title: 'R' }],
      epics: [
        { id: 'EPIC-1', title: 'E', status: 'draft', functionalRequirements: ['FR-1'], stories: [{ id: 'S-1.1', title: 'A', status: 'draft' }] },
        { id: 'EPIC-2', title: 'Empty', status: 'draft', stories: [] },
      ],
      testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }, { id: 'TC-2', title: 'Loose' }],
    });
    expect(ruleIds(state)).toEqual([
      'warning:epic-without-stories:EPIC-2',
      'warning:story-without-acceptance-criteria:S-1.1',
      'warning:orphan-test-case:TC-2',
    ]);
  });

  it('survives malformed, LLM-written shapes without throwing or inventing findings', () => {
    const state = cleanProject({
      story: { requirementRefs: 'FR-1', dependencies: { blockedBy: { storyId: 'S-9' } } },
      req: { relatedEpics: 'EPIC-1', relatedStories: 42 },
      test: { relatedRequirements: 'FR-1' },
    });
    expect(() => validateProject(state)).not.toThrow();
    expect(ruleIds(state).filter(r => r.includes('dangling'))).toEqual([]);
  });

  it('does not report status order when the epic has no status at all', () => {
    expect(ruleIds(cleanProject({ epic: { status: undefined } })).filter(r => r.includes('status-order'))).toEqual([]);
  });

  it('errors on duplicate story or epic ids', () => {
    const state = cleanProject();
    const epic = state.epics![0];
    const dup = { ...state, epics: [{ ...epic, stories: [...epic.stories, { ...epic.stories[0], title: 'Copy' }] }, { ...epic, stories: [] }] } as typeof state;
    expect(ruleIds(dup).filter(r => r.includes('duplicate-id'))).toEqual(['error:duplicate-id:EPIC-1', 'error:duplicate-id:S-1.1']);
  });

  it('reports a test case whose only link is broken as dangling, not also as orphan', () => {
    const state = cleanProject({ test: { relatedRequirements: ['FR-9'], storyId: undefined } });
    const ids = ruleIds(state);
    expect(ids).toContain('error:dangling-reference:TC-1');
    expect(ids).not.toContain('warning:orphan-test-case:TC-1');
  });

  it('lists errors before warnings and gives each finding a fix hint', () => {
    const state = cleanProject({ epic: { status: 'draft' }, test: { relatedRequirements: [] } });
    const report = validateProject(state);
    expect(report.findings.map(f => f.severity)).toEqual(['error', 'warning']);
    expect(report.findings.every(f => f.hint.length > 0)).toBe(true);
  });
});

describe('queries', () => {
  it('unverifiedRequirements lists active test-verified requirements with no test case', () => {
    const state = project({
      functional: [{ id: 'FR-1', title: 'A' }, { id: 'FR-2', title: 'B', status: 'draft' }],
      nonFunctional: [{ id: 'NFR-1', title: 'Fast', verificationMethod: 'test' }],
      additional: [{ id: 'ADD-1', title: 'Audit' }],
      testCases: [{ id: 'TC-1', title: 'T', relatedRequirements: ['FR-1'] }],
    });
    expect(unverifiedRequirements(buildProjectIndex(state)).map(r => r.id)).toEqual(['NFR-1', 'ADD-1']);
  });

  it('unimplementedRequirements lists requirements no epic or story covers', () => {
    const state = cleanProject();
    const withExtra = { ...state, requirements: { ...state.requirements!, additional: [{ id: 'ADD-1', title: 'Audit', description: '', category: 'c' }] } };
    expect(unimplementedRequirements(buildProjectIndex(withExtra)).map(r => r.id)).toEqual(['ADD-1']);
  });

  it('traceElement walks upstream and downstream transitively', () => {
    const index = buildProjectIndex(cleanProject());
    const rows = traceElement(index, 'FR-1');
    expect(rows?.map(r => `${r.direction} ${r.id} ${r.type}`)).toEqual([
      'downstream EPIC-1 epic',
      'downstream S-1.1 story',
      'downstream TC-1 test-case',
    ]);
    expect(traceElement(index, 'TC-1')?.map(r => `${r.direction} ${r.id}`)).toEqual([
      'upstream FR-1',
      'upstream S-1.1',
      'upstream EPIC-1',
    ]);
  });

  it("traceElement does not mix an epic's other stories into a requirement's trace", () => {
    // EPIC-1 lists FR-1 and FR-2; S-1.2 implements only FR-2; TC-9 verifies S-1.2.
    const state = project({
      functional: [{ id: 'FR-1', title: 'A' }, { id: 'FR-2', title: 'B' }],
      epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1', 'FR-2'], stories: [
        { id: 'S-1.1', title: 'A', status: 'draft', acceptanceCriteria: ac, requirementRefs: ['FR-1'] },
        { id: 'S-1.2', title: 'B', status: 'draft', acceptanceCriteria: ac, requirementRefs: ['FR-2'] },
      ] }],
      testCases: [{ id: 'TC-9', title: 'T', storyId: 'S-1.2' }],
    });
    const index = buildProjectIndex(state);
    expect(traceElement(index, 'FR-1')?.map(r => r.id)).toEqual(['EPIC-1', 'S-1.1']);
    expect(traceElement(index, 'TC-9')?.map(r => r.id)).toEqual(['S-1.2', 'FR-2', 'EPIC-1']);
    expect(traceElement(index, 'EPIC-1')?.filter(r => r.direction === 'downstream').map(r => r.id)).toEqual(['S-1.1', 'S-1.2', 'TC-9']);
  });

  it('traceElement returns null for an unknown id', () => {
    expect(traceElement(buildProjectIndex(cleanProject()), 'NOPE')).toBeNull();
  });
});

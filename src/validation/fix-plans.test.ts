// ─── Unit tests: fix plans for validation findings ──────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { validateProject } from './validate';
import { planFix } from './fix-plans';
import type { FixContext } from './fix-plans';

const ac = [{ id: 'AC-1' }];

function state(): BmadArtifacts {
  return {
    projectName: 'T', currentStep: 'vision',
    requirements: { functional: [{ id: 'FR-1', title: 'A' }], nonFunctional: [], additional: [] },
    epics: [{
      id: 'EPIC-1', title: 'E', status: 'draft', functionalRequirements: ['FR-1'],
      useCases: [{ id: 'UC-1', title: 'U', relatedRequirements: ['FR-1', 'FR-9'], relatedEpic: 'EPIC-7' }],
      stories: [
        { id: 'S-1.1', title: 'S', status: 'in-progress', acceptanceCriteria: ac, requirementRefs: ['FR-1'],
          devAgentRecord: { agentModel: 'm', filesModified: ['src/a.ts', { path: 'src/gone.ts', action: 'modified' }] } },
      ],
    }],
    testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }],
    architecture: { decisions: [{ id: 'ADR-1', title: 'D', status: 'accepted', relatedRequirements: ['FR-1', 'NFR-9'] }] },
  } as unknown as BmadArtifacts;
}

function ctxFor(s: BmadArtifacts): FixContext {
  const index = buildProjectIndex(s);
  return {
    artifact: (id) => index.lookup(id)?.artifact as Record<string, unknown> | undefined,
    decisions: () => s.architecture!.decisions,
  };
}

function plans(s: BmadArtifacts, fileExists = (p: string) => p === 'src/a.ts') {
  const ctx = ctxFor(s);
  return validateProject(s, { fileExists }).findings
    .map(f => planFix(f, ctx))
    .filter(Boolean)
    .map(p => ({ title: p!.title, target: `${p!.storeType}/${p!.storeId}`, update: p!.update }));
}

describe('planFix', () => {
  it('plans a fix for each broken reference, impossible status and missing file it can repair', () => {
    expect(plans(state())).toEqual([
      { title: 'Remove the reference to NFR-9 from ADR-1', target: 'architecture/architecture',
        update: { metadata: { decisions: [{ id: 'ADR-1', title: 'D', status: 'accepted', relatedRequirements: ['FR-1'] }] } } },
      { title: 'Remove the reference to FR-9 from UC-1', target: 'use-case/UC-1', update: { metadata: { relatedRequirements: ['FR-1'] } } },
      { title: 'Remove the reference to EPIC-7 from UC-1', target: 'use-case/UC-1', update: { metadata: { relatedEpic: undefined } } },
      { title: 'Move S-1.1 back to backlog', target: 'story/S-1.1', update: { status: 'backlog' } },
      { title: "Remove src/gone.ts from S-1.1's changed files", target: 'story/S-1.1',
        update: { devAgentRecord: { agentModel: 'm', filesModified: ['src/a.ts'] } } },
    ]);
  });

  it('suggests ready-for-dev for a started story whose blocker is not done', () => {
    const s = state();
    const epic = s.epics![0];
    const next = { ...s, epics: [{ ...epic, status: 'in-progress', useCases: [], stories: [
      { ...epic.stories[0], devAgentRecord: undefined },
      { id: 'S-1.2', title: 'B', status: 'review', acceptanceCriteria: ac, dependencies: { blockedBy: ['S-1.1'] } },
    ] }], architecture: { decisions: [] } } as unknown as BmadArtifacts;
    expect(plans(next).map(p => p.title)).toEqual(['Move S-1.2 back to ready-for-dev']);
  });
});

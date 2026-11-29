// ─── Unit tests: relational guards (cross-artifact transition preconditions) ─

import { describe, it, expect } from 'vitest';
import { evaluateStoryRelations, createStoryRelationsPolicy } from './relational-guards';
import type { ArtifactLookup, ArtifactRef } from './relational-guards';
import type { EvaluationContext } from './policy-engine';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeLookup(entries: Record<string, ArtifactRef>): ArtifactLookup {
  return (id: string) => entries[id] ?? null;
}

const approvedEpic: ArtifactRef = { type: 'epic', artifact: { id: 'EPIC-1', status: 'ready' } };
const draftEpic: ArtifactRef = { type: 'epic', artifact: { id: 'EPIC-1', status: 'draft' } };
const doneBlocker: ArtifactRef = { type: 'story', artifact: { id: 'S-0', status: 'done' } };
const openBlocker: ArtifactRef = { type: 'story', artifact: { id: 'S-0', status: 'in-progress' } };
const requirement: ArtifactRef = { type: 'requirement', artifact: { id: 'FR-1' } };

function story(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'S-1', status: 'backlog', epicId: 'EPIC-1', ...overrides };
}

// ── evaluateStoryRelations ───────────────────────────────────────────────────

describe('evaluateStoryRelations — parent epic', () => {
  it('passes when the parent epic is past draft', () => {
    const result = evaluateStoryRelations(story(), 'ready-for-dev', makeLookup({ 'EPIC-1': approvedEpic }));
    expect(result).toEqual([]);
  });

  it('fails when the parent epic is still draft', () => {
    const result = evaluateStoryRelations(story(), 'ready-for-dev', makeLookup({ 'EPIC-1': draftEpic }));
    expect(result).toEqual([
      'Parent epic EPIC-1 is "draft"; it must be past draft/backlog before a story moves to "ready-for-dev"',
    ]);
  });

  it('fails when the story has no parent epic', () => {
    const result = evaluateStoryRelations(story({ epicId: undefined }), 'ready-for-dev', makeLookup({}));
    expect(result).toEqual(['Story has no parent epic; link it to an epic before moving to "ready-for-dev"']);
  });

  it('fails when the parent epic id does not resolve', () => {
    const result = evaluateStoryRelations(story(), 'ready-for-dev', makeLookup({}));
    expect(result).toEqual(['Parent epic EPIC-1 does not exist']);
  });

  it('does not check anything when moving to a non-committed status', () => {
    const result = evaluateStoryRelations(story({ epicId: undefined }), 'backlog', makeLookup({}));
    expect(result).toEqual([]);
  });
});

describe('evaluateStoryRelations — blockers', () => {
  const lookupWith = (blocker: ArtifactRef) => makeLookup({ 'EPIC-1': approvedEpic, 'S-0': blocker });

  it('fails moving to in-progress while a blocking story is not done', () => {
    const s = story({ status: 'ready-for-dev', dependencies: { blockedBy: ['S-0'] } });
    expect(evaluateStoryRelations(s, 'in-progress', lookupWith(openBlocker))).toEqual([
      'Blocked by S-0, which is "in-progress" (must be done)',
    ]);
  });

  it('accepts the rich { storyId } blocker form and passes when the blocker is done', () => {
    const s = story({ status: 'ready-for-dev', dependencies: { blockedBy: [{ storyId: 'S-0' }] } });
    expect(evaluateStoryRelations(s, 'in-progress', lookupWith(doneBlocker))).toEqual([]);
  });

  it('reports a blocker that does not exist', () => {
    const s = story({ status: 'ready-for-dev', dependencies: { blockedBy: ['S-404'] } });
    expect(evaluateStoryRelations(s, 'in-progress', lookupWith(doneBlocker))).toEqual([
      'Blocked by S-404, which does not exist',
    ]);
  });

  it('ignores blockers when only moving to ready-for-dev', () => {
    const s = story({ dependencies: { blockedBy: ['S-0'] } });
    expect(evaluateStoryRelations(s, 'ready-for-dev', lookupWith(openBlocker))).toEqual([]);
  });
});

describe('evaluateStoryRelations — requirement references', () => {
  it('reports requirementRefs that do not resolve', () => {
    const s = story({ requirementRefs: ['FR-1', 'FR-9'] });
    const lookup = makeLookup({ 'EPIC-1': approvedEpic, 'FR-1': requirement });
    expect(evaluateStoryRelations(s, 'ready-for-dev', lookup)).toEqual([
      'Requirement reference FR-9 does not exist',
    ]);
  });
});

// ── createStoryRelationsPolicy ───────────────────────────────────────────────

describe('createStoryRelationsPolicy', () => {
  const lookup = makeLookup({ 'EPIC-1': draftEpic });

  function ctx(overrides: Partial<EvaluationContext> = {}): EvaluationContext {
    return {
      artifactType: 'story',
      artifactId: 'S-1',
      artifact: story(),
      lookup,
      transition: { from: 'backlog', to: 'ready-for-dev' },
      ...overrides,
    };
  }

  it('is a blocking pre-flight policy scoped to stories', () => {
    const policy = createStoryRelationsPolicy(() => true);
    expect(policy).toMatchObject({ id: 'story-relations', type: 'pre-flight', artifactType: 'story', severity: 'blocking' });
  });

  it('returns failures for a transition with unmet relations', async () => {
    const policy = createStoryRelationsPolicy(() => true);
    expect(await policy.evaluate(ctx())).toHaveLength(1);
  });

  it('passes when disabled', async () => {
    const policy = createStoryRelationsPolicy(() => false);
    expect(await policy.evaluate(ctx())).toBeNull();
  });

  it('passes when no lookup is supplied', async () => {
    const policy = createStoryRelationsPolicy(() => true);
    expect(await policy.evaluate(ctx({ lookup: undefined }))).toBeNull();
  });

  it('passes when the status is not changing (plain edits are not gated)', async () => {
    const policy = createStoryRelationsPolicy(() => true);
    expect(await policy.evaluate(ctx({ transition: { from: 'ready-for-dev', to: 'ready-for-dev' } }))).toBeNull();
    expect(await policy.evaluate(ctx({ transition: undefined }))).toBeNull();
  });
});

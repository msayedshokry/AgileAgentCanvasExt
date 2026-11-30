// ─── Unit tests: draft test cases for untested findings ─────────────────────

import { describe, it, expect, vi } from 'vitest';
import { createDraftTestCase, draftTestsForStory, planDraftTest } from './draft-test-case';
import type { ValidationFinding } from './types';

const story = {
  id: 'S-1.1', requirementRefs: ['FR-1', 'FR-2'],
  acceptanceCriteria: [{ id: 'AC-1', given: 'a cart', when: 'I pay', then: 'the order is placed' }, { id: 'AC-2' }],
};
const ctx = { artifact: (id: string) => (id === 'S-1.1' ? story : id === 'FR-1' ? { title: 'Order' } : undefined) };
const finding = (over: Partial<ValidationFinding>): ValidationFinding =>
  ({ severity: 'warning', artifactType: 'story', message: 'm', hint: 'h', ...over } as ValidationFinding);

describe('planDraftTest', () => {
  it('drafts a test case for an untested requirement', () => {
    expect(planDraftTest(finding({ ruleId: 'unverified-requirement', artifactId: 'FR-1' }), ctx)).toEqual({
      title: 'Create a draft test case for FR-1', key: 'FR-1',
      fields: { title: 'Verify Order', status: 'draft', relatedRequirements: ['FR-1'] },
    });
  });

  it("drafts a test case for an untested criterion, linked to the criterion and its story only (not the story's requirements)", () => {
    const f = finding({ ruleId: 'untested-acceptance-criterion', artifactId: 'S-1.1', ref: { field: 'acceptanceCriteria', target: 'AC-1' } });
    expect(planDraftTest(f, ctx)).toEqual({
      title: 'Create a draft test case for AC-1 of S-1.1', key: 'S-1.1 AC-1',
      fields: { title: 'Verify S-1.1 AC-1: the order is placed', status: 'draft', storyId: 'S-1.1', relatedRequirements: ['AC-1'] },
    });
    const bare = { ...f, ref: { field: 'acceptanceCriteria', target: 'AC-2' } };
    expect(planDraftTest(bare, ctx)?.fields.title).toBe('Verify S-1.1 AC-2');
  });

  it('has no draft for other rules', () => {
    expect(planDraftTest(finding({ ruleId: 'dangling-reference', artifactId: 'S-1.1' }), ctx)).toBeNull();
  });
});

describe('createDraftTestCase', () => {
  const plan = { title: 't', key: 'FR-1', fields: { title: 'Verify', status: 'draft', relatedRequirements: ['FR-1'] } };

  it('creates the test case with its fields (non-reducer fields in metadata)', async () => {
    const store = { createTestCase: () => ({ id: 'TC-7' }), updateArtifact: vi.fn(async () => undefined), deleteArtifact: vi.fn() };
    expect(await createDraftTestCase(store as never, plan)).toBe('TC-7');
    expect(store.updateArtifact).toHaveBeenCalledWith('test-case', 'TC-7', { title: 'Verify', status: 'draft', metadata: { relatedRequirements: ['FR-1'] } });
  });

  it('creates one draft per finding at a time: a second call meanwhile gets null', async () => {
    let release!: () => void;
    const store = {
      createTestCase: vi.fn(() => ({ id: 'TC-7' })),
      updateArtifact: () => new Promise<void>(r => { release = r; }),
      deleteArtifact: vi.fn(),
    };
    const first = createDraftTestCase(store as never, plan);
    expect(await createDraftTestCase(store as never, plan)).toBeNull();
    release();
    expect(await first).toBe('TC-7');
    expect(store.createTestCase).toHaveBeenCalledTimes(1);
  });

  it('removes the empty test case when filling it in fails', async () => {
    const store = {
      createTestCase: () => ({ id: 'TC-7' }),
      updateArtifact: async () => { throw new Error('disk full'); },
      deleteArtifact: vi.fn(async () => undefined),
    };
    await expect(createDraftTestCase(store as never, plan)).rejects.toThrow('disk full');
    expect(store.deleteArtifact).toHaveBeenCalledWith('test-case', 'TC-7');
  });
});

describe('draftTestsForStory', () => {
  it("drafts one test case per untested requirement the story traces to, and none for other stories' requirements", async () => {
    let n = 0;
    const store = { createTestCase: vi.fn(() => ({ id: `TC-${++n}` })), updateArtifact: vi.fn(async () => undefined), deleteArtifact: vi.fn() };
    const findings = [
      finding({ ruleId: 'unverified-requirement', artifactId: 'FR-1' }),
      finding({ ruleId: 'unverified-requirement', artifactId: 'FR-7' }),
      finding({ ruleId: 'dangling-reference', artifactId: 'FR-2' }),
    ];
    expect(await draftTestsForStory(store as never, 'S-1.1', findings, ctx)).toEqual(['TC-1']);
    expect(store.createTestCase).toHaveBeenCalledWith('S-1.1'); // lands in the story's epic file
    expect(store.updateArtifact).toHaveBeenCalledWith('test-case', 'TC-1', { title: 'Verify Order', status: 'draft', metadata: { relatedRequirements: ['FR-1'], storyId: 'S-1.1' } });
  });

  it('drafts nothing when every traced requirement is covered', async () => {
    const store = { createTestCase: vi.fn(), updateArtifact: vi.fn(), deleteArtifact: vi.fn() };
    expect(await draftTestsForStory(store as never, 'S-1.1', [], ctx)).toEqual([]);
    expect(store.createTestCase).not.toHaveBeenCalled();
  });
});

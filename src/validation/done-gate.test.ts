// ─── Unit tests: "validation clean before Done" policy ──────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import type { EvaluationContext } from '../harness/policy-engine';
import { blockingTestIdsForStory, createDoneGatePolicy, failingTestFixRequests, isEmptyDraft } from './done-gate';
import { setValidationConfig } from './config';

function state(overrides: { testReqs?: string[]; storyRefs?: string[]; testStatus?: string } = {}): BmadArtifacts {
  return {
    projectName: 'T',
    currentStep: 'vision',
    requirements: { functional: [{ id: 'FR-1', title: 'Order' }, { id: 'FR-2', title: 'Refund' }], nonFunctional: [], additional: [] },
    epics: [{
      id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1', 'FR-2'],
      stories: [{ id: 'S-1.1', title: 'Place order', status: 'review', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: overrides.storyRefs ?? ['FR-1'] }],
    }],
    testCases: [{ id: 'TC-1', title: 'T', status: overrides.testStatus ?? 'passed', relatedRequirements: overrides.testReqs ?? ['FR-1'] }],
  } as unknown as BmadArtifacts;
}

function ctx(s: BmadArtifacts, to = 'done', from = 'review'): EvaluationContext {
  const story = s.epics![0].stories[0];
  return {
    artifactType: 'story',
    artifactId: story.id,
    artifact: { ...story, status: to },
    transition: { from, to },
    projectState: () => s,
  };
}

describe('createDoneGatePolicy', () => {
  const policy = createDoneGatePolicy(() => true);

  it('is a blocking pre-flight policy for stories', () => {
    expect(policy).toMatchObject({ id: 'story-done-validation', type: 'pre-flight', severity: 'blocking', artifactType: 'story' });
  });

  it('passes when the story is clean and its requirements are tested', async () => {
    expect(await policy.evaluate(ctx(state()))).toBeNull();
  });

  it('blocks Done while a requirement the story implements has no test case', async () => {
    expect(await policy.evaluate(ctx(state({ storyRefs: ['FR-1', 'FR-2'] })))).toEqual([
      'Requirement FR-2 ("Refund") has no test case verifying it',
    ]);
  });

  it('blocks Done while the story itself has validation errors', async () => {
    const failures = await policy.evaluate(ctx(state({ storyRefs: ['FR-1', 'FR-9'] })));
    expect(failures).toEqual(['requirementRefs points to FR-9, which does not exist']);
  });

  it('judges the story as it will be: a blocker that is not done stops a jump to done', async () => {
    const s = state();
    const epic = s.epics![0];
    const withBlocker = {
      ...s,
      epics: [{ ...epic, stories: [
        { ...epic.stories[0], status: 'ready-for-dev', dependencies: { blockedBy: ['S-1.2'] } },
        { id: 'S-1.2', title: 'Blocker', status: 'in-progress', acceptanceCriteria: [{ id: 'AC-2' }] },
      ] }],
    } as unknown as BmadArtifacts;
    expect(await policy.evaluate(ctx(withBlocker, 'done', 'ready-for-dev'))).toEqual([
      'Story is "done" but its blocker S-1.2 is "in-progress" (must be done)',
    ]);
  });

  it('uses the requirementRefs being saved, not the stored ones', async () => {
    const c = ctx(state());
    expect(await policy.evaluate({ ...c, artifact: { ...c.artifact, requirementRefs: ['FR-1', 'FR-2'] } })).toEqual([
      'Requirement FR-2 ("Refund") has no test case verifying it',
    ]);
  });

  it('only applies to moves into done/complete', async () => {
    expect(await policy.evaluate(ctx(state({ storyRefs: ['FR-2'] }), 'review', 'in-progress'))).toBeNull();
    expect(await policy.evaluate(ctx(state({ storyRefs: ['FR-2'] }), 'complete'))).not.toBeNull();
  });

  it('blocks Done while a test of the story or its requirements is failing', async () => {
    expect(await policy.evaluate(ctx(state({ testStatus: 'failed' })))).toEqual(['Test case TC-1 ("T") is failing']);
  });

  it('blocks Done while a requirement is covered only by an empty draft test case', async () => {
    expect(await policy.evaluate(ctx(state({ testStatus: 'draft' })))).toEqual([
      'Requirement FR-1 ("Order") is covered only by empty draft test case TC-1: describe what it checks',
    ]);
  });

  it('lets an empty draft count when the project turns that check off', async () => {
    expect(await createDoneGatePolicy(() => true, () => false).evaluate(ctx(state({ testStatus: 'draft' })))).toBeNull();
  });

  it('accepts a draft test case once it says what to check', async () => {
    const s = state({ testStatus: 'draft' });
    const filled = { ...s, testCases: [{ ...s.testCases![0], steps: [{ given: 'a cart', when: 'I pay', then: 'the order is placed' }] }] } as unknown as BmadArtifacts;
    expect(await policy.evaluate(ctx(filled))).toBeNull();
  });

  it('skips a check whose rule the project turned off, and blocks on rules raised to error', async () => {
    setValidationConfig({ rules: { 'failing-test-case': 'off', 'unverified-requirement': 'off' } });
    try {
      expect(await policy.evaluate(ctx(state({ testStatus: 'failed', storyRefs: ['FR-1', 'FR-2'] })))).toBeNull();
      setValidationConfig({ rules: { 'done-story-without-code': 'error' } });
      expect(await policy.evaluate(ctx(state()))).toEqual(['Story "Place order" is done but lists no changed files']);
    } finally {
      setValidationConfig({});
    }
  });

  it('passes when disabled or when there is no project state', async () => {
    expect(await createDoneGatePolicy(() => false).evaluate(ctx(state({ storyRefs: ['FR-2'] })))).toBeNull();
    expect(await policy.evaluate({ ...ctx(state({ storyRefs: ['FR-2'] })), projectState: undefined })).toBeNull();
  });
});

describe('blockingTestIdsForStory', () => {
  it("lists the failing test cases and empty drafts of the story's requirements", () => {
    expect(blockingTestIdsForStory(state({ testStatus: 'failed' }), 'S-1.1')).toEqual(['TC-1']);
    expect(blockingTestIdsForStory(state({ testStatus: 'draft' }), 'S-1.1')).toEqual(['TC-1']);
  });

  it('is empty when the tests pass or verify other requirements', () => {
    expect(blockingTestIdsForStory(state(), 'S-1.1')).toEqual([]);
    expect(blockingTestIdsForStory(state({ testStatus: 'failed', testReqs: ['FR-2'] }), 'S-1.1')).toEqual([]);
  });
});

describe('isEmptyDraft', () => {
  it('is a draft with no description, steps, expected result or runs', () => {
    const tc = { id: 'TC-1', title: 'T', status: 'draft' } as never;
    expect(isEmptyDraft(tc)).toBe(true);
    expect(isEmptyDraft({ ...(tc as object), expectedResult: 'Order placed' } as never)).toBe(false);
    expect(isEmptyDraft({ ...(tc as object), description: 'Pay for a cart; the order is placed' } as never)).toBe(false);
    expect(isEmptyDraft({ ...(tc as object), description: '  ' } as never)).toBe(true);
    expect(isEmptyDraft({ ...(tc as object), lastRunAt: '2026-11-30T10:00:00Z' } as never)).toBe(false);
    expect(isEmptyDraft({ ...(tc as object), status: 'ready' } as never)).toBe(false);
  });
});

describe('failingTestFixRequests', () => {
  it('names each failing test case and how to re-check it', () => {
    const s = state({ testStatus: 'failed' });
    const automated = { ...s, testCases: [{ ...s.testCases![0], automatedIn: ['test/order.test.js'] }] } as unknown as BmadArtifacts;
    expect(failingTestFixRequests(automated, 'S-1.1')).toEqual([{
      failing_criterion: 'Test case TC-1 ("T") is failing', files_involved: ['test/order.test.js'], reverify_with: 'Run the tests in test/order.test.js',
    }]);
    expect(failingTestFixRequests(state({ testStatus: 'failed' }), 'S-1.1')[0].reverify_with).toBe('Re-run test case TC-1');
    expect(failingTestFixRequests(state(), 'S-1.1')).toEqual([]);
  });
});

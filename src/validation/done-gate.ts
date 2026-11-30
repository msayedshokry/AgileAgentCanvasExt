// ─── "Validation clean before Done" policy ──────────────────────────────────
// A story may only move to done/complete when project validation reports no
// errors on it, every requirement it implements has a test case verifying
// it (an empty draft does not count), and none of its tests (or its requirements' tests) is failing. A check
// whose rule the project turned off is skipped. On by default; turn it off
// with `agileagentcanvas.harness.doneRequiresValidation`. Whether an empty
// draft test case counts: `agileagentcanvas.harness.doneRejectsEmptyDrafts`.

import type { HarnessPolicy } from '../harness/policy-engine';
import type { BmadArtifacts, Story, TestCase } from '../types';
import { DONE_STATUSES } from '../harness/relational-guards';
import { buildProjectIndex, stringList, testFailed } from './project-index';
import type { ProjectIndex } from './project-index';
import { testCasesByRequirement, unverifiedRequirements } from './queries';
import { ruleSetting, validateIndex } from './validate';

/** Failing test cases that verify the story itself or one of its requirements. */
function failingTestsOf(index: ProjectIndex, storyId: string, refs: ReadonlySet<string>): Readonly<TestCase>[] {
  return [...index.testCases.values()]
    .filter(tc => testFailed(tc) && (
      (typeof tc.storyId === 'string' && index.resolveStoryId(tc.storyId) === storyId)
      || stringList(tc.relatedRequirements).some(id => refs.has(id))));
}

/** A draft nobody filled in: no description (the schema's place for steps), steps or expected result, and never run. */
export function isEmptyDraft(tc: Readonly<TestCase>): boolean {
  return String(tc.status ?? '').trim().toLowerCase() === 'draft'
    && !String(tc.description ?? '').trim()
    && !(Array.isArray(tc.steps) && tc.steps.length > 0)
    && !String(tc.expectedResult ?? '').trim()
    && !tc.lastRunAt && !(Array.isArray(tc.runHistory) && tc.runHistory.length > 0);
}

/** The story's requirements whose only test cases are empty drafts, with those drafts. */
function draftOnlyRequirements(index: ProjectIndex, refs: ReadonlySet<string>): { id: string; title: string; drafts: Readonly<TestCase>[] }[] {
  const byReq = testCasesByRequirement(index);
  return [...refs].flatMap(id => {
    const tests = byReq.get(id) ?? [];
    const req = index.requirements.get(id);
    if (!req || !tests.length || !tests.every(isEmptyDraft)) return [];
    return [{ id, title: String(req.data.title ?? id), drafts: tests }];
  });
}

/** Ids of the test cases to open when they keep the story from Done: failing ones and empty drafts. */
export function blockingTestIdsForStory(state: Readonly<BmadArtifacts>, storyId: string): string[] {
  const index = buildProjectIndex(state);
  const refs = new Set(stringList(index.stories.get(storyId)?.story.requirementRefs));
  const drafts = draftOnlyRequirements(index, refs).flatMap(r => r.drafts);
  return [...new Set([...failingTestsOf(index, storyId, refs), ...drafts].map(tc => String(tc.id)))];
}

/** What to send back to the agent for each failing test case of the story (its `fixRequests`). */
export function failingTestFixRequests(state: Readonly<BmadArtifacts>, storyId: string): Record<string, unknown>[] {
  const index = buildProjectIndex(state);
  const refs = new Set(stringList(index.stories.get(storyId)?.story.requirementRefs));
  return failingTestsOf(index, storyId, refs).map(tc => {
    const files = stringList(tc.automatedIn);
    return {
      failing_criterion: `Test case ${tc.id} ("${tc.title ?? tc.id}") is failing`,
      ...(files.length ? { files_involved: files } : {}),
      reverify_with: files.length ? `Run the tests in ${files.join(', ')}` : `Re-run test case ${tc.id}`,
    };
  });
}

/**
 * The project as it will be after the save: the stored story replaced by the
 * candidate (new status, requirementRefs, blockers…). Returns new objects.
 */
function withCandidateStory(state: Readonly<BmadArtifacts>, storyId: string, candidate: Readonly<Record<string, unknown>>): BmadArtifacts {
  // `epicId` is where the story lives, added by lookups — not a story field.
  const storyFields: Record<string, unknown> = { ...candidate };
  delete storyFields.epicId;
  const epics = (state.epics ?? []).map(epic => {
    if (!Array.isArray(epic.stories) || !epic.stories.some(s => s?.id === storyId)) return epic;
    return { ...epic, stories: epic.stories.map(s => (s?.id === storyId ? { ...s, ...storyFields } as Story : s)) };
  });
  return { ...state, epics } as BmadArtifacts;
}

export function createDoneGatePolicy(isEnabled: () => boolean, rejectsEmptyDrafts: () => boolean = () => true): HarnessPolicy {
  return {
    id: 'story-done-validation',
    name: 'Validation Clean Before Done',
    description: 'A story can only be done when it has no validation errors and its requirements have test cases',
    type: 'pre-flight',
    artifactType: 'story',
    severity: 'blocking',
    evaluate: async (ctx) => {
      const { transition, projectState } = ctx;
      if (!isEnabled() || !projectState || !transition || transition.from === transition.to) return null;
      if (!DONE_STATUSES.has(transition.to)) return null;

      const index = buildProjectIndex(withCandidateStory(projectState(), ctx.artifactId, ctx.artifact ?? {}));
      const ownErrors = validateIndex(index).findings
        .filter(f => f.severity === 'error' && f.artifactId === ctx.artifactId)
        .map(f => f.message);

      const refs = new Set(stringList(ctx.artifact?.requirementRefs));
      const untested = ruleSetting('unverified-requirement') === 'off' ? [] : unverifiedRequirements(index)
        .filter(r => refs.has(r.id))
        .map(r => `Requirement ${r.id} ("${r.title}") has no test case verifying it`);
      // A drafted test case only counts once it says what to check (a description, steps or an expected result).
      const draftOnly = ruleSetting('unverified-requirement') === 'off' || !rejectsEmptyDrafts() ? [] : draftOnlyRequirements(index, refs)
        .map(r => `Requirement ${r.id} ("${r.title}") is covered only by empty draft test case ${r.drafts.map(tc => tc.id).join(', ')}: describe what it checks`);
      const failing = ruleSetting('failing-test-case') === 'off' ? [] : failingTestsOf(index, ctx.artifactId, refs)
        .map(tc => `Test case ${tc.id} ("${tc.title ?? tc.id}") is failing`);

      const failures = [...new Set([...ownErrors, ...untested, ...draftOnly, ...failing])];
      return failures.length ? failures : null;
    },
  };
}

/**
 * What the Done gate would say now about moving the story to Done: its
 * reasons, empty when it would pass. Undefined when the story is gone or
 * already done (a stored refusal for it is stale).
 */
export async function doneGateReasonsNow(
  state: Readonly<BmadArtifacts>, storyId: string, rejectsEmptyDrafts: () => boolean = () => true,
): Promise<string[] | undefined> {
  const story = buildProjectIndex(state).stories.get(storyId)?.story;
  if (!story) return undefined;
  const status = String(story.status ?? '');
  if (DONE_STATUSES.has(status)) return undefined;
  const failures = await createDoneGatePolicy(() => true, rejectsEmptyDrafts).evaluate({
    artifactType: 'story', artifactId: storyId,
    artifact: { ...(story as unknown as Record<string, unknown>), status: 'done' },
    transition: { from: status, to: 'done' },
    projectState: () => state as BmadArtifacts,
  });
  return failures ?? [];
}

// ─── "Validation clean before Done" policy ──────────────────────────────────
// A story may only move to done/complete when project validation reports no
// errors on it, every requirement it implements has a test case verifying
// it, and none of its tests (or its requirements' tests) is failing. A check
// whose rule the project turned off is skipped. On by default; turn it off
// with `agileagentcanvas.harness.doneRequiresValidation`.

import type { HarnessPolicy } from '../harness/policy-engine';
import type { BmadArtifacts, Story } from '../types';
import { DONE_STATUSES } from '../harness/relational-guards';
import { buildProjectIndex, stringList, testFailed } from './project-index';
import type { ProjectIndex } from './project-index';
import { unverifiedRequirements } from './queries';
import { ruleSetting, validateIndex } from './validate';

/** Failing test cases that verify the story itself or one of its requirements. */
function failingTestsOf(index: ProjectIndex, storyId: string, refs: ReadonlySet<string>) {
  return [...index.testCases.values()]
    .filter(tc => testFailed(tc) && (
      (typeof tc.storyId === 'string' && index.resolveStoryId(tc.storyId) === storyId)
      || stringList(tc.relatedRequirements).some(id => refs.has(id))));
}

/** Ids of the failing test cases that keep the story from Done (the card's "Open failing test cases"). */
export function failingTestIdsForStory(state: Readonly<BmadArtifacts>, storyId: string): string[] {
  const index = buildProjectIndex(state);
  const refs = new Set(stringList(index.stories.get(storyId)?.story.requirementRefs));
  return failingTestsOf(index, storyId, refs).map(tc => String(tc.id));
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

export function createDoneGatePolicy(isEnabled: () => boolean): HarnessPolicy {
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
      const failing = ruleSetting('failing-test-case') === 'off' ? [] : failingTestsOf(index, ctx.artifactId, refs)
        .map(tc => `Test case ${tc.id} ("${tc.title ?? tc.id}") is failing`);

      const failures = [...new Set([...ownErrors, ...untested, ...failing])];
      return failures.length ? failures : null;
    },
  };
}

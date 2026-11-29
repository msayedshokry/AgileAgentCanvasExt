// ─── "Validation clean before Done" policy ──────────────────────────────────
// A story may only move to done/complete when project validation reports no
// errors on it and every requirement it implements has a test case verifying
// it. Opt-in via `agileagentcanvas.harness.doneRequiresValidation`.

import type { HarnessPolicy } from '../harness/policy-engine';
import type { BmadArtifacts, Story } from '../types';
import { DONE_STATUSES } from '../harness/relational-guards';
import { buildProjectIndex } from './project-index';
import { unverifiedRequirements } from './queries';
import { validateIndex } from './validate';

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

      const refs = new Set((ctx.artifact?.requirementRefs as unknown[] | undefined ?? []).filter((r): r is string => typeof r === 'string'));
      const untested = unverifiedRequirements(index)
        .filter(r => refs.has(r.id))
        .map(r => `Requirement ${r.id} ("${r.title}") has no test case verifying it`);

      const failures = [...ownErrors, ...untested];
      return failures.length ? failures : null;
    },
  };
}

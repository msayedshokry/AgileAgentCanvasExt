// ─── Relational Guards ──────────────────────────────────────────────────────
// Pre-flight policies that check an artifact's *relationships*, not just its
// own fields. A story may only move into a committed status when the
// artifacts it depends on are in an acceptable state:
//
//   • → ready-for-dev and beyond: parent epic exists and is past draft/backlog
//   • → in-progress and beyond:   every blockedBy story is done
//   • any committed status:       every requirementRefs id resolves
//
// The checks are deterministic graph lookups (no LLM). They only run on a
// status *change*, so ordinary edits to an already-committed story are not
// gated. On by default; turn off with `agileagentcanvas.harness.relationalGuards`.

import type { HarnessPolicy } from './policy-engine';

export interface ArtifactRef {
  type: string;
  artifact: Readonly<Record<string, unknown>>;
}

/** Resolves an artifact id to its type and data (e.g. ArtifactStore.findArtifactById). */
export type ArtifactLookup = (id: string) => ArtifactRef | null;

export interface StatusTransition {
  from?: string;
  to: string;
}

/** Statuses at or beyond "ready-for-dev": the story has been committed to. */
export const COMMITTED_STATUSES = new Set(['ready-for-dev', 'in-progress', 'in-review', 'review', 'done', 'complete']);
/** Statuses at or beyond "in-progress": work has started. */
export const STARTED_STATUSES = new Set(['in-progress', 'in-review', 'review', 'done', 'complete']);
export const DONE_STATUSES = new Set(['done', 'complete']);
export const EPIC_NOT_READY_STATUSES = new Set(['draft', 'backlog']);

/** Story id from a blockedBy entry (plain id or `{ storyId }`). */
export function blockerId(ref: unknown): string | null {
  if (typeof ref === 'string') return ref;
  if (ref && typeof ref === 'object' && typeof (ref as { storyId?: unknown }).storyId === 'string') {
    return (ref as { storyId: string }).storyId;
  }
  return null;
}

function checkParentEpic(story: Readonly<Record<string, unknown>>, target: string, lookup: ArtifactLookup): string[] {
  const epicId = typeof story.epicId === 'string' ? story.epicId : undefined;
  if (!epicId) return [`Story has no parent epic; link it to an epic before moving to "${target}"`];

  const epic = lookup(epicId);
  if (!epic || epic.type !== 'epic') return [`Parent epic ${epicId} does not exist`];

  const epicStatus = String(epic.artifact.status ?? 'draft');
  return EPIC_NOT_READY_STATUSES.has(epicStatus)
    ? [`Parent epic ${epicId} is "${epicStatus}"; it must be past draft/backlog before a story moves to "${target}"`]
    : [];
}

function checkBlockers(story: Readonly<Record<string, unknown>>, lookup: ArtifactLookup): string[] {
  const deps = story.dependencies as { blockedBy?: unknown[] } | undefined;
  const ids = (deps?.blockedBy ?? []).map(blockerId).filter((id): id is string => id !== null);

  return ids.flatMap((id) => {
    const blocker = lookup(id);
    if (!blocker) return [`Blocked by ${id}, which does not exist`];
    const status = String(blocker.artifact.status ?? 'unknown');
    return DONE_STATUSES.has(status) ? [] : [`Blocked by ${id}, which is "${status}" (must be done)`];
  });
}

function checkRequirementRefs(story: Readonly<Record<string, unknown>>, lookup: ArtifactLookup): string[] {
  const refs = Array.isArray(story.requirementRefs) ? story.requirementRefs : [];
  return refs
    .filter((id): id is string => typeof id === 'string' && lookup(id) === null)
    .map((id) => `Requirement reference ${id} does not exist`);
}

/**
 * Checks a story's relationships for a move to `targetStatus`.
 * Returns the list of unmet conditions (empty when the move is allowed).
 */
export function evaluateStoryRelations(
  story: Readonly<Record<string, unknown>>,
  targetStatus: string,
  lookup: ArtifactLookup,
): string[] {
  if (!COMMITTED_STATUSES.has(targetStatus)) return [];

  return [
    ...checkParentEpic(story, targetStatus, lookup),
    ...(STARTED_STATUSES.has(targetStatus) ? checkBlockers(story, lookup) : []),
    ...checkRequirementRefs(story, lookup),
  ];
}

/** Builds the `story-relations` pre-flight policy. `isEnabled` is read on every evaluation. */
export function createStoryRelationsPolicy(isEnabled: () => boolean): HarnessPolicy {
  return {
    id: 'story-relations',
    name: 'Story Relationship Guards',
    description: 'A story may only be committed when its parent epic, blockers and requirement links allow it',
    type: 'pre-flight',
    artifactType: 'story',
    severity: 'blocking',
    evaluate: async (ctx) => {
      const { lookup, transition } = ctx;
      if (!isEnabled() || !lookup || !transition || transition.from === transition.to) return null;
      const failures = evaluateStoryRelations(ctx.artifact ?? {}, transition.to, lookup);
      return failures.length ? failures : null;
    },
  };
}

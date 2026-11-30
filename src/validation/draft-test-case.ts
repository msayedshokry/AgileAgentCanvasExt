// ─── Draft test cases for untested findings ─────────────────────────────────
// unverified-requirement and untested-acceptance-criterion are fixed by
// writing a test case. The fix creates a draft one already linked to what it
// verifies, so the finding clears and a tester only fills in the steps. The
// plan is pure; creation goes through the ArtifactStore (light bulb and the
// apply_fix tool share both).

import type { ArtifactStore } from '../state/artifact-store';
import { storeUpdate } from './fix-plans';
import type { FixContext } from './fix-plans';
import type { ValidationFinding } from './types';

const TITLE_CHARS = 120;

export interface DraftTestPlan {
  /** Shown on the light bulb and returned by apply_fix. */
  title: string;
  /** What the finding is about ("FR-1", "S-1.1 AC-2"); one creation at a time per key. */
  key: string;
  fields: Record<string, unknown>;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const clip = (s: string) => (s.length > TITLE_CHARS ? `${s.slice(0, TITLE_CHARS - 1)}…` : s);

function criterion(story: Readonly<Record<string, unknown>> | undefined, acId: string): Record<string, unknown> | undefined {
  const list = Array.isArray(story?.acceptanceCriteria) ? story!.acceptanceCriteria as unknown[] : [];
  return list.find((ac): ac is Record<string, unknown> => !!ac && typeof ac === 'object' && str((ac as { id?: unknown }).id) === acId);
}

/** The draft test case that fixes a finding, or null when the finding is not about a missing test. */
export function planDraftTest(f: ValidationFinding, ctx: Pick<FixContext, 'artifact'>): DraftTestPlan | null {
  if (f.ruleId === 'unverified-requirement') {
    const title = str(ctx.artifact(f.artifactId)?.title) || f.artifactId;
    return {
      title: `Create a draft test case for ${f.artifactId}`, key: f.artifactId,
      fields: { title: clip(`Verify ${title}`), status: 'draft', relatedRequirements: [f.artifactId] },
    };
  }
  if (f.ruleId === 'untested-acceptance-criterion' && f.ref) {
    const acId = f.ref.target;
    const story = ctx.artifact(f.artifactId);
    const outcome = str(criterion(story, acId)?.then);
    return {
      title: `Create a draft test case for ${acId} of ${f.artifactId}`, key: `${f.artifactId} ${acId}`,
      fields: {
        title: clip(`Verify ${f.artifactId} ${acId}${outcome ? `: ${outcome}` : ''}`), status: 'draft', storyId: f.artifactId,
        // Only the criterion: naming the story's requirements too would mark them all verified by an empty draft.
        relatedRequirements: [acId],
      },
    };
  }
  return null;
}

/** Findings a draft is being created for right now (light bulb and agent tool share it). */
const creating = new Set<string>();

/**
 * Create the draft test case; an empty one is removed again if filling it in
 * fails. Returns its id, or null while a draft for the same finding is being
 * created (a second click or a parallel tool call).
 */
export async function createDraftTestCase(
  store: Pick<ArtifactStore, 'createTestCase' | 'updateArtifact' | 'deleteArtifact'>, plan: DraftTestPlan,
): Promise<string | null> {
  if (creating.has(plan.key)) return null;
  creating.add(plan.key);
  try {
    // Created under its story, so it is saved in that epic's test-case file.
    const storyId = typeof plan.fields.storyId === 'string' ? plan.fields.storyId : undefined;
    const tc = store.createTestCase(storyId);
    try {
      await store.updateArtifact('test-case', tc.id, storeUpdate('test-case', plan.fields));
    } catch (err) {
      await store.deleteArtifact('test-case', tc.id).catch(() => undefined);
      throw err;
    }
    return tc.id;
  } finally {
    creating.delete(plan.key);
  }
}

/**
 * Draft a test case for each requirement the story traces to that nothing
 * verifies yet: the fix for the Done gate's "has no test case" refusal.
 * Returns the new test case ids (empty when every requirement is covered).
 */
export async function draftTestsForStory(
  store: Pick<ArtifactStore, 'createTestCase' | 'updateArtifact' | 'deleteArtifact'>,
  storyId: string, findings: readonly ValidationFinding[], ctx: Pick<FixContext, 'artifact'>,
): Promise<string[]> {
  const refs = ctx.artifact(storyId)?.requirementRefs;
  const traced = new Set(Array.isArray(refs) ? refs.filter((r): r is string => typeof r === 'string') : []);
  const ids: string[] = [];
  for (const f of findings) {
    if (f.ruleId !== 'unverified-requirement' || !traced.has(f.artifactId)) continue;
    const plan = planDraftTest(f, ctx);
    // Linked to the story too: the schema requires a storyId, and the story lists it.
    const id = plan ? await createDraftTestCase(store, { ...plan, fields: { ...plan.fields, storyId } }) : null;
    if (id) ids.push(id);
  }
  return ids;
}

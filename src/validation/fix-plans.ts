// ─── Fix plans for validation findings ──────────────────────────────────────
// What a quick fix would change, as an ArtifactStore update. Pure: the caller
// supplies the current artifacts, so the light bulb and the command that runs
// it plan from the same data. Findings without a safe automatic fix get null.

import type { ArchitectureDecision } from '../types';
import { blockerId } from '../harness/relational-guards';
import { stringList } from './project-index';
import type { ArtifactKind, ValidationFinding } from './types';

const EPIC_REQUIREMENT_FIELDS = ['functionalRequirements', 'nonFunctionalRequirements', 'additionalRequirements'] as const;

export interface FixContext {
  /** The artifact's current data (stories include nothing extra). */
  artifact(id: string): Readonly<Record<string, unknown>> | undefined;
  /** The architecture's decisions, as stored. */
  decisions(): readonly Readonly<ArchitectureDecision>[];
  /** Current text hash of a requirement or "story/criterion" key (suspect-links.ts). */
  hashOf?(key: string): string | undefined;
}

export interface FixPlan {
  /** Shown on the light bulb. */
  title: string;
  /** ArtifactStore type and id to update. */
  storeType: string;
  storeId: string;
  update: Record<string, unknown>;
}

/**
 * The changes that drop `target` from `field` of an epic, story or test case,
 * or null when that field cannot be fixed this way (scalar links).
 */
export function removeReferenceChanges(
  kind: ArtifactKind, artifact: Readonly<Record<string, unknown>>, field: string, target: string,
): Record<string, unknown> | null {
  const without = (value: unknown) => (Array.isArray(value) ? value.filter(v => v !== target) : value);
  if (kind === 'epic' && field === 'requirements') {
    const changes: Record<string, unknown> = {};
    for (const key of EPIC_REQUIREMENT_FIELDS) {
      if (stringList(artifact[key]).includes(target)) changes[key] = without(artifact[key]);
    }
    return Object.keys(changes).length ? changes : null;
  }
  if ((kind === 'story' && field === 'requirementRefs') || (kind === 'test-case' && field === 'relatedRequirements')) {
    return stringList(artifact[field]).includes(target) ? { [field]: without(artifact[field]) } : null;
  }
  if (kind === 'story' && field === 'dependencies.blockedBy') {
    const deps = (artifact.dependencies ?? {}) as Record<string, unknown>;
    const blockedBy = Array.isArray(deps.blockedBy) ? deps.blockedBy : [];
    const kept = blockedBy.filter(ref => blockerId(ref) !== target);
    return kept.length === blockedBy.length ? null : { dependencies: { ...deps, blockedBy: kept } };
  }
  return null;
}

/**
 * The ArtifactStore update for `changes`: the test-case reducer only applies
 * title, status and `metadata`, so other test-case fields go in metadata.
 */
export function storeUpdate(kind: ArtifactKind, changes: Record<string, unknown>): Record<string, unknown> {
  if (kind !== 'test-case') return changes;
  const { title, status, ...rest } = changes;
  return { ...(title !== undefined ? { title } : {}), ...(status !== undefined ? { status } : {}), metadata: rest };
}

function danglingPlan(f: ValidationFinding, ctx: FixContext): FixPlan | null {
  const { field, target } = f.ref!;
  const title = `Remove the reference to ${target} from ${f.artifactId}`;
  if (f.artifactType === 'decision') {
    const decisions = ctx.decisions();
    const d = decisions.find(x => x.id === f.artifactId);
    if (!d || !stringList(d.relatedRequirements).includes(target)) return null;
    const updated = decisions.map(x => (x.id === f.artifactId
      ? { ...x, relatedRequirements: stringList(x.relatedRequirements).filter(r => r !== target) }
      : x));
    return { title, storeType: 'architecture', storeId: 'architecture', update: { metadata: { decisions: updated } } };
  }
  const artifact = ctx.artifact(f.artifactId);
  if (!artifact) return null;
  if (f.artifactType === 'use-case') {
    if (field === 'relatedEpic') {
      return artifact.relatedEpic === target ? { title, storeType: 'use-case', storeId: f.artifactId, update: { metadata: { relatedEpic: undefined } } } : null;
    }
    if (field !== 'relatedRequirements' && field !== 'relatedStories') return null;
    const list = stringList(artifact[field]);
    return list.includes(target)
      ? { title, storeType: 'use-case', storeId: f.artifactId, update: { metadata: { [field]: list.filter(x => x !== target) } } }
      : null;
  }
  const changes = removeReferenceChanges(f.artifactType, artifact, field, target);
  return changes ? { title, storeType: f.artifactType, storeId: f.artifactId, update: storeUpdate(f.artifactType, changes) } : null;
}

function missingFilePlan(f: ValidationFinding, ctx: FixContext): FixPlan | null {
  const record = ctx.artifact(f.artifactId)?.devAgentRecord as Record<string, unknown> | undefined;
  const files = Array.isArray(record?.filesModified) ? record!.filesModified as unknown[] : [];
  const target = f.ref!.target;
  const pathOf = (entry: unknown) => (typeof entry === 'string' ? entry : (entry as { path?: unknown } | null)?.path);
  const kept = files.filter(entry => (typeof pathOf(entry) === 'string' ? String(pathOf(entry)).trim() : '') !== target);
  if (kept.length === files.length) return null;
  return {
    title: `Remove ${target} from ${f.artifactId}'s changed files`,
    storeType: 'story', storeId: f.artifactId,
    update: { devAgentRecord: { ...record, filesModified: kept } },
  };
}

/** A suspect link: record that the artifact was checked against the target's new text. */
function confirmPlan(f: ValidationFinding, ctx: FixContext): FixPlan | null {
  const target = f.ref!.target;
  const hash = ctx.hashOf?.(target);
  const recorded = ctx.artifact(f.artifactId)?.verifiedAgainst;
  if (!hash || !recorded || typeof recorded !== 'object') return null;
  return {
    title: `Confirm ${f.artifactId} still fits ${target}`,
    storeType: f.artifactType === 'test-case' ? 'test-case' : 'story', storeId: f.artifactId,
    update: storeUpdate(f.artifactType === 'test-case' ? 'test-case' : 'story', { verifiedAgainst: { ...recorded as Record<string, unknown>, [target]: hash } }),
  };
}

/** The fix for a finding, or null when there is no safe automatic one. */
export function planFix(f: ValidationFinding, ctx: FixContext): FixPlan | null {
  if (f.ruleId === 'suspect-link' && f.ref) return confirmPlan(f, ctx);
  if (f.ruleId === 'flaky-test-case' && ctx.artifact(f.artifactId)) {
    return { title: `Quarantine ${f.artifactId} until it is fixed`, storeType: 'test-case', storeId: f.artifactId, update: storeUpdate('test-case', { quarantined: true }) };
  }
  if (f.ruleId === 'quarantined-test-case' && ctx.artifact(f.artifactId)) {
    return { title: `Take ${f.artifactId} out of quarantine`, storeType: 'test-case', storeId: f.artifactId, update: storeUpdate('test-case', { quarantined: false }) };
  }
  if (f.ruleId === 'dangling-reference' && f.ref) return danglingPlan(f, ctx);
  if (f.ruleId === 'missing-code-file' && f.ref) return missingFilePlan(f, ctx);
  if (f.ruleId === 'status-order' && f.suggestedStatus) {
    const current = ctx.artifact(f.artifactId)?.status;
    if (current === f.suggestedStatus) return null;
    return { title: `Move ${f.artifactId} back to ${f.suggestedStatus}`, storeType: 'story', storeId: f.artifactId, update: { status: f.suggestedStatus } };
  }
  return null;
}

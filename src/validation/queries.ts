// ─── Traceability and gap queries ───────────────────────────────────────────
// Deterministic answers over the project index (no LLM).

import type { ProjectIndex, RequirementEntry } from './project-index';
import { epicRequirementIds, stringList } from './project-index';
import type { RequirementSummary, TraceRow } from './types';

const INACTIVE_REQUIREMENT_STATUSES = new Set(['draft', 'deprecated', 'retired']);

/** A requirement counts once it is past draft (missing status counts as active). */
export function isActiveRequirement(r: RequirementEntry): boolean {
  return !INACTIVE_REQUIREMENT_STATUSES.has(String(r.data.status ?? ''));
}

/** Requirements verified by test (or with no method set) need a test case. */
export function needsTestCase(r: RequirementEntry): boolean {
  const method = r.data.verificationMethod;
  return method === undefined || method === null || method === '' || method === 'test';
}

function summarize(r: RequirementEntry): RequirementSummary {
  return {
    id: r.id,
    title: String(r.data.title ?? ''),
    status: String(r.data.status ?? ''),
    verificationMethod: String(r.data.verificationMethod ?? ''),
  };
}

/** Ids of requirements that at least one test case verifies. */
export function verifiedRequirementIds(index: ProjectIndex): Set<string> {
  const ids = new Set<string>();
  for (const tc of index.testCases.values()) {
    for (const id of stringList(tc.relatedRequirements)) if (index.requirements.has(id)) ids.add(id);
  }
  return ids;
}

/** Ids of requirements that an epic or story implements. */
export function implementedRequirementIds(index: ProjectIndex): Set<string> {
  const ids = new Set<string>();
  for (const epic of index.epics.values()) for (const id of epicRequirementIds(epic)) ids.add(id);
  for (const { story } of index.stories.values()) for (const id of stringList(story.requirementRefs)) ids.add(id);
  for (const r of index.requirements.values()) {
    const viaEpic = stringList(r.data.relatedEpics).some(e => index.resolveEpicId(e));
    const viaStory = stringList(r.data.relatedStories).some(s => index.resolveStoryId(s));
    if (viaEpic || viaStory) ids.add(r.id);
  }
  return ids;
}

/** Active requirements to be verified by test that no test case verifies. */
export function unverifiedRequirements(index: ProjectIndex): RequirementSummary[] {
  const verified = verifiedRequirementIds(index);
  return [...index.requirements.values()]
    .filter(r => isActiveRequirement(r) && needsTestCase(r) && !verified.has(r.id))
    .map(summarize);
}

/** Active requirements that no epic or story implements. */
export function unimplementedRequirements(index: ProjectIndex): RequirementSummary[] {
  const implemented = implementedRequirementIds(index);
  return [...index.requirements.values()]
    .filter(r => isActiveRequirement(r) && !implemented.has(r.id))
    .map(summarize);
}

function describe(index: ProjectIndex, id: string): { type: TraceRow['type']; status: string; title: string } {
  const found = index.lookup(id);
  const type = index.kindOf(id) ?? 'requirement';
  const data = (found?.artifact ?? {}) as Record<string, unknown>;
  return { type, status: String(data.status ?? ''), title: String(data.title ?? '') };
}

/**
 * Breadth-first walk. Containment and "epic lists requirement" do not chain:
 * going up, once we have climbed from a story/test into its epic we do not
 * continue to the epic's other requirements; going down, once we have come
 * from a requirement into an epic we do not fan out to all its stories.
 * Otherwise every element of an epic would trace to every other.
 */
function walk(index: ProjectIndex, start: string, direction: TraceRow['direction']): string[] {
  const taken = direction === 'upstream' ? 'contains' : 'satisfies';
  const blocked = direction === 'upstream' ? 'satisfies' : 'contains';
  const seenStates = new Set<string>([`${start}|0`]);
  const reached = new Set<string>([start]);
  const order: string[] = [];
  const queue: Array<{ id: string; restricted: boolean }> = [{ id: start, restricted: false }];
  while (queue.length) {
    const { id: current, restricted } = queue.shift()!;
    const edges = direction === 'upstream'
      ? index.edges.filter(e => e.from === current)
      : index.edges.filter(e => e.to === current);
    for (const edge of edges) {
      if (restricted && edge.kind === blocked) continue;
      const next = direction === 'upstream' ? edge.to : edge.from;
      const nextRestricted = restricted || edge.kind === taken;
      const key = `${next}|${nextRestricted ? 1 : 0}`;
      if (seenStates.has(key)) continue;
      seenStates.add(key);
      if (!reached.has(next)) { reached.add(next); order.push(next); }
      queue.push({ id: next, restricted: nextRestricted });
    }
  }
  return order;
}

/**
 * Everything an element traces to (upstream) and everything that traces to
 * it (downstream), transitively. Returns null when the id is unknown.
 */
export function traceElement(index: ProjectIndex, rawId: string): TraceRow[] | null {
  const kind = index.kindOf(rawId);
  if (!kind) return null;
  const id = kind === 'story' ? index.resolveStoryId(rawId)! : kind === 'epic' ? index.resolveEpicId(rawId)! : rawId;
  const rows = (direction: TraceRow['direction']) =>
    walk(index, id, direction).map(other => ({ direction, id: other, ...describe(index, other) }));
  return [...rows('upstream'), ...rows('downstream')];
}

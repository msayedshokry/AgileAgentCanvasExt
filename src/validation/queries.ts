// ─── Traceability and gap queries ───────────────────────────────────────────
// Deterministic answers over the project index (no LLM).

import type { TestCase } from '../types';
import type { ProjectIndex, RequirementEntry } from './project-index';
import { epicRequirementIds, stringList, testFailed, testPassed } from './project-index';
import { storiesForFile, storyCodeFiles } from './code-links';
import { getValidationConfig } from './config';
import type { ValidationConfig } from './config';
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

/** Test cases per requirement id they verify, in project order. One pass over the test cases. */
export function testCasesByRequirement(index: ProjectIndex): Map<string, Readonly<TestCase>[]> {
  const out = new Map<string, Readonly<TestCase>[]>();
  for (const tc of index.testCases.values()) {
    for (const id of new Set(stringList(tc.relatedRequirements))) out.set(id, [...(out.get(id) ?? []), tc]);
  }
  return out;
}

/** Test-verified requirements that have test cases, none of which has passed. */
export function unprovenRequirements(index: ProjectIndex): RequirementSummary[] {
  const tests = testCasesByRequirement(index);
  return [...index.requirements.values()]
    .filter(r => {
      if (!isActiveRequirement(r) || !needsTestCase(r)) return false;
      const own = tests.get(r.id) ?? [];
      return own.length > 0 && !own.some(testPassed);
    })
    .map(summarize);
}

/** Test cases whose last recorded result is a failure. */
export function failingTestCases(index: ProjectIndex): Readonly<TestCase>[] {
  return [...index.testCases.values()].filter(testFailed);
}

const INACTIVE_DECISION_STATUSES = new Set(['deprecated', 'superseded', 'rejected', 'draft']);

/** Active non-functional requirements that no live architecture decision addresses. */
export function nfrsWithoutDecision(index: ProjectIndex): RequirementSummary[] {
  const addressed = new Set<string>();
  for (const d of index.decisions.values()) {
    if (INACTIVE_DECISION_STATUSES.has(String(d.status ?? ''))) continue;
    for (const id of stringList(d.relatedRequirements)) addressed.add(id);
  }
  return [...index.requirements.values()]
    .filter(r => r.category === 'nonFunctional' && isActiveRequirement(r) && !addressed.has(r.id))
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
export function traceElement(index: ProjectIndex, rawId: string, config: ValidationConfig = getValidationConfig()): TraceRow[] | null {
  const kind = index.kindOf(rawId);
  if (!kind) return traceFile(index, rawId, config);
  const id = kind === 'story' ? index.resolveStoryId(rawId)! : kind === 'epic' ? index.resolveEpicId(rawId)! : rawId;
  const rows = (direction: TraceRow['direction']): TraceRow[] =>
    walk(index, id, direction).map(other => ({ direction, id: other, ...describe(index, other) }));
  const downstream = rows('downstream');
  return [...rows('upstream'), ...downstream, ...fileRows(index, [id, ...downstream.map(r => r.id)], config)];
}

/**
 * A file's trace: the stories whose code includes it, and everything those
 * stories trace to (epics, requirements, decisions…). Null when no story
 * claims the file.
 */
function traceFile(index: ProjectIndex, filePath: string, config: ValidationConfig): TraceRow[] | null {
  const stories = storiesForFile(index, filePath, config);
  if (!stories.length) return null;
  const seen = new Set<string>();
  const out: TraceRow[] = [];
  for (const id of stories.flatMap(s => [s, ...walk(index, s, 'upstream')])) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ direction: 'upstream', id, ...describe(index, id) });
  }
  return out;
}

/** Files that implement the stories among `ids`: dev records and commits naming them. */
function fileRows(index: ProjectIndex, ids: readonly string[], config: ValidationConfig): TraceRow[] {
  const seen = new Set<string>();
  const out: TraceRow[] = [];
  for (const id of ids) {
    // A test case's automated test files (recorded when its results were imported).
    const tc = index.testCases.get(id);
    for (const path of tc ? stringList(tc.automatedIn) : []) {
      if (seen.has(path)) continue;
      seen.add(path);
      out.push({ direction: 'downstream', id: path, type: 'file', status: 'test', title: `automated test for ${id}` });
    }
    if (!index.stories.has(id)) continue;
    for (const file of storyCodeFiles(index, id, config)) {
      if (seen.has(file.path)) continue;
      seen.add(file.path);
      out.push({ direction: 'downstream', id: file.path, type: 'file', status: file.action, title: file.description || `changed by ${id}` });
    }
  }
  return out;
}

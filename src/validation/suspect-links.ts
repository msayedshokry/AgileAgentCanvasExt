// ─── Suspect links ──────────────────────────────────────────────────────────
// A passed test and a done story were checked against the text of the
// requirements (and acceptance criteria) they trace to. When that text
// changes afterwards, the link is "suspect": the test may no longer prove the
// requirement, the story may no longer meet it. Each test case and story
// records a short hash of what it was checked against (`verifiedAgainst`,
// key → hash); `suspect-link` compares it with the current text. Keys are a
// requirement id ("FR-1") or a story's criterion ("S-1.1/AC-2": criterion ids
// repeat across stories). Pure, apart from hashing.

import { createHash } from 'crypto';
import type { ProjectIndex } from './project-index';
import { acceptanceCriterionIds, criterionStory, stringList } from './project-index';

/** The fields that say what a requirement or criterion means; status, links and priority don't. */
const REQUIREMENT_TEXT = ['title', 'description', 'rationale', 'metrics'] as const;
const CRITERION_TEXT = ['given', 'when', 'then', 'and', 'criterion'] as const;

const norm = (v: unknown): unknown => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v);

/** A criterion's wording only (no status or other progress fields), in a fixed order. */
export function criterionText(ac: unknown): unknown {
  if (!ac || typeof ac !== 'object') return ac;
  return CRITERION_TEXT.map(f => [f, norm((ac as Record<string, unknown>)[f]) ?? null]);
}

export function textHash(source: Readonly<Record<string, unknown>>, fields: readonly string[]): string {
  const picked = fields.map(f => [f, f === 'acceptanceCriteria' && Array.isArray(source[f])
    ? (source[f] as unknown[]).map(criterionText) : norm(source[f]) ?? null]);
  return createHash('sha256').update(JSON.stringify(picked)).digest('hex').slice(0, 12);
}

export const criterionKey = (storyId: string, acId: string) => `${storyId}/${acId}`;

function criterionOf(index: ProjectIndex, storyId: string, acId: string): Record<string, unknown> | undefined {
  const list = (index.stories.get(storyId)?.story as { acceptanceCriteria?: unknown } | undefined)?.acceptanceCriteria;
  return Array.isArray(list)
    ? list.find((ac): ac is Record<string, unknown> => !!ac && typeof ac === 'object' && String((ac as { id?: unknown }).id ?? '').trim() === acId)
    : undefined;
}

/** The current hash of a requirement or "story/criterion" key; undefined when it no longer exists. */
export function currentHash(index: ProjectIndex, key: string): string | undefined {
  const req = index.requirements.get(key);
  if (req) return textHash(req.data as Record<string, unknown>, REQUIREMENT_TEXT);
  const slash = key.lastIndexOf('/');
  if (slash < 0) return undefined;
  const ac = criterionOf(index, key.slice(0, slash), key.slice(slash + 1));
  return ac ? textHash(ac, CRITERION_TEXT) : undefined;
}

/** What a test case is checked against: its requirements and the criteria it names. */
export function testCaseTargets(index: ProjectIndex, tc: { storyId?: unknown; relatedRequirements?: unknown }): string[] {
  return stringList(tc.relatedRequirements).flatMap(id => {
    if (index.requirements.has(id)) return [id];
    const story = criterionStory(index, tc, id);
    return story && story !== 'ambiguous' ? [criterionKey(story, id)] : [];
  });
}

/** What a story is checked against: its requirements and its own criteria. */
export function storyTargets(index: ProjectIndex, storyId: string): string[] {
  const story = index.stories.get(storyId)?.story;
  if (!story) return [];
  return [
    ...stringList(story.requirementRefs).filter(id => index.requirements.has(id)),
    ...acceptanceCriterionIds(story).filter(id => !index.requirements.has(id)).map(id => criterionKey(storyId, id)),
  ];
}

/** The `verifiedAgainst` record for these targets as they read now. */
export function hashesOf(index: ProjectIndex, targets: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of targets) {
    const hash = currentHash(index, key);
    if (hash) out[key] = hash;
  }
  return out;
}

/** The hashes a passing run of this test case records (its targets as they read now). */
export function passHashes(index: ProjectIndex, tc: { storyId?: unknown; relatedRequirements?: unknown }): Record<string, string> {
  return hashesOf(index, testCaseTargets(index, tc));
}

/**
 * Done stories missing a hash for one of their targets, with the record to
 * save. Only missing keys are added: a recorded hash is never replaced here,
 * or a change to the requirement would be confirmed without anyone looking.
 */
export function storyBaselines(index: ProjectIndex, isDone: (status: string) => boolean): Array<{ storyId: string; verifiedAgainst: Record<string, string> }> {
  const out: Array<{ storyId: string; verifiedAgainst: Record<string, string> }> = [];
  for (const [storyId, { story }] of index.stories) {
    if (!isDone(String(story.status ?? ''))) continue;
    // The store moves a done story with open tasks back to in-progress on any update: don't trigger that.
    if (hasOpenTasks(story)) continue;
    const recorded = readVerifiedAgainst((story as { verifiedAgainst?: unknown }).verifiedAgainst);
    const missing = hashesOf(index, storyTargets(index, storyId).filter(key => !(key in recorded)));
    if (Object.keys(missing).length) out.push({ storyId, verifiedAgainst: { ...recorded, ...missing } });
  }
  return out;
}

/** Task statuses the store counts as finished (l1-reductions reduceStory). */
const FINISHED_TASK = new Set(['done', 'verified']);

function hasOpenTasks(story: unknown): boolean {
  const tasks = (story as { tasks?: unknown }).tasks;
  return Array.isArray(tasks) && tasks.some(t => !FINISHED_TASK.has(String((t as { status?: unknown } | null)?.status ?? '')));
}

/** A recorded `verifiedAgainst`, tolerant of junk. */
export function readVerifiedAgainst(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

/** Recorded keys whose target text changed since (targets that no longer exist are another rule's business). */
export function changedTargets(index: ProjectIndex, recorded: unknown): string[] {
  return Object.entries(readVerifiedAgainst(recorded)).flatMap(([key, hash]) => {
    const now = currentHash(index, key);
    return now !== undefined && now !== hash ? [key] : [];
  });
}

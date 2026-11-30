// ─── Project index ──────────────────────────────────────────────────────────
// A read-only view over BmadArtifacts for validation and traceability:
// every requirement, epic, story, test case and architecture decision by id,
// plus the "traces to" edges between them. Pure: no VS Code, no file system.
//
// Edges point from the more concrete element to the one it traces to:
//   epic → requirement        (functionalRequirements / nonFunctional / additional, requirement.relatedEpics)
//   story → epic              (containment)
//   story → requirement       (requirementRefs, requirement.relatedStories)
//   test case → requirement   (relatedRequirements)
//   test case → story / epic  (storyId / epicId)
//   decision → requirement    (architecture decision relatedRequirements)
//   use case → requirement / story / epic  (relatedRequirements / relatedStories / its epic)
//   risk → requirement        (risk relatedRequirements)
//   UX journey / wireframe → requirement / story  (relatedRequirements / relatedStories)

import type { ArchitectureDecision, BmadArtifacts, Epic, Story, TestCase } from '../types';
import type { ArtifactLookup } from '../harness/relational-guards';
import type { ArtifactKind } from './types';

export type RequirementCategory = 'functional' | 'nonFunctional' | 'additional';

export interface RequirementEntry {
  id: string;
  category: RequirementCategory;
  data: Readonly<Record<string, unknown>>;
}

export interface StoryEntry {
  story: Readonly<Story>;
  epicId: string;
}

/**
 * contains  — a story or test case sits inside an epic (structure)
 * satisfies — an epic lists a requirement
 * traces    — a story implements, or a test case verifies, a specific element
 */
export type EdgeKind = 'contains' | 'satisfies' | 'traces';

export interface TraceEdge {
  from: string;
  to: string;
  kind: EdgeKind;
}

/** A use case (inside an epic), a risk, or a UX journey or wireframe: elements that only link to others. */
export interface LinkedEntry {
  id: string;
  kind: 'use-case' | 'risk' | 'ux';
  data: Readonly<Record<string, unknown>>;
  /** The epic a use case sits in. */
  epicId?: string;
}

export interface DuplicateId {
  id: string;
  kind: 'epic' | 'story';
}

export interface ProjectIndex {
  requirements: ReadonlyMap<string, RequirementEntry>;
  epics: ReadonlyMap<string, Readonly<Epic>>;
  stories: ReadonlyMap<string, StoryEntry>;
  testCases: ReadonlyMap<string, Readonly<TestCase>>;
  decisions: ReadonlyMap<string, Readonly<ArchitectureDecision>>;
  /** Use cases and risks by id. */
  linked: ReadonlyMap<string, LinkedEntry>;
  /** Acceptance criterion id → the stories that have a criterion with that id (ids repeat across stories: "AC-1"). */
  acceptanceCriteria: ReadonlyMap<string, readonly string[]>;
  /** The project's required Definition of Done items (definition-of-done.json), id → text. */
  requiredDod: ReadonlyMap<string, string>;
  /** Definition of Done items only a person may confirm (`confirmBy: "person"`). */
  personOnlyDod: ReadonlySet<string>;
  edges: readonly TraceEdge[];
  /** Epic or story ids defined more than once (only the first is indexed). */
  duplicates: readonly DuplicateId[];
  /** Resolve an id (including short story/epic forms) to its kind, or null. */
  kindOf(id: string): ArtifactKind | null;
  resolveEpicId(raw: string): string | null;
  resolveStoryId(raw: string): string | null;
  /** Lookup in the shape the harness guards expect. */
  lookup: ArtifactLookup;
}

/** True for entries that look like ids ("FR-1", "S-1.2") rather than prose. */
export function looksLikeId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 40 && !/\s/.test(value);
}

/** The string entries of `value` if it is an array; [] for anything else. */
export function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** Test statuses that mean the test ran green / red (both spellings occur). */
const PASSED_TEST_STATUSES = new Set(['passed', 'pass', 'passing']);
const FAILED_TEST_STATUSES = new Set(['failed', 'fail', 'failing']);

const testStatus = (tc: Readonly<TestCase>) => String(tc.status ?? '').trim().toLowerCase();

/** Quarantined (flaky, set aside): its result counts neither as proof nor as a failure. */
export function testQuarantined(tc: Readonly<TestCase>): boolean {
  return (tc as { quarantined?: unknown }).quarantined === true;
}

export function testPassed(tc: Readonly<TestCase>): boolean {
  return !testQuarantined(tc) && PASSED_TEST_STATUSES.has(testStatus(tc));
}

export function testFailed(tc: Readonly<TestCase>): boolean {
  return !testQuarantined(tc) && FAILED_TEST_STATUSES.has(testStatus(tc));
}

/** File actions meaning the file is gone (LLM-written records vary the wording). */
const REMOVED_FILE_ACTIONS = new Set(['deleted', 'delete', 'removed', 'remove']);

export interface StoryFile {
  path: string;
  action: string;
  description: string;
}

/** Files a story's dev record lists as created/modified/renamed (deleted ones excluded). */
export function storyFiles(story: Readonly<Story>): StoryFile[] {
  const list = story.devAgentRecord?.filesModified;
  if (!Array.isArray(list)) return [];
  const out: StoryFile[] = [];
  for (const entry of list as unknown[]) {
    const file: { path?: unknown; action?: unknown; description?: unknown } | null =
      typeof entry === 'string' ? { path: entry } : entry && typeof entry === 'object' ? entry : null;
    const filePath = typeof file?.path === 'string' ? file.path.trim() : '';
    if (!filePath) continue;
    const action = typeof file?.action === 'string' ? file.action.trim().toLowerCase() : '';
    if (REMOVED_FILE_ACTIONS.has(action)) continue;
    const description = typeof file?.description === 'string' ? file.description : '';
    out.push({ path: filePath, action, description });
  }
  return out;
}

function indexDecisions(state: Readonly<BmadArtifacts>): Map<string, ArchitectureDecision> {
  const list = (state.architecture as { decisions?: unknown } | undefined)?.decisions;
  const out = new Map<string, ArchitectureDecision>();
  if (!Array.isArray(list)) return out;
  for (const d of list as ArchitectureDecision[]) {
    if (typeof d?.id === 'string' && d.id && !out.has(d.id)) out.set(d.id, d);
  }
  return out;
}

function indexLinked(state: Readonly<BmadArtifacts>, epics: readonly Epic[]): Map<string, LinkedEntry> {
  const out = new Map<string, LinkedEntry>();
  const add = (data: unknown, kind: LinkedEntry['kind'], epicId?: string) => {
    if (!data || typeof data !== 'object') return;
    const id = (data as { id?: unknown }).id;
    if (typeof id === 'string' && id && !out.has(id)) out.set(id, { id, kind, data: data as Record<string, unknown>, epicId });
  };
  for (const epic of epics) {
    for (const uc of Array.isArray(epic.useCases) ? epic.useCases : []) add(uc, 'use-case', epic.id);
  }
  const risks = (state.risks as { risks?: unknown } | undefined)?.risks;
  for (const r of Array.isArray(risks) ? risks : []) add(r, 'risk');
  for (const epic of epics) {
    for (const r of Array.isArray(epic.risks) ? epic.risks : []) add(r, 'risk', epic.id);
  }
  const designs = (state as { uxDesigns?: unknown }).uxDesigns;
  for (const d of Array.isArray(designs) ? designs as Record<string, unknown>[] : []) {
    const content = (d?.content && typeof d.content === 'object' ? d.content : d) as Record<string, unknown>;
    for (const key of ['userJourneys', 'wireframes']) {
      for (const item of Array.isArray(content?.[key]) ? content[key] as unknown[] : []) add(item, 'ux');
    }
  }
  return out;
}

/** The acceptance criteria ids of a story, in order (criteria without an id are skipped). */
export function acceptanceCriterionIds(story: Readonly<Story>): string[] {
  const list = (story as { acceptanceCriteria?: unknown }).acceptanceCriteria;
  if (!Array.isArray(list)) return [];
  return list.flatMap(ac => {
    const id = ac && typeof ac === 'object' ? (ac as { id?: unknown }).id : undefined;
    return typeof id === 'string' && id.trim() ? [id.trim()] : [];
  });
}

/** The project's required Definition of Done items (definition-of-done.json), as id → text. */
export function requiredDodItems(state: Readonly<BmadArtifacts>): Map<string, string> {
  const items = (state.definitionOfDone as { items?: unknown } | undefined)?.items;
  const out = new Map<string, string>();
  for (const it of Array.isArray(items) ? items as Record<string, unknown>[] : []) {
    if (it && typeof it.id === 'string' && it.id && it.required === true) out.set(it.id, typeof it.item === 'string' ? it.item : it.id);
  }
  return out;
}

/** Definition of Done items marked `confirmBy: "person"`: an agent's confirmation doesn't count. */
export function personOnlyDodItems(state: Readonly<BmadArtifacts>): Set<string> {
  const items = (state.definitionOfDone as { items?: unknown } | undefined)?.items;
  const out = new Set<string>();
  for (const it of Array.isArray(items) ? items as Record<string, unknown>[] : []) {
    if (it && typeof it.id === 'string' && it.id && it.confirmBy === 'person') out.add(it.id);
  }
  return out;
}

function indexAcceptanceCriteria(stories: ReadonlyMap<string, StoryEntry>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [storyId, { story }] of stories) {
    for (const id of acceptanceCriterionIds(story)) {
      const list = out.get(id) ?? [];
      if (!list.includes(storyId)) out.set(id, [...list, storyId]);
    }
  }
  return out;
}

/**
 * The story whose acceptance criterion a test case names by `acId`: the test
 * case's own story when it has that criterion, else the only story that does.
 * 'ambiguous' when several stories have it and the test case names no story
 * (set storyId); null when no story has it, or it is a requirement id.
 */
export function criterionStory(
  src: { acceptanceCriteria: ReadonlyMap<string, readonly string[]>; requirements: ReadonlyMap<string, unknown>; resolveStoryId(raw: string): string | null },
  tc: { storyId?: unknown },
  acId: string,
): string | null | 'ambiguous' {
  if (src.requirements.has(acId)) return null;
  const stories = src.acceptanceCriteria.get(acId);
  if (!stories?.length) return null;
  const own = typeof tc.storyId === 'string' ? src.resolveStoryId(tc.storyId) : null;
  if (own && stories.includes(own)) return own;
  return stories.length === 1 ? stories[0] : 'ambiguous';
}

function indexRequirements(state: Readonly<BmadArtifacts>): Map<string, RequirementEntry> {
  const out = new Map<string, RequirementEntry>();
  const categories: RequirementCategory[] = ['functional', 'nonFunctional', 'additional'];
  for (const category of categories) {
    const list = (state.requirements?.[category] ?? []) as unknown as Record<string, unknown>[];
    for (const data of list) {
      if (typeof data?.id === 'string') out.set(data.id, { id: data.id, category, data });
    }
  }
  return out;
}

/** Story ids from `dependencies.blockedBy` (plain ids or `{ storyId }`), tolerating any shape. */
export function blockerIds(story: Readonly<Story>): string[] {
  const raw = (story.dependencies as { blockedBy?: unknown } | undefined)?.blockedBy;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(ref => {
    if (typeof ref === 'string') return [ref];
    const id = ref && typeof ref === 'object' ? (ref as { storyId?: unknown }).storyId : undefined;
    return typeof id === 'string' ? [id] : [];
  });
}

function indexStories(epics: readonly Epic[], duplicates: DuplicateId[]): Map<string, StoryEntry> {
  const out = new Map<string, StoryEntry>();
  for (const epic of epics) {
    const stories = Array.isArray(epic.stories) ? epic.stories : [];
    for (const story of stories) {
      if (!story?.id) continue;
      if (out.has(story.id)) { duplicates.push({ id: story.id, kind: 'story' }); continue; }
      out.set(story.id, { story, epicId: epic.id });
    }
  }
  return out;
}

export function buildProjectIndex(state: Readonly<BmadArtifacts>): ProjectIndex {
  const requirements = indexRequirements(state);
  const duplicates: DuplicateId[] = [];
  const epicList = (Array.isArray(state.epics) ? state.epics : []).filter(e => e?.id);
  const epics = new Map<string, Epic>();
  for (const e of epicList) {
    if (epics.has(e.id)) duplicates.push({ id: e.id, kind: 'epic' });
    else epics.set(e.id, e);
  }
  const stories = indexStories([...epics.values()], duplicates);
  const testCases = new Map((state.testCases ?? []).filter(t => t?.id).map(t => [t.id, t] as const));
  const decisions = indexDecisions(state);
  const linked = indexLinked(state, [...epics.values()]);
  const acceptanceCriteria = indexAcceptanceCriteria(stories);
  const requiredDod = requiredDodItems(state);
  const personOnlyDod = personOnlyDodItems(state);

  const resolveEpicId = (raw: string): string | null => {
    if (epics.has(raw)) return raw;
    const m = raw.match(/^(?:EPIC[\s-]*)?(\d+)$/i);
    const candidate = m ? `EPIC-${parseInt(m[1], 10)}` : null;
    return candidate && epics.has(candidate) ? candidate : null;
  };
  const resolveStoryId = (raw: string): string | null => {
    if (stories.has(raw)) return raw;
    const candidate = /^\d+\.\d+$/.test(raw) ? `S-${raw}` : null;
    return candidate && stories.has(candidate) ? candidate : null;
  };
  const kindOf = (id: string): ArtifactKind | null => {
    if (requirements.has(id)) return 'requirement';
    if (testCases.has(id)) return 'test-case';
    if (resolveStoryId(id)) return 'story';
    if (resolveEpicId(id)) return 'epic';
    if (decisions.has(id)) return 'decision';
    return linked.get(id)?.kind ?? null;
  };

  const edges = buildEdges({ requirements, epics, stories, testCases, decisions, linked, acceptanceCriteria, resolveEpicId, resolveStoryId });

  const lookup: ArtifactLookup = (id) => {
    const req = requirements.get(id);
    if (req) return { type: 'requirement', artifact: req.data };
    const storyId = resolveStoryId(id);
    if (storyId) {
      const entry = stories.get(storyId)!;
      return { type: 'story', artifact: { ...entry.story, epicId: entry.epicId } as Record<string, unknown> };
    }
    const epicId = resolveEpicId(id);
    if (epicId) return { type: 'epic', artifact: epics.get(epicId) as unknown as Record<string, unknown> };
    const tc = testCases.get(id);
    if (tc) return { type: 'test-case', artifact: tc as unknown as Record<string, unknown> };
    const decision = decisions.get(id);
    if (decision) return { type: 'decision', artifact: decision as unknown as Record<string, unknown> };
    const entry = linked.get(id);
    return entry ? { type: entry.kind, artifact: entry.data } : null;
  };

  return { requirements, epics, stories, testCases, decisions, linked, acceptanceCriteria, requiredDod, personOnlyDod, edges, duplicates, kindOf, resolveEpicId, resolveStoryId, lookup };
}

interface EdgeSources {
  requirements: ReadonlyMap<string, RequirementEntry>;
  epics: ReadonlyMap<string, Readonly<Epic>>;
  stories: ReadonlyMap<string, StoryEntry>;
  testCases: ReadonlyMap<string, Readonly<TestCase>>;
  decisions: ReadonlyMap<string, Readonly<ArchitectureDecision>>;
  linked: ReadonlyMap<string, LinkedEntry>;
  acceptanceCriteria: ReadonlyMap<string, readonly string[]>;
  resolveEpicId(raw: string): string | null;
  resolveStoryId(raw: string): string | null;
}

/** Epic requirement ids from all three lists. */
export function epicRequirementIds(epic: Readonly<Epic>): string[] {
  return [
    ...stringList(epic.functionalRequirements),
    ...stringList(epic.nonFunctionalRequirements),
    ...stringList(epic.additionalRequirements),
  ];
}

function buildEdges(src: EdgeSources): TraceEdge[] {
  const edges: TraceEdge[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string | null, kind: EdgeKind) => {
    if (!from || !to || from === to) return;
    const key = `${from}→${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, kind });
  };
  const req = (id: string) => (src.requirements.has(id) ? id : null);

  for (const epic of src.epics.values()) {
    for (const id of epicRequirementIds(epic)) add(epic.id, req(id), 'satisfies');
  }
  for (const [storyId, { story, epicId }] of src.stories) {
    for (const id of stringList(story.requirementRefs)) add(storyId, req(id), 'traces');
    add(storyId, epicId, 'contains');
  }
  for (const r of src.requirements.values()) {
    for (const e of stringList(r.data.relatedEpics)) add(src.resolveEpicId(e) ?? '', r.id, 'satisfies');
    for (const s of stringList(r.data.relatedStories)) add(src.resolveStoryId(s) ?? '', r.id, 'traces');
  }
  for (const tc of src.testCases.values()) {
    for (const id of stringList(tc.relatedRequirements)) {
      const story = criterionStory(src, tc, id);
      add(tc.id, req(id) ?? (story && story !== 'ambiguous' ? story : null), 'traces');
    }
    if (typeof tc.storyId === 'string') add(tc.id, src.resolveStoryId(tc.storyId), 'traces');
    const epicId = tc.epicId ?? tc.epicInfo?.epicId;
    if (typeof epicId === 'string') add(tc.id, src.resolveEpicId(epicId), 'contains');
  }
  for (const d of src.decisions.values()) {
    for (const id of stringList(d.relatedRequirements)) add(d.id, req(id), 'traces');
  }
  for (const e of src.linked.values()) {
    for (const id of stringList(e.data.relatedRequirements)) add(e.id, req(id), 'traces');
    for (const s of stringList(e.data.relatedStories)) add(e.id, src.resolveStoryId(s), 'traces');
    const epicRef = typeof e.data.relatedEpic === 'string' ? src.resolveEpicId(e.data.relatedEpic) : null;
    const epicId = epicRef ?? e.epicId ?? null;
    if (epicId) add(e.id, epicId, 'contains');
  }
  return edges;
}

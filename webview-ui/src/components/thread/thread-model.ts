/**
 * What the thread view shows, worked out from the canvas cards:
 *   buildThread — one card's story: where it sits (path), why it exists,
 *                 what it's made of, what it depends on and blocks, proof
 *                 (acceptance, tests, code), gaps and the next step
 *   buildHome   — the same, one level up: the project, its epics with
 *                 progress, the biggest gaps and the next steps
 * Pure: cards in, plain data out (tested without React).
 */
import type { AcceptanceCriterion, Artifact, StoryMetadata, StoryTask } from '../../types';
import { computeMindmap } from '../mindmap-layout';

export type StatusKind = 'done' | 'active' | 'blocked' | 'open';

const DONE = new Set(['done', 'complete', 'completed', 'approved', 'accepted', 'passed', 'verified']);
const ACTIVE = new Set(['in-progress', 'in_progress', 'implementing', 'in-review', 'review', 'ready-for-review']);
const BLOCKED = new Set(['blocked', 'failed', 'rejected']);

export function statusKind(status: string | undefined): StatusKind {
  if (!status) return 'open';
  if (DONE.has(status)) return 'done';
  if (BLOCKED.has(status)) return 'blocked';
  if (ACTIVE.has(status)) return 'active';
  return 'open';
}

export interface ThreadRef {
  id: string;
  title: string;
  type: Artifact['type'];
  status: string;
  kind: StatusKind;
}

export interface Progress { done: number; total: number; unit: string }

/** One acceptance criterion as the thread lists it; `index` is its place in the story's list. */
export interface ThreadCriterion { index: number; id: string; text: string; verified: boolean; untested: boolean }
/** One task; `index` is its place in the story's list. */
export interface ThreadTask { index: number; id: string; text: string; done: boolean }

/** One of a story's test cases: last runs (oldest first), the criteria it covers and its flags. */
export interface ThreadTestCase {
  id: string; title: string; status: string;
  runs: ('passed' | 'failed')[]; covers: string[]; flaky: boolean; stale: boolean;
  /** Set aside as flaky: its results don't count. */
  quarantined: boolean;
}
export interface ThreadNote { author: string; text: string; at: string }

export interface CardThread {
  card: ThreadRef;
  /** Ancestors from the root down to the parent. */
  path: ThreadRef[];
  /** Why the card exists: its own description, trimmed. */
  why: string;
  /** The whole description, when `why` had to be cut. */
  whyFull?: string;
  /** Requirements and other cards it traces to (relation fields). */
  tracesTo: ThreadRef[];
  /** Cards that trace to it. */
  tracedBy: ThreadRef[];
  children: ThreadRef[];
  progress?: Progress;
  acceptance?: { met: number; total: number };
  tasks?: { done: number; total: number };
  criteria: ThreadCriterion[];
  taskList: ThreadTask[];
  dod?: NonNullable<Artifact['dod']>;
  tests?: Artifact['tests'];
  code?: Artifact['code'];
  ux: string[];
  dependsOn: ThreadRef[];
  blocks: ThreadRef[];
  gaps: { errors: number; warnings: number; messages: string[] };
  nextUp?: Artifact['nextUp'];
  fixes: NonNullable<Artifact['fixes']>;
  /** Latest sign-off (requirements, stories) and whether the text changed since. */
  signOff?: Artifact['signOff'];
  /** Requirement / criterion keys that changed after this card was checked. */
  suspect: string[];
  testCases: ThreadTestCase[];
  /** The latest notes agents left on the card, newest first. */
  notes: ThreadNote[];
  commits: NonNullable<Artifact['recentCommits']>;
}

const MAX_NOTES = 3;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function testCasesOf(meta: Record<string, unknown>, criteria: readonly ThreadCriterion[], tests: Artifact['tests'], quarantined: readonly string[] = []): ThreadTestCase[] {
  const acIds = new Set(criteria.map(c => c.id));
  // The extension's list covers every test case linked to the card (by story, criterion or requirement).
  if (tests?.cases) {
    return tests.cases.map(tc => ({
      id: tc.id, title: tc.title, status: tc.status, runs: tc.runs,
      covers: acIds.size ? tc.covers.filter(r => acIds.has(r)) : tc.covers,
      flaky: !!tests.flaky?.includes(tc.id), stale: !!tests.stale?.includes(tc.id), quarantined: quarantined.includes(tc.id),
    }));
  }
  const list = Array.isArray(meta.testCases) ? meta.testCases as Record<string, unknown>[] : [];
  return list.filter(tc => tc && str(tc.id)).map(tc => {
    const id = str(tc.id);
    const runs = (Array.isArray(tc.runHistory) ? tc.runHistory as { status?: unknown }[] : [])
      .map(r => r?.status).filter((s): s is 'passed' | 'failed' => s === 'passed' || s === 'failed');
    return {
      id, title: str(tc.title), status: str(tc.status) || 'draft', runs,
      covers: strings(tc.relatedRequirements).filter(r => acIds.has(r)),
      flaky: !!tests?.flaky?.includes(id), stale: !!tests?.stale?.includes(id), quarantined: quarantined.includes(id),
    };
  });
}

function notesOf(meta: Record<string, unknown>): ThreadNote[] {
  const list = Array.isArray(meta.agentNotes) ? meta.agentNotes as Record<string, unknown>[] : [];
  return list.filter(n => n && str(n.text)).slice(-MAX_NOTES).reverse()
    .map(n => ({ author: str(n.author) || 'Agent', text: str(n.text), at: str(n.at) }));
}

const WHY_MAX = 220;

const refOf = (a: Artifact): ThreadRef => ({
  id: a.id, title: a.title || a.id, type: a.type, status: a.status, kind: statusKind(a.status),
});

function trim(text: string | undefined): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > WHY_MAX ? `${t.slice(0, WHY_MAX - 1).trimEnd()}…` : t;
}

function criterionText(ac: AcceptanceCriterion): string {
  if (ac.criterion?.trim()) return ac.criterion.trim();
  const gwt = [ac.given && `Given ${ac.given}`, ac.when && `when ${ac.when}`, ac.then && `then ${ac.then}`].filter(Boolean).join(', ');
  return gwt || ac.id || '';
}

function criteriaOf(meta: StoryMetadata | undefined, untested: readonly string[]): ThreadCriterion[] {
  return (meta?.acceptanceCriteria ?? []).map((ac, index) => ({
    index,
    id: ac.id ?? `AC-${index + 1}`,
    text: criterionText(ac),
    verified: ac.status === 'verified',
    untested: !!ac.id && untested.includes(ac.id),
  }));
}

function tasksOf(meta: StoryMetadata | undefined): ThreadTask[] {
  return ((meta?.tasks ?? []) as StoryTask[]).map((t, index) => ({
    index, id: t.id ?? `T-${index + 1}`, text: t.description ?? '', done: statusKind(t.status) === 'done',
  }));
}

/** Progress of the work under each card (stories, else tasks), from the mind-map model. */
function progressOf(artifacts: readonly Artifact[]): Map<string, Progress | undefined> {
  const { info } = computeMindmap([...artifacts]);
  return new Map([...info.entries()].map(([id, n]) => [id, n.progress]));
}

/** Count items whose status says they're finished. */
function countDone<T extends { status?: string }>(items: readonly T[] | undefined, done: (s?: string) => boolean) {
  if (!items || items.length === 0) return undefined;
  return { done: items.filter(i => done(i.status)).length, total: items.length };
}

export function buildThread(artifacts: readonly Artifact[], id: string): CardThread | null {
  const byId = new Map(artifacts.map(a => [a.id, a]));
  const card = byId.get(id);
  if (!card) return null;

  const path: ThreadRef[] = [];
  const seen = new Set([id]);
  for (let p = card.parentId ? byId.get(card.parentId) : undefined; p && !seen.has(p.id); p = p.parentId ? byId.get(p.parentId) : undefined) {
    seen.add(p.id);
    path.unshift(refOf(p));
  }

  const refs = (ids: readonly string[] | undefined) =>
    [...new Set(ids ?? [])].map(x => byId.get(x)).filter((a): a is Artifact => !!a).map(refOf);

  const meta = card.metadata as StoryMetadata | undefined;
  const acs = card.type === 'story' ? countDone(meta?.acceptanceCriteria, s => s === 'verified') : undefined;
  const tasks = card.type === 'story' ? countDone(meta?.tasks as { status?: string }[] | undefined, s => statusKind(s) === 'done') : undefined;

  return {
    card: refOf(card),
    path,
    why: trim(card.description),
    ...((card.description ?? '').replace(/\s+/g, ' ').trim().length > WHY_MAX ?{ whyFull: card.description!.trim() } : {}),
    tracesTo: refs(card.links),
    tracedBy: artifacts.filter(a => a.links?.includes(id)).map(refOf),
    children: artifacts.filter(a => a.parentId === id).map(refOf),
    progress: progressOf(artifacts).get(id),
    acceptance: acs ? { met: acs.done, total: acs.total } : undefined,
    tasks,
    criteria: card.type === 'story' ? criteriaOf(meta, card.untestedAcs ?? []) : [],
    taskList: card.type === 'story' ? tasksOf(meta) : [],
    ...(card.dod?.length ? { dod: card.dod } : {}),
    tests: card.tests,
    code: card.code,
    ux: card.ux ?? [],
    dependsOn: refs(card.dependencies),
    blocks: artifacts.filter(a => a.dependencies?.includes(id)).map(refOf),
    gaps: card.validation ?? { errors: 0, warnings: 0, messages: [] },
    nextUp: card.nextUp,
    fixes: card.fixes ?? [],
    ...(card.signOff ? { signOff: card.signOff } : {}),
    suspect: card.suspect ?? [],
    ...storyExtras(card),
  };
}

function storyExtras(card: Artifact): Pick<CardThread, 'testCases' | 'notes' | 'commits'> {
  if (card.type !== 'story') return { testCases: testCasesOf({}, [], card.tests, card.quarantined), notes: [], commits: [] };
  const meta = (card.metadata ?? {}) as Record<string, unknown>;
  const criteria = criteriaOf(meta as StoryMetadata, card.untestedAcs ?? []);
  return {
    testCases: testCasesOf(meta, criteria, card.tests, card.quarantined),
    notes: notesOf(meta),
    commits: card.recentCommits ?? [],
  };
}

export interface ProjectHome {
  title: string;
  why: string;
  epics: { ref: ThreadRef; progress?: Progress }[];
  /** Cards with validation findings or failing tests, errors first (all of them; the view shows the first few). */
  gaps: { ref: ThreadRef; errors: number; warnings: number; failingTests: number; first: string }[];
  /** The next steps of the process, best-ranked first (all of them). */
  nextUp: { ref: ThreadRef; nextUp: NonNullable<Artifact['nextUp']> }[];
  counts: { cards: number; done: number; blocked: number };
  /** The latest commits naming cards, newest first. */
  activity: { ref: ThreadRef; sha: string; date?: string; message: string }[];
}

const HOME_ACTIVITY = 8;


export interface HomeFilter {
  /** Only this epic and the cards under it. */
  epic?: string;
  /** Only next steps for this role. */
  role?: string;
}

/** The card and everything under it (parent links), cycle-safe. */
export function subtree(artifacts: readonly Artifact[], rootId: string): Artifact[] {
  const keep = new Set([rootId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const a of artifacts) {
      if (a.parentId && keep.has(a.parentId) && !keep.has(a.id)) { keep.add(a.id); grew = true; }
    }
  }
  return artifacts.filter(a => keep.has(a.id));
}

/** The roles that have a next step, for the role filter. */
export function nextUpRoles(artifacts: readonly Artifact[]): string[] {
  return [...new Set(artifacts.flatMap(a => (a.nextUp ? [a.nextUp.role] : [])))].sort();
}

/** The project home, optionally narrowed to one epic and / or one role. The title stays the project's. */
export function buildFilteredHome(artifacts: readonly Artifact[], filter: HomeFilter): ProjectHome {
  const whole = buildHome(artifacts);
  const scoped = filter.epic ? subtree(artifacts, filter.epic) : artifacts;
  const home = filter.epic ? buildHome(scoped) : whole;
  return {
    ...home,
    title: whole.title,
    why: whole.why,
    nextUp: filter.role ? home.nextUp.filter(n => n.nextUp.role === filter.role) : home.nextUp,
  };
}

export function buildHome(artifacts: readonly Artifact[]): ProjectHome {
  const anchor = artifacts.find(a => a.type === 'vision') ?? artifacts.find(a => a.type === 'prd')
    ?? artifacts.find(a => a.type === 'product-brief');
  const progress = progressOf(artifacts);

  const gapScore = (a: Artifact) => (a.validation?.errors ?? 0) * 100 + (a.tests?.failed ?? 0) * 10 + (a.validation?.warnings ?? 0);
  const gaps = artifacts
    .filter(a => gapScore(a) > 0)
    .sort((a, b) => gapScore(b) - gapScore(a))
    .map(a => ({
      ref: refOf(a),
      errors: a.validation?.errors ?? 0,
      warnings: a.validation?.warnings ?? 0,
      failingTests: a.tests?.failed ?? 0,
      first: a.validation?.messages[0] ?? (a.tests?.failed ? `${a.tests.failed} failing test${a.tests.failed === 1 ? '' : 's'}` : ''),
    }));

  const nextUp = artifacts
    .filter((a): a is Artifact & { nextUp: NonNullable<Artifact['nextUp']> } => !!a.nextUp)
    .sort((a, b) => a.nextUp.rank - b.nextUp.rank)
    .map(a => ({ ref: refOf(a), nextUp: a.nextUp }));

  const kinds = artifacts.map(a => statusKind(a.status));
  const activity = artifacts
    .flatMap(a => (a.recentCommits ?? []).map(c => ({ ref: refOf(a), ...c })))
    .sort((x, y) => (y.date ?? '').localeCompare(x.date ?? ''))
    .slice(0, HOME_ACTIVITY);
  return {
    title: anchor?.title ?? 'Your project',
    why: trim(anchor?.description),
    epics: artifacts.filter(a => a.type === 'epic').map(a => ({ ref: refOf(a), progress: progress.get(a.id) })),
    gaps,
    nextUp,
    activity,
    counts: {
      cards: artifacts.length,
      done: kinds.filter(k => k === 'done').length,
      blocked: kinds.filter(k => k === 'blocked').length,
    },
  };
}

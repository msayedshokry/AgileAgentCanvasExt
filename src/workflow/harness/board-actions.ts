// ─── Board actions from an agent's verdict ──────────────────────────────────
// Agents ask things of the board through their verdict file (see
// docs/plans/2026-11-25-agent-board-protocol.md, D1/D2):
//   board.questions  — things only the user can answer (→ Inbox)
//   board.proposals  — new cards the agent thinks are needed (→ approval)
//   board.handoff    — the agent who should take this card next
//   board.notes      — what the next agent on this card should know
//   board.memory     — lessons for every agent on the board (project-memory.ts)
//   board.testResults — results of the project's test cases the agent ran
//   board.dodConfirmed — Definition of Done items this story now meets
// and the lead agent plans through a `lead` block (D5). Everything here is
// untrusted model output: it is shape-checked and length-capped before any of
// it reaches the board, and what is dropped is reported, never silent. Pure.

export const LIMITS = {
  questions: 3,
  consults: 3,
  proposals: 5,
  leadStories: 12,
  leadAssignments: 12,
  notesChars: 2000,
  memory: 3,
  memoryChars: 500,
  textChars: 4000,
  titleChars: 200,
  acceptanceItems: 10,
  testResults: 50,
  dodConfirmed: 20,
} as const;

export interface BoardProposal { readonly title: string; readonly description?: string; readonly why?: string }
export interface BoardHandoff { readonly to: string; readonly note?: string }
export interface BoardTestResult { readonly id: string; readonly status: 'passed' | 'failed' }
/** A question for a teammate (consult.ts), from a verdict question with "to". */
export interface BoardConsult { readonly to: string; readonly question: string; readonly context?: string }

export interface BoardActions {
  readonly questions: readonly string[];
  /** Questions for teammates; answered by them, or by the user when they can't. */
  readonly consults?: readonly BoardConsult[];
  readonly proposals: readonly BoardProposal[];
  readonly handoff?: BoardHandoff;
  readonly notes?: string;
  /** Lessons worth remembering beyond this card. */
  readonly memory?: readonly string[];
  /** Test cases the agent ran in this run, by test-case id. */
  readonly testResults?: readonly BoardTestResult[];
  /** Definition of Done item ids the card now meets. */
  readonly dodConfirmed?: readonly string[];
}

export interface LeadStory { readonly ref: string; readonly title: string; readonly description?: string; readonly acceptance?: readonly string[] }
export interface LeadAssignment { readonly card: string; readonly to: string; readonly why?: string }
export type LeadNext = 'wait' | 'review' | 'ask';

export interface LeadPlan {
  readonly stories: readonly LeadStory[];
  readonly assign: readonly LeadAssignment[];
  readonly next: LeadNext;
}

export interface Sanitized<T> { readonly value: T; readonly dropped: readonly string[] }

export const NO_BOARD_ACTIONS: BoardActions = { questions: [], proposals: [] };

const ID = /^[A-Za-z0-9][\w.-]{0,79}$/;

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function capped<T>(items: T[], max: number, what: string, dropped: string[]): T[] {
  if (items.length > max) dropped.push(`${items.length - max} ${what} over the limit of ${max}`);
  return items.slice(0, max);
}

export function sanitizeBoardActions(raw: unknown): Sanitized<BoardActions> {
  const dropped: string[] = [];
  if (raw === undefined || raw === null) return { value: NO_BOARD_ACTIONS, dropped };
  if (typeof raw !== 'object') return { value: NO_BOARD_ACTIONS, dropped: ['the "board" block was not an object'] };
  const obj = raw as Record<string, unknown>;

  const forUser: string[] = [];
  const forTeam: BoardConsult[] = [];
  for (const q of list(obj.questions)) {
    const rec = (typeof q === 'object' && q ? q : {}) as Record<string, unknown>;
    const question = text(typeof q === 'object' && q ? rec.text : q, LIMITS.textChars);
    if (!question) continue;
    const to = typeof rec.to === 'string' ? rec.to.trim().slice(0, 80) : '';
    const context = text(rec.context, LIMITS.textChars);
    if (to && !/^(user|you|me)$/i.test(to)) forTeam.push({ to, question, ...(context ? { context } : {}) });
    else forUser.push(question);
  }
  const questions = capped(forUser, LIMITS.questions, 'questions', dropped);
  const consults = capped(forTeam, LIMITS.consults, 'questions for teammates', dropped);

  const seenTitles = new Set<string>();
  const proposals = capped(list(obj.proposals).flatMap((p): BoardProposal[] => {
    const rec = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    const title = text(rec.title, LIMITS.titleChars);
    if (!title) { dropped.push('a proposal without a title'); return []; }
    const key = title.toLowerCase();
    if (seenTitles.has(key)) { dropped.push(`a duplicate proposal "${title}"`); return []; }
    seenTitles.add(key);
    const description = text(rec.description, LIMITS.textChars);
    const why = text(rec.why, LIMITS.textChars);
    return [{ title, ...(description ? { description } : {}), ...(why ? { why } : {}) }];
  }), LIMITS.proposals, 'proposals', dropped);

  let handoff: BoardHandoff | undefined;
  if (obj.handoff !== undefined) {
    const rec = (obj.handoff && typeof obj.handoff === 'object' ? obj.handoff : {}) as Record<string, unknown>;
    const to = typeof rec.to === 'string' && ID.test(rec.to.trim()) ? rec.to.trim() : undefined;
    const note = text(rec.note, LIMITS.textChars);
    if (to) handoff = { to, ...(note ? { note } : {}) };
    else dropped.push('a handoff without a valid agent id');
  }

  const notes = text(obj.notes, LIMITS.notesChars);
  const memory = capped(
    list(obj.memory).map((m) => text(m, LIMITS.memoryChars)).filter((m): m is string => !!m),
    LIMITS.memory, 'memory items', dropped,
  );
  const testResults = sanitizeTestResults(obj.testResults, dropped);
  const dodConfirmed = capped(idList(obj.dodConfirmed, 'Definition of Done id', dropped), LIMITS.dodConfirmed, 'Definition of Done ids', dropped);
  return {
    value: {
      questions, ...(consults.length ? { consults } : {}), proposals, ...(handoff ? { handoff } : {}), ...(notes ? { notes } : {}), ...(memory.length ? { memory } : {}),
      ...(testResults.length ? { testResults } : {}), ...(dodConfirmed.length ? { dodConfirmed } : {}),
    },
    dropped,
  };
}

function resultStatus(v: unknown): BoardTestResult['status'] | undefined {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s === 'passed' || s === 'pass' ? 'passed' : s === 'failed' || s === 'fail' ? 'failed' : undefined;
}

/** One result per test case (the last one wins), ids and statuses checked. */
function sanitizeTestResults(raw: unknown, dropped: string[]): BoardTestResult[] {
  const byId = new Map<string, BoardTestResult>();
  for (const r of list(raw)) {
    const rec = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const id = typeof rec.id === 'string' && ID.test(rec.id.trim()) ? rec.id.trim() : undefined;
    const status = resultStatus(rec.status);
    if (!id || !status) { dropped.push('a test result without a test-case id and a status of passed or failed'); continue; }
    byId.set(id, { id, status });
  }
  return capped([...byId.values()], LIMITS.testResults, 'test results', dropped);
}

function idList(raw: unknown, what: string, dropped: string[]): string[] {
  const ids = new Set<string>();
  for (const v of list(raw)) {
    const id = typeof v === 'string' ? v.trim() : '';
    if (ID.test(id)) ids.add(id);
    else dropped.push(`an invalid ${what}`);
  }
  return [...ids];
}

export function sanitizeLeadPlan(raw: unknown): Sanitized<LeadPlan | undefined> {
  const dropped: string[] = [];
  if (raw === undefined || raw === null) return { value: undefined, dropped };
  if (typeof raw !== 'object') return { value: undefined, dropped: ['the "lead" block was not an object'] };
  const obj = raw as Record<string, unknown>;

  const refs = new Set<string>();
  const stories = capped(list(obj.stories).flatMap((s): LeadStory[] => {
    const rec = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const ref = typeof rec.ref === 'string' && ID.test(rec.ref) ? rec.ref : undefined;
    const title = text(rec.title, LIMITS.titleChars);
    if (!ref || !title || refs.has(ref)) { dropped.push('a story without a unique ref and a title'); return []; }
    refs.add(ref);
    const description = text(rec.description, LIMITS.textChars);
    const acceptance = list(rec.acceptance).map((a) => text(a, LIMITS.textChars)).filter((a): a is string => !!a).slice(0, LIMITS.acceptanceItems);
    return [{ ref, title, ...(description ? { description } : {}), ...(acceptance.length ? { acceptance } : {}) }];
  }), LIMITS.leadStories, 'stories', dropped);

  const assign = capped(list(obj.assign).flatMap((a): LeadAssignment[] => {
    const rec = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
    const card = typeof rec.card === 'string' && ID.test(rec.card) ? rec.card : undefined;
    const to = typeof rec.to === 'string' && ID.test(rec.to) ? rec.to : undefined;
    if (!card || !to) { dropped.push('an assignment without a card and an agent'); return []; }
    const why = text(rec.why, LIMITS.textChars);
    return [{ card, to, ...(why ? { why } : {}) }];
  }), LIMITS.leadAssignments, 'assignments', dropped);

  const next: LeadNext = obj.next === 'review' || obj.next === 'ask' ? obj.next : 'wait';
  if (obj.next !== undefined && obj.next !== next) dropped.push(`an unknown "next" value; using "wait"`);
  return { value: { stories, assign, next }, dropped };
}

/** True when the agent asked the board for anything. */
export function hasBoardActions(a: BoardActions): boolean {
  return a.questions.length > 0 || !!a.consults?.length || a.proposals.length > 0 || !!a.handoff || !!a.notes || !!a.memory?.length
    || !!a.testResults?.length || !!a.dodConfirmed?.length;
}

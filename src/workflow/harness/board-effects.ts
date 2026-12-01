// ─── From an agent's verdict to board effects ────────────────────────────────
// Decides what the board does with a sanitized verdict (board-actions.ts):
// which notes to save, questions to raise, proposals to queue for approval,
// and whether a handoff is allowed. Pure, so every rule is unit-tested; the
// side effects live in views/board-protocol.ts.
// See docs/plans/2026-11-25-agent-board-protocol.md, D2 and flows A–D.

import type { BoardConsult, BoardProposal, BoardTestResult } from './board-actions';
import type { TeamAgent } from './agent-team';
import type { KanbanVerdict } from '../kanban-verdict';
import type { MemoryKind } from './project-memory';

/** workflowId of board tool calls during a run (views/board-live.ts), as opposed to final verdicts. */
export const LIVE_WORKFLOW = 'live';

export interface MemoryNote { readonly kind: MemoryKind; readonly author: string; readonly text: string }

export type BoardEffect =
  | { readonly type: 'note'; readonly author: string; readonly text: string }
  | { readonly type: 'questions'; readonly author: string; readonly questions: readonly string[] }
  | { readonly type: 'consults'; readonly author: string; readonly agent?: TeamAgent; readonly consults: readonly BoardConsult[] }
  | { readonly type: 'proposals'; readonly author: string; readonly proposals: readonly BoardProposal[] }
  | { readonly type: 'handoff'; readonly to: TeamAgent; readonly from: string; readonly note?: string }
  | { readonly type: 'remember'; readonly entries: readonly MemoryNote[] }
  | { readonly type: 'results'; readonly author: string; readonly testResults: readonly BoardTestResult[]; readonly dodConfirmed: readonly string[] };

export interface PlanInput {
  readonly verdict: KanbanVerdict;
  /** The agent that ran; undefined when the card had no assignee. */
  readonly agent?: TeamAgent;
  /** Label for an unassigned run (the CLI's name). */
  readonly fallbackAuthor: string;
  readonly roster: readonly TeamAgent[];
  /**
   * The run's final verdict, not a live board tool call. Only final notes and
   * stuck runs go to project memory, so progress notes don't flood it.
   */
  readonly final?: boolean;
}

/** What a verdict adds to project memory (project-memory.ts). */
export function memoryNotes(verdict: KanbanVerdict, author: string, final: boolean): MemoryNote[] {
  const board = verdict.board;
  const notes: MemoryNote[] = (board?.memory ?? []).map((text) => ({ kind: 'lesson', author, text }));
  if (!final) return notes;
  if (board?.notes) notes.push({ kind: 'note', author, text: board.notes });
  const summary = verdict.summary?.trim();
  if (verdict.verdict === 'BLOCKED' && summary && !board?.questions.length && !board?.consults?.length) {
    notes.push({ kind: 'failure', author, text: `Blocked: ${summary}` });
  }
  return notes;
}

export function planBoardEffects({ verdict, agent, fallbackAuthor, roster, final = false }: PlanInput): BoardEffect[] {
  const author = agent?.name ?? fallbackAuthor;
  const board = verdict.board;
  const effects: BoardEffect[] = [];
  const problems = [...(verdict.boardDropped ?? [])];

  if (board?.notes) effects.push({ type: 'note', author, text: board.notes });
  if (board?.questions.length) effects.push({ type: 'questions', author, questions: board.questions });
  // Final verdicts only: a live board_ask with "to" is answered in the run (views/board-live.ts).
  if (final && board?.consults?.length) effects.push({ type: 'consults', author, ...(agent ? { agent } : {}), consults: board.consults });
  if (board?.proposals.length) effects.push({ type: 'proposals', author, proposals: board.proposals });
  // Only the final verdict: a live report repeated at the end would count the same run twice.
  if (final && (board?.testResults?.length || board?.dodConfirmed?.length)) {
    effects.push({ type: 'results', author, testResults: board.testResults ?? [], dodConfirmed: board.dodConfirmed ?? [] });
  }

  if (board?.handoff) {
    const to = roster.find((a) => a.id === board.handoff!.to);
    if (!to) problems.push(`a handoff to "${board.handoff.to}", who is not on the team`);
    else if (to.id === agent?.id) problems.push('a handoff to itself');
    else if (to.lead) problems.push(`a handoff to the lead "${to.name}" (the lead plans; it does not take stories)`);
    else effects.push({ type: 'handoff', to, from: author, ...(board.handoff.note ? { note: board.handoff.note } : {}) });
  }

  if (problems.length) {
    effects.push({ type: 'note', author: 'Board', text: `Ignored from ${author}'s verdict: ${problems.join('; ')}.` });
  }
  const remember = memoryNotes(verdict, author, final);
  if (remember.length) effects.push({ type: 'remember', entries: remember });
  return effects;
}

/** Text of the follow-up the agent gets once the user answers its questions. */
export function answerFollowUp(questions: readonly string[], answer: string): string {
  return `You asked:\n${questions.map((q) => `- ${q}`).join('\n')}\n\nThe user answered:\n${answer.trim()}`;
}

/** Card notes are capped so the brief stays short; oldest go first. */
export const MAX_CARD_NOTES = 20;

export function appendNote<T>(existing: readonly T[], note: T): T[] {
  return [...existing, note].slice(-MAX_CARD_NOTES);
}

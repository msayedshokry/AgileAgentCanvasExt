// ─── Consults on the board ───────────────────────────────────────────────────
// Where an agent's question addressed to a teammate is answered: from a live
// run's board_ask (views/board-live.ts) and from a verdict's questions
// (views/board-protocol.ts). Picks who answers (consult.ts), runs the teammate
// in the card's folder with its changes undone (consult-runner.ts), and puts
// the question and the answer on the card. What cannot be answered by an
// agent goes back to the caller, which asks the user instead.

import * as fs from 'fs';
import * as path from 'path';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArtifactChanges } from '../types';
import { readAgentTeam, type TeamAgent } from '../workflow/harness/agent-team';
import { readAgentNotes, type AgentNote } from '../workflow/harness/agent-brief';
import { appendNote } from '../workflow/harness/board-effects';
import { askCliIn } from '../workflow/harness/cli-ask';
import { askedNote, consultReply, earlierAnswer, resolveConsultTarget } from '../workflow/harness/consult';
import { runConsult, snapshotGuard, type ConsultRunnerDeps } from '../workflow/harness/consult-runner';
import { budgetBlockReason, recordOneOffRun } from '../workflow/harness/one-off-runs';
import { loadMemory, searchMemory } from '../workflow/harness/project-memory';
import { resolveBoardHarness } from '../workflow/harness/board-harness';
import { worktreePathFor } from '../workflow/harness/card-worktree';
import { workspaceRoot } from '../workflow/harness/card-isolation';
import { getOutputFolder } from '../workflow/kanban-verdict';
import { runOutputFolder, terminalExecutor } from '../workflow/terminal-executor';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';

const logger = createLogger('consults');
/** Teammates answering at once across the board; more wait their turn. */
const MAX_AT_ONCE = 2;
const MEMORY_HITS = 5;

export interface ConsultAsk {
  readonly cardId: string;
  /** The asking agent (undefined: the card's default agent). */
  readonly asker?: TeamAgent;
  readonly askerName: string;
  readonly to?: string;
  readonly question: string;
  readonly context?: string;
  /** The folder the asking run works in; defaults to the card's worktree, else the checkout. */
  readonly cwd?: string;
  readonly signal?: AbortSignal;
}

export type ConsultDone =
  /** A teammate answered (or pointed to someone else); `reply` is what the asker is told. */
  | { readonly kind: 'answered'; readonly teammate: TeamAgent; readonly reply: string }
  /** The user should answer; `reason` says why it came to them, if not asked directly. */
  | { readonly kind: 'user'; readonly reason?: string; readonly person?: TeamAgent };

type Store = Pick<ArtifactStore, 'findArtifactById' | 'updateArtifact'>;

let running = 0;
const waiting: Array<() => void> = [];

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** The card's folder: its own worktree when it has one, else the checkout. */
export function cardFolder(cardId: string): string | undefined {
  const root = workspaceRoot();
  if (!root) return undefined;
  const wt = worktreePathFor(root, cardId);
  return fs.existsSync(wt) ? wt : root;
}

function text(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/** The card as the teammate needs it: title, user story, acceptance criteria. */
function cardSummary(artifact: unknown, id: string): { id: string; title?: string; userStory?: string; acceptance?: string[] } {
  const a = (artifact ?? {}) as Record<string, unknown>;
  const us = a.userStory;
  const userStory = text(us) ?? (us && typeof us === 'object'
    ? ['asA', 'iWant', 'soThat'].map((k) => text((us as Record<string, unknown>)[k])).filter(Boolean).join(' · ') || undefined
    : undefined);
  const acceptance = (Array.isArray(a.acceptanceCriteria) ? a.acceptanceCriteria : []).flatMap((c): string[] => {
    const t = text(c) ?? (c && typeof c === 'object'
      ? text((c as Record<string, unknown>).criterion) ?? (['given', 'when', 'then'].map((k) => text((c as Record<string, unknown>)[k])).filter(Boolean).join(' / ') || undefined)
      : undefined);
    return t ? [t] : [];
  }).slice(0, 12);
  return { id, ...(text(a.title) ? { title: text(a.title) } : {}), ...(userStory ? { userStory } : {}), ...(acceptance.length ? { acceptance } : {}) };
}

async function noteOnCard(store: Store, cardId: string, author: string, body: string): Promise<void> {
  const found = store.findArtifactById(cardId);
  if (!found) return;
  const note: AgentNote = { author, text: body, at: new Date().toISOString().slice(0, 16).replace('T', ' ') };
  await store.updateArtifact(found.type, cardId, { metadata: { agentNotes: appendNote(readAgentNotes(found.artifact), note) } } as ArtifactChanges);
}

export const defaultRunnerDeps: ConsultRunnerDeps = {
  resolveCli: async (agent) => {
    const resolved = await resolveBoardHarness(agent.harness);
    if (resolved.kind === 'cli') return { adapter: resolved.adapter, binary: resolved.binary };
    return { error: resolved.kind === 'none' ? resolved.message : `${agent.name} runs on VS Code's model, which cannot read the card's code` };
  },
  ask: askCliIn,
  guard: snapshotGuard,
  record: (run) => recordOneOffRun(getOutputFolder(), run),
  budgetBlock: budgetBlockReason,
};

/**
 * Ask whoever the question is for. A teammate's answer comes back as
 * `answered`; everything else (no `to`, a person, an agent that could not or
 * would not answer) as `user`, for the caller to ask the user. Never throws.
 */
export async function consultTeammate(store: Store, ask: ConsultAsk, deps: ConsultRunnerDeps = defaultRunnerDeps): Promise<ConsultDone> {
  try {
    const team = readAgentTeam(getOutputFolder()).team;
    const target = resolveConsultTarget(team, ask.to, ask.asker?.id);
    if (target.kind === 'user') return { kind: 'user', ...(target.note ? { reason: target.note } : {}), ...(target.person ? { person: target.person } : {}) };
    const teammate = target.agent;
    const found = store.findArtifactById(ask.cardId);
    const earlier = found ? earlierAnswer(readAgentNotes(found.artifact), teammate.name, ask.question) : undefined;
    if (earlier) return { kind: 'answered', teammate, reply: `${teammate.name} answered earlier on this card:\n${earlier}` };
    const cwd = ask.cwd ?? cardFolder(ask.cardId);
    if (!found || !cwd) return { kind: 'user', reason: `${teammate.name} could not be asked: the card or its folder is gone` };
    // Undoing the teammate's changes in a checkout other agents are editing could undo theirs too.
    const others = cwd === workspaceRoot() ? (terminalExecutor?.cardsInCheckout() ?? []).filter((id) => id !== ask.cardId) : [];
    if (others.length) return { kind: 'user', reason: `${teammate.name} was not asked: ${others.join(', ')} ${others.length === 1 ? 'is' : 'are'} also working in your checkout` };
    await noteOnCard(store, ask.cardId, ask.askerName, askedNote(teammate.name, ask.question, target.note));
    const result = await slot(() => runConsult(deps, {
      agent: teammate, from: ask.askerName, card: cardSummary(found.artifact, ask.cardId), notes: readAgentNotes(found.artifact),
      memory: searchMemory(loadMemory(getOutputFolder()), ask.question, MEMORY_HITS), question: ask.question,
      ...(ask.context ? { context: ask.context } : {}), roster: team.agents, cwd,
      answerDir: path.join(runOutputFolder(cwd), 'consults'), boardDir: runOutputFolder(cwd), ...(ask.signal ? { signal: ask.signal } : {}),
    }));
    if (result.restored.length) {
      await noteOnCard(store, ask.cardId, 'Board', `Undid ${teammate.name}'s changes to ${result.restored.join(', ')}: a teammate answering a question does not edit the card's work.`);
    }
    if (!result.ok) {
      await noteOnCard(store, ask.cardId, 'Board', `${teammate.name} could not answer: ${result.error}`);
      return { kind: 'user', reason: `${teammate.name} could not answer (${result.error})` };
    }
    const reply = consultReply(teammate.name, result.outcome);
    await noteOnCard(store, ask.cardId, teammate.name, result.outcome.kind === 'answer' ? result.outcome.text : reply);
    if (result.outcome.kind === 'needsUser') return { kind: 'user', reason: `${teammate.name} says only you can decide this: ${result.outcome.why}` };
    return { kind: 'answered', teammate, reply };
  } catch (err) {
    logger.warn(`[Consults] ${ask.cardId}: ${errMsg(err)}`);
    return { kind: 'user', reason: `the teammate could not be asked (${errMsg(err)})` };
  }
}

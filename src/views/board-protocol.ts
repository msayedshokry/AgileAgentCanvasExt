// ─── Board protocol: applying what agents ask of the board ──────────────────
// Every finished run's verdict arrives here (terminal-executor `agentVerdicts`).
// The pure planner (workflow/harness/board-effects.ts) decides what to do; this
// file does it against the card store, the Inbox, the team file and the
// proposal review. Answers to questions come back through `kanban:answerQuestions`.
// See docs/plans/2026-11-25-agent-board-protocol.md (D2, flows A–D).

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArtifactChanges } from '../types';
import { agentVerdicts, setEpicContextResolver, setProjectMemoryResolver, setTeamHintsResolver, terminalExecutor, type AgentVerdictEvent } from '../workflow/terminal-executor';
import { liveQuestions, registerBoardLive } from './board-live';
import { normalizeQuestion } from '../workflow/board-live/live-questions';
import { answerFollowUp, appendNote, LIVE_WORKFLOW, planBoardEffects, type BoardEffect, type MemoryNote } from '../workflow/harness/board-effects';
import { loadMemory, memoryEntry, memoryForBrief, rememberEntries, searchMemory, type MemoryEntry } from '../workflow/harness/project-memory';
import { readAgentNotes, type AgentNote } from '../workflow/harness/agent-brief';
import { readEpicContext, validateEpicContext, type EpicContext } from '../workflow/harness/epic-context';
import { assignedAgent, capacityOf, isPerson, readAgentTeam, withAssignment, writeAgentTeam, type AgentTeam } from '../workflow/harness/agent-team';
import { agentWaitAlert, setAgentResolver } from '../workflow/kanban-orchestrator';
import { getHarnessAdapter } from '../workflow/harness/harness-adapters';
import { goalDecomposer, type ProposedStory } from '../workflow/goal-decomposer';
import { getOutputFolder } from '../workflow/kanban-verdict';
import { dismissNeedsYou, needsYouList, notifyNeedsYou, type AttentionExtra, type AttentionKind } from './needs-you';
import { followUpSender, recordYouSafely } from './follow-up-messages';
import { consultTeammate, type ConsultAsk, type ConsultDone } from './consults';
import { consultFollowUp, teamHints } from '../workflow/harness/consult';
import { confirmDod } from '../validation/dod';
import { storeUpdate } from '../validation/fix-plans';
import { resultChanges } from '../validation/test-results';
import { buildProjectIndex, storyFiles, type ProjectIndex } from '../validation/project-index';
import type { Story } from '../types';
import { passHashes } from '../validation/suspect-links';
import { traceElement } from '../validation/queries';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';

const logger = createLogger('board-protocol');
const CONFIG = 'agileagentcanvas';

/** Inbox key for a card's pending proposals (separate from the card's own entry). */
export const proposalKey = (cardId: string) => `PROPOSALS-${cardId}`;

export interface BoardProtocolDeps {
  readonly store: Pick<ArtifactStore, 'findArtifactById' | 'updateArtifact' | 'getEpics' | 'getState'>;
  readonly readTeam: () => AgentTeam;
  readonly writeTeam: (team: AgentTeam) => void;
  readonly notify: (key: string, kind: AttentionKind, reason: string, extra?: AttentionExtra) => void;
  readonly propose: (summary: string, source: { cardId: string; agent: string }, stories: ProposedStory[]) => { id: string };
  readonly autoApprove: () => boolean;
  /** Approve every story of a proposal and turn them into cards. */
  readonly approveAll: (goalId: string) => Promise<void>;
  readonly now: () => Date;
  /** Adds entries to project memory (project-memory.ts). */
  readonly remember?: (entries: readonly MemoryEntry[]) => void;
  /** Ask a teammate (views/consults.ts). */
  readonly consult?: (ask: ConsultAsk) => Promise<ConsultDone>;
  /** Send the card's agent a follow-up in the same conversation. */
  readonly followUp?: (cardId: string, text: string) => Promise<void>;
  /** The questions already waiting on the user for this card. */
  readonly pendingQuestions?: (cardId: string) => readonly string[];
}

/** The epic a card belongs to: itself when it is an epic, else the epic holding it. */
export function epicOf(store: Pick<ArtifactStore, 'getEpics'>, cardId: string): string | undefined {
  for (const epic of store.getEpics()) {
    if (epic.id === cardId) return epic.id;
    if ((epic.stories ?? []).some((s) => s.id === cardId)) return epic.id;
  }
  return undefined;
}

/** The context attached to a card's epic, for its brief. */
export function epicContextFor(store: Pick<ArtifactStore, 'getEpics'>, cardId: string): { epicId: string; context: EpicContext } | undefined {
  const epicId = epicOf(store, cardId);
  const context = epicId ? readEpicContext(store.getEpics().find((e) => e.id === epicId)) : undefined;
  return epicId && context ? { epicId, context } : undefined;
}

/** Save an epic's context from its detail panel. */
export async function saveEpicContext(store: ArtifactStore, epicId: string, raw: unknown, post: (m: Record<string, unknown>) => void): Promise<void> {
  if (!store.getEpics().some((e) => e.id === epicId)) {
    post({ type: 'kanban:epicContextError', artifactId: epicId, error: 'That epic no longer exists.' });
    return;
  }
  const result = validateEpicContext(raw);
  if ('error' in result) {
    post({ type: 'kanban:epicContextError', artifactId: epicId, error: result.error });
    return;
  }
  await store.updateArtifact('epic', epicId, { metadata: { agentContext: result.context } } as ArtifactChanges);
  post({ type: 'kanban:epicContextSaved', artifactId: epicId, context: result.context });
}

async function addNote(deps: BoardProtocolDeps, cardId: string, author: string, text: string): Promise<void> {
  const found = deps.store.findArtifactById(cardId);
  if (!found) return;
  const note: AgentNote = { author, text, at: deps.now().toISOString().slice(0, 16).replace('T', ' ') };
  await deps.store.updateArtifact(found.type, cardId, { metadata: { agentNotes: appendNote(readAgentNotes(found.artifact), note) } } as ArtifactChanges);
}

/** Add to project memory, scoped to the card and its epic. Never throws: memory is a help, not a gate. */
export function rememberFor(deps: Pick<BoardProtocolDeps, 'store' | 'now' | 'remember'>, cardId: string, notes: readonly MemoryNote[]): void {
  if (!deps.remember || notes.length === 0) return;
  try {
    const date = deps.now().toISOString();
    const epicId = epicOf(deps.store, cardId);
    const entries = notes.flatMap((n) => memoryEntry({ ...n, date, cardId, ...(epicId ? { epicId } : {}) }) ?? []);
    deps.remember(entries);
  } catch (err) {
    logger.warn(`[BoardProtocol] Could not add to project memory for ${cardId}: ${errMsg(err)}`);
  }
}

/** The project-memory section of a card's brief. */
export function memoryBriefFor(store: Pick<ArtifactStore, 'getEpics'>, outputFolder: string, cardId: string): string | undefined {
  return memoryForBrief(loadMemory(outputFolder), { cardId, epicId: epicOf(store, cardId) });
}

async function applyEffect(deps: BoardProtocolDeps, cardId: string, effect: BoardEffect): Promise<void> {
  switch (effect.type) {
    case 'note':
      await addNote(deps, cardId, effect.author, effect.text);
      return;
    case 'questions': {
      // A question the user already answered during the run (board_ask) is not asked again.
      const answered = liveQuestions.takeAnswered(cardId);
      const open = effect.questions.filter((q) => !answered.has(normalizeQuestion(q)));
      if (open.length === 0) return;
      deps.notify(cardId, 'question', `${effect.author} asks ${open.length === 1 ? 'a question' : `${open.length} questions`}`, { details: open });
      return;
    }
    case 'consults':
      // Teammates take minutes: answer in the background, so the rest of the verdict applies now.
      void answerConsults(deps, cardId, effect).catch((err) => logger.warn(`[BoardProtocol] consults on ${cardId} failed: ${errMsg(err)}`));
      return;
    case 'proposals': {
      const epicId = epicOf(deps.store, cardId);
      const stories: ProposedStory[] = effect.proposals.map((p, i) => ({
        id: `${cardId}-p${Date.now()}-${i}`,
        title: p.title,
        description: [p.description, p.why ? `Why: ${p.why}` : ''].filter(Boolean).join('\n\n'),
        ...(epicId ? { epicId } : {}),
      }));
      const goal = deps.propose(`Proposed by ${effect.author} while working on ${cardId}`, { cardId, agent: effect.author }, stories);
      if (deps.autoApprove()) {
        await deps.approveAll(goal.id);
        await addNote(deps, cardId, 'Board', `Created ${stories.length} card(s) ${effect.author} proposed (auto-approve is on).`);
      } else {
        deps.notify(proposalKey(cardId), 'proposal', `${effect.author} proposes ${stories.length} new card${stories.length === 1 ? '' : 's'}`, {
          cardId, details: stories.map((s) => s.title),
        });
      }
      return;
    }
    case 'handoff':
      deps.writeTeam(withAssignment(deps.readTeam(), cardId, effect.to.id));
      await addNote(deps, cardId, effect.from, `Handed off to ${effect.to.name}${effect.note ? `: ${effect.note}` : '.'}`);
      return;
    case 'remember':
      rememberFor(deps, cardId, effect.entries);
      return;
    case 'results':
      await recordResults(deps, cardId, effect);
      return;
  }
}

/**
 * Questions an agent's verdict put to teammates. Each teammate answers in
 * turn; once all have, the agent gets the answers as a follow-up in the same
 * conversation. A question no teammate answered goes to the user's Inbox,
 * with the answers so far, and everything goes back with the user's answer.
 */
export async function answerConsults(deps: BoardProtocolDeps, cardId: string, effect: Extract<BoardEffect, { type: 'consults' }>): Promise<void> {
  const answered: Array<{ question: string; reply: string }> = [];
  const forUser: string[] = [];
  for (const c of effect.consults) {
    const done: ConsultDone = deps.consult
      ? await deps.consult({ cardId, ...(effect.agent ? { asker: effect.agent } : {}), askerName: effect.author, to: c.to, question: c.question, ...(c.context ? { context: c.context } : {}) })
      : { kind: 'user', reason: 'teammates cannot be asked here' };
    if (done.kind === 'answered') answered.push({ question: c.question, reply: done.reply });
    else forUser.push(`${c.question}${done.person ? ` (for ${done.person.name})` : ''}${done.reason ? ` [${done.reason}]` : ''}`);
  }
  if (forUser.length) {
    const already = deps.pendingQuestions?.(cardId) ?? [];
    const known = answered.map((a) => `(answered) ${a.question} -> ${a.reply}`);
    const details = [...already, ...forUser, ...known];
    deps.notify(cardId, 'question', `${effect.author} asks ${details.length - known.length === 1 ? 'a question' : `${details.length - known.length} questions`}`, { details });
    return;
  }
  if (answered.length) await deps.followUp?.(cardId, consultFollowUp(answered));
}

/**
 * An agent reported test results and Definition of Done items: save them the
 * same way an import or the checklist would, and note on the card what was
 * recorded and what was ignored (ids the project doesn't have).
 */
async function recordResults(deps: BoardProtocolDeps, cardId: string, effect: Extract<BoardEffect, { type: 'results' }>): Promise<void> {
  const ranAt = deps.now().toISOString();
  const recorded: string[] = [];
  const ignored: string[] = [];
  const index = buildProjectIndex(deps.store.getState());
  const own = cardTestCases(index, cardId);
  for (const r of effect.testResults) {
    const found = deps.store.findArtifactById(r.id);
    if (found?.type !== 'test-case' || !own.has(r.id)) { ignored.push(r.id); continue; }
    const hashes = passHashes(index, found.artifact as { storyId?: unknown; relatedRequirements?: unknown });
    await deps.store.updateArtifact('test-case', r.id, storeUpdate('test-case', resultChanges(found.artifact, r.status, ranAt, hashes)) as ArtifactChanges);
    recorded.push(`${r.id} ${r.status}`);
  }
  let confirmed: string[] = [];
  let personOnly: string[] = [];
  if (effect.dodConfirmed.length) {
    const card = deps.store.findArtifactById(cardId);
    if (card?.type !== 'story') ignored.push(...effect.dodConfirmed);
    else {
      const story = card.artifact as { dodConfirmed?: unknown; dodConfirmedBy?: unknown };
      const dod = confirmDod(deps.store.getState(), story.dodConfirmed, effect.dodConfirmed, `agent:${effect.author}`, story.dodConfirmedBy);
      ignored.push(...dod.unknown);
      personOnly = dod.personOnly;
      confirmed = dod.added;
      if (dod.added.length) {
        await deps.store.updateArtifact('story', cardId, { dodConfirmed: dod.next, dodConfirmedBy: dod.nextBy } as ArtifactChanges);
      }
    }
  }
  const parts = [
    recorded.length ? `test results ${recorded.join(', ')}` : '',
    confirmed.length ? `Definition of Done ${confirmed.join(', ')}` : '',
  ].filter(Boolean);
  const text = [
    parts.length ? `Recorded from ${effect.author}'s run: ${parts.join('; ')}.` : '',
    ignored.length ? `Ignored ${ignored.join(', ')}: not this card's test cases or Definition of Done items.` : '',
    personOnly.length ? `Left ${personOnly.join(', ')} for a person to confirm.` : '',
  ].filter(Boolean).join(' ');
  if (text) await addNote(deps, cardId, 'Board', text);
}

/** Test cases traced to the card (its own, its criteria's and its requirements'): the only ones its agent may report. */
function cardTestCases(index: ProjectIndex, cardId: string): Set<string> {
  const rows = traceElement(index, cardId) ?? [];
  return new Set(rows.filter(r => r.type === 'test-case').map(r => r.id));
}

/** Apply one finished run's board requests. Never throws: a failed effect is logged and noted. */
export async function applyAgentVerdict(deps: BoardProtocolDeps, evt: AgentVerdictEvent): Promise<void> {
  const fallbackAuthor = getHarnessAdapter(evt.agent?.harness ?? '')?.label ?? 'The agent';
  const effects = planBoardEffects({
    verdict: evt.verdict, agent: evt.agent, fallbackAuthor, roster: deps.readTeam().agents,
    final: evt.workflowId !== LIVE_WORKFLOW,
  });
  for (const effect of effects) {
    try {
      await applyEffect(deps, evt.artifactId, effect);
    } catch (err) {
      logger.warn(`[BoardProtocol] ${effect.type} on ${evt.artifactId} failed: ${errMsg(err)}`);
    }
  }
}

/** The user answered a card's questions: send the agent a follow-up in the same conversation. */
export async function answerQuestions(store: ArtifactStore, cardId: string, answer: string, post: (m: Record<string, unknown>) => void): Promise<boolean> {
  const item = needsYouList().find((i) => i.artifactId === cardId && i.kind === 'question');
  if (!item || !answer.trim()) return false;
  // The user's answer is a decision every later agent should know.
  const asked = (item.details ?? []).join(' / ');
  rememberFor(defaultDeps(store), cardId, [{ kind: 'decision', author: 'You', text: `${asked ? `Q: ${asked} A: ` : ''}${answer.trim()}` }]);
  recordYouSafely(cardId, answer);
  // An agent still waiting in board_ask gets the answer in its current run.
  if (liveQuestions.answer(cardId, answer.trim())) {
    await addNote(defaultDeps(store), cardId, 'You', answer.trim());
    post({ type: 'kanban:cardNotesChanged', artifactId: cardId });
  } else {
    await followUpSender(store).submit(cardId, answerFollowUp(item.details ?? [], answer), post, { note: answer.trim() });
  }
  dismissNeedsYou(cardId);
  return true;
}

function defaultDeps(store: ArtifactStore): BoardProtocolDeps {
  return {
    store,
    readTeam: () => readAgentTeam(getOutputFolder()).team,
    writeTeam: (team) => writeAgentTeam(getOutputFolder(), team),
    notify: (key, kind, reason, extra) => notifyNeedsYou(key, kind, reason, extra),
    propose: (summary, source, stories) => goalDecomposer.proposeStories(summary, source, stories),
    autoApprove: () => vscode.workspace.getConfiguration(CONFIG).get<boolean>('agents.autoApproveProposals', false) === true,
    approveAll: async (goalId) => {
      const goal = goalDecomposer.getGoal(goalId);
      if (!goal) return;
      await goalDecomposer.approveStories(goalId, goal.proposedStories.map((s) => s.id));
      await goalDecomposer.dispatch(goalId);
    },
    now: () => new Date(),
    remember: (entries) => { rememberEntries(getOutputFolder(), entries); },
    consult: (ask) => consultTeammate(store, ask),
    followUp: (cardId, text) => followUpSender(store).submit(cardId, text, () => undefined, { note: false }),
    pendingQuestions: (cardId) => needsYouList().find((i) => i.artifactId === cardId && i.kind === 'question')?.details ?? [],
  };
}

/** Why teammates may know a card: they worked on it, or their stories changed its files. */
export function hintsFor(store: Pick<ArtifactStore, 'findArtifactById' | 'getEpics'>, team: AgentTeam, cardId: string): Map<string, string[]> {
  const card = store.findArtifactById(cardId);
  const files = (s: unknown) => storyFiles(s as Story).map((f) => f.path);
  const stories = store.getEpics().flatMap((e) => (e.stories ?? []).map((s) => ({ id: String(s.id), filesModified: files(s) })));
  return teamHints({ cardId, team, notes: readAgentNotes(card?.artifact), cardFiles: card?.type === 'story' ? files(card.artifact) : [], stories });
}

/** Board messages for questions and proposals. Returns true when the message was ours. */
export async function handleBoardProtocolMessage(
  message: { type: string; [key: string]: unknown },
  store: ArtifactStore,
  webview?: vscode.Webview,
): Promise<boolean> {
  const post = (m: Record<string, unknown>) => { void webview?.postMessage(m); };
  const cardId = typeof message.artifactId === 'string' ? message.artifactId : undefined;
  try {
    switch (message.type) {
      case 'kanban:answerQuestions':
        if (cardId && typeof message.answer === 'string') await answerQuestions(store, cardId, message.answer, post);
        return true;
      case 'kanban:getEpicContext':
        if (cardId) post({ type: 'kanban:epicContext', artifactId: cardId, context: epicContextFor(store, cardId)?.context ?? null });
        return true;
      case 'kanban:saveEpicContext':
        if (cardId) await saveEpicContext(store, cardId, message.context, post);
        return true;
      case 'kanban:reviewProposals': {
        if (!cardId) return true;
        const goal = goalDecomposer.pendingReview().find((g) => g.source?.cardId === cardId);
        if (goal) post({ type: 'kanban:openProposalReview', goal });
        else dismissNeedsYou(proposalKey(cardId)); // already reviewed elsewhere
        return true;
      }
      default:
        return false;
    }
  } catch (err) {
    logger.warn(`${message.type} failed: ${errMsg(err)}`);
    void vscode.window.showErrorMessage(`Agile Agent Canvas: ${errMsg(err)}`);
    return true;
  }
}

/** Wire the applier to every finished run, and clear proposal entries once they are reviewed. */
export function registerBoardProtocol(context: vscode.ExtensionContext, store: ArtifactStore): void {
  const deps = defaultDeps(store);
  context.subscriptions.push(agentVerdicts.event((evt) => { void applyAgentVerdict(deps, evt); }));
  // Board tools during a run (Claude Code, Codex): same applier, so both channels behave the same.
  registerBoardLive(context, {
    store,
    readTeam: deps.readTeam,
    apply: (evt) => applyAgentVerdict(deps, evt),
    notifyQuestion: (cardId, reason, questions) => notifyNeedsYou(cardId, 'question', reason, { details: questions }),
    dismiss: (cardId) => dismissNeedsYou(cardId),
    takeMessages: (cardId) => followUpSender(store).takeForRun(cardId),
    consult: (ask) => consultTeammate(store, ask),
    memory: {
      recall: (query) => searchMemory(loadMemory(getOutputFolder()), query),
      remember: (cardId, author, text) => rememberFor(deps, cardId, [{ kind: 'lesson', author, text }]),
    },
  }, (cardId) => terminalExecutor.noteActivity(cardId));
  // Context the user attached to the card's epic goes into every run's brief (L9).
  setEpicContextResolver((cardId) => epicContextFor(store, cardId));
  context.subscriptions.push({ dispose: () => setEpicContextResolver(undefined) });
  // Who on the team knows this card: in the team list of every brief, to pick whom to ask.
  setTeamHintsResolver((cardId) => hintsFor(store, deps.readTeam(), cardId));
  context.subscriptions.push({ dispose: () => setTeamHintsResolver(undefined) });
  // What earlier runs learned (project-memory.md) goes into every run's brief too.
  setProjectMemoryResolver((cardId) => memoryBriefFor(store, getOutputFolder(), cardId));
  context.subscriptions.push({ dispose: () => setProjectMemoryResolver(undefined) });
  // Capacity: the orchestrator asks which agent a card runs on, and how many runs it may have.
  setAgentResolver((cardId) => {
    const agent = assignedAgent(deps.readTeam(), cardId);
    return agent ? { agentId: agent.id, name: agent.name, capacity: capacityOf(agent), ...(isPerson(agent) ? { person: true } : {}) } : undefined;
  });
  context.subscriptions.push(
    agentWaitAlert.event(({ artifactId, agent }) => notifyNeedsYou(artifactId, 'paused', `Waiting over 30 minutes for ${agent}, who is busy. Raise ${agent}'s capacity or assign the card to another agent.`)),
    { dispose: () => setAgentResolver(undefined) },
  );
  const onReviewed = (goal: { source?: { cardId: string } }) => {
    const cardId = goal.source?.cardId;
    if (cardId && !goalDecomposer.pendingReview().some((g) => g.source?.cardId === cardId)) dismissNeedsYou(proposalKey(cardId));
  };
  goalDecomposer.on('reviewed', onReviewed);
  context.subscriptions.push({ dispose: () => goalDecomposer.off('reviewed', onReviewed) });
}

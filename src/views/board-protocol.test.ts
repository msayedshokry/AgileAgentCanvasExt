import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../workflow/terminal-executor', () => ({ agentVerdicts: { event: vi.fn() } }));
vi.mock('../workflow/kanban-orchestrator', () => ({ setAgentResolver: vi.fn(), agentWaitAlert: { event: vi.fn() } }));
vi.mock('../workflow/kanban-verdict', () => ({ getOutputFolder: () => '' }));
vi.mock('./follow-up-messages', () => ({ followUpSender: vi.fn() }));
vi.mock('../workflow/goal-decomposer', () => ({ goalDecomposer: { on: vi.fn(), off: vi.fn(), pendingReview: () => [] } }));
vi.mock('./consults', () => ({ consultTeammate: vi.fn() }));

import { liveQuestions } from './board-live';
import { answerConsults, applyAgentVerdict, epicContextFor, epicOf, hintsFor, proposalKey, saveEpicContext, type BoardProtocolDeps } from './board-protocol';
import type { AgentTeam } from '../workflow/harness/agent-team';
import type { KanbanVerdict } from '../workflow/kanban-verdict';

const dev = { id: 'dev', name: 'Dev', harness: 'claude' };
const reviewer = { id: 'reviewer', name: 'Reviewer', harness: 'codex' };

function makeDeps(over: Partial<BoardProtocolDeps> = {}) {
  const cards: Record<string, { type: string; artifact: Record<string, unknown> }> = {
    'S-1': { type: 'story', artifact: { id: 'S-1', agentNotes: [] } },
    'TC-1': { type: 'test-case', artifact: { id: 'TC-1', status: 'draft' } },
    'TC-2': { type: 'test-case', artifact: { id: 'TC-2', status: 'draft' } },
  };
  const state = {
    epics: [{ id: 'E-1', title: 'E', stories: [{ id: 'S-1', title: 'S' }, { id: 'S-2', title: 'Other' }] }],
    testCases: [{ id: 'TC-1', title: 'T', storyId: 'S-1' }, { id: 'TC-2', title: 'T', storyId: 'S-2' }],
    definitionOfDone: { items: [{ id: 'DOD-1', item: 'Types check' }, { id: 'DOD-R', item: 'Reviewed', confirmBy: 'person' }] },
  };
  let team: AgentTeam = { agents: [dev, reviewer], assignments: { 'S-1': 'dev' } };
  const notified: unknown[][] = [];
  const proposed: unknown[][] = [];
  const deps: BoardProtocolDeps = {
    store: {
      findArtifactById: (id: string) => cards[id] ?? null,
      updateArtifact: vi.fn(async (_t: string, id: string, changes: { metadata?: Record<string, unknown> }) => {
        Object.assign(cards[id].artifact, changes.metadata ?? {});
      }),
      getEpics: () => [{ id: 'E-1', stories: [{ id: 'S-1' }] }] as never,
      getState: () => state as never,
    } as never,
    readTeam: () => team,
    writeTeam: (t) => { team = t; },
    notify: (...args) => { notified.push(args); },
    propose: (...args) => { proposed.push(args); return { id: 'goal-1' }; },
    autoApprove: () => false,
    approveAll: vi.fn(async () => undefined),
    now: () => new Date('2026-11-25T10:00:00Z'),
    ...over,
  };
  return { deps, cards, notified, proposed, team: () => team };
}

const verdict = (board: KanbanVerdict['board'], extra: Partial<KanbanVerdict> = {}): KanbanVerdict => ({ verdict: 'COMPLETED', board, ...extra });
const notes = (cards: ReturnType<typeof makeDeps>['cards']) => cards['S-1'].artifact.agentNotes as Array<{ author: string; text: string }>;

describe('applyAgentVerdict', () => {
  let ctx: ReturnType<typeof makeDeps>;
  beforeEach(() => { ctx = makeDeps(); });

  it('saves the agent\'s notes on the card', async () => {
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: [], proposals: [], notes: 'Used rules.ts' }) });
    expect(notes(ctx.cards)).toEqual([{ author: 'Dev', text: 'Used rules.ts', at: '2026-11-25 10:00' }]);
  });

  it('records reported test results and DoD items, and notes what it ignored', async () => {
    const board = {
      questions: [], proposals: [], dodConfirmed: ['DOD-1', 'DOD-7', 'DOD-R'],
      testResults: [{ id: 'TC-1', status: 'failed' as const }, { id: 'TC-2', status: 'passed' as const }, { id: 'TC-9', status: 'passed' as const }],
    };
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict(board) });
    expect(ctx.deps.store.updateArtifact).not.toHaveBeenCalledWith('test-case', 'TC-2', expect.anything()); // another story's test
    expect(ctx.deps.store.updateArtifact).toHaveBeenCalledWith('test-case', 'TC-1', { status: 'failed', metadata: { lastRunAt: '2026-11-25T10:00:00.000Z', runHistory: [{ status: 'failed', at: '2026-11-25T10:00:00.000Z' }] } });
    expect(ctx.deps.store.updateArtifact).toHaveBeenCalledWith('story', 'S-1', { dodConfirmed: ['DOD-1'], dodConfirmedBy: { 'DOD-1': 'agent:Dev' } });
    expect(notes(ctx.cards).at(-1)?.text).toBe("Recorded from Dev's run: test results TC-1 failed; Definition of Done DOD-1. Ignored TC-2, TC-9, DOD-7: not this card's test cases or Definition of Done items. Left DOD-R for a person to confirm.");
  });

  it('raises the agent\'s questions in the Inbox with their texts', async () => {
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: ['8 or 12?'], proposals: [] }, { verdict: 'BLOCKED' }) });
    expect(ctx.notified).toEqual([['S-1', 'question', 'Dev asks a question', { details: ['8 or 12?'] }]]);
  });

  it('does not ask again a question the user answered during the run', async () => {
    liveQuestions.noteAnswered('S-1', ['Slack or email first?']);
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: ['Slack  or EMAIL first', 'Which region?'], proposals: [] }, { verdict: 'BLOCKED' }) });
    expect(ctx.notified).toEqual([['S-1', 'question', 'Dev asks a question', { details: ['Which region?'] }]]);
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: ['Slack or email first?'], proposals: [] }, { verdict: 'BLOCKED' }) });
    expect(ctx.notified).toHaveLength(2); // a later run that asks again is asked again
  });

  it('queues proposals for review in the card\'s epic, with an Inbox entry of their own', async () => {
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: [], proposals: [{ title: 'Rate limit', why: 'Out of scope' }] }) });
    const [summary, source, stories] = ctx.proposed[0] as [string, unknown, Array<Record<string, unknown>>];
    expect(summary).toBe('Proposed by Dev while working on S-1');
    expect(source).toEqual({ cardId: 'S-1', agent: 'Dev' });
    expect(stories[0]).toMatchObject({ title: 'Rate limit', description: 'Why: Out of scope', epicId: 'E-1' });
    expect(ctx.notified).toEqual([[proposalKey('S-1'), 'proposal', 'Dev proposes 1 new card', { cardId: 'S-1', details: ['Rate limit'] }]]);
  });

  it('creates proposed cards straight away when auto-approve is on, and says so on the card', async () => {
    ctx = makeDeps({ autoApprove: () => true });
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: [], proposals: [{ title: 'Rate limit' }] }) });
    expect(ctx.deps.approveAll).toHaveBeenCalledWith('goal-1');
    expect(ctx.notified).toEqual([]);
    expect(notes(ctx.cards).at(-1)?.text).toBe('Created 1 card(s) Dev proposed (auto-approve is on).');
  });

  it('reassigns the card on a handoff and records it', async () => {
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: [], proposals: [], handoff: { to: 'reviewer', note: 'check errors' } }) });
    expect(ctx.team().assignments['S-1']).toBe('reviewer');
    expect(notes(ctx.cards).at(-1)).toMatchObject({ author: 'Dev', text: 'Handed off to Reviewer: check errors' });
  });

  it('adds a final verdict\'s lessons and notes to project memory, scoped to the card and its epic', async () => {
    const remember = vi.fn();
    ctx = makeDeps({ remember });
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: [], proposals: [], notes: 'Used rules.ts', memory: ['Use pnpm.'] }) });
    expect(remember).toHaveBeenCalledWith([
      { date: '2026-11-25', kind: 'lesson', author: 'Dev', text: 'Use pnpm.', epicId: 'E-1', cardId: 'S-1' },
      { date: '2026-11-25', kind: 'note', author: 'Dev', text: 'Used rules.ts', epicId: 'E-1', cardId: 'S-1' },
    ]);
  });

  it('keeps live progress notes out of project memory, and survives a memory write failure', async () => {
    const remember = vi.fn(() => { throw new Error('disk full'); });
    ctx = makeDeps({ remember });
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'live', agent: dev, verdict: verdict({ questions: [], proposals: [], notes: 'Half done' }) });
    expect(remember).not.toHaveBeenCalled();
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: [], proposals: [], notes: 'Done' }) });
    expect(remember).toHaveBeenCalledTimes(1);
    expect(notes(ctx.cards).map((n) => n.text)).toEqual(['Half done', 'Done']);
  });

  it('keeps going when one effect fails', async () => {
    ctx = makeDeps({ propose: () => { throw new Error('boom'); } });
    await applyAgentVerdict(ctx.deps, { artifactId: 'S-1', workflowId: 'w', agent: dev, verdict: verdict({ questions: ['q?'], proposals: [{ title: 'x' }], notes: 'n' }) });
    expect(notes(ctx.cards)).toHaveLength(1);
    expect(ctx.notified).toHaveLength(1);
  });
});

describe('epicOf', () => {
  it('finds a story\'s epic, and an epic is its own', () => {
    const store = { getEpics: () => [{ id: 'E-1', stories: [{ id: 'S-1' }] }] } as never;
    expect(epicOf(store, 'S-1')).toBe('E-1');
    expect(epicOf(store, 'E-1')).toBe('E-1');
    expect(epicOf(store, 'X')).toBeUndefined();
  });
});

describe('epic context', () => {
  const epics = [{ id: 'E-1', stories: [{ id: 'S-1' }], agentContext: { paths: ['docs/auth.md'], urls: [] } }];

  it("gives a story its epic's context", () => {
    const store = { getEpics: () => epics } as never;
    expect(epicContextFor(store, 'S-1')).toEqual({ epicId: 'E-1', context: { paths: ['docs/auth.md'], urls: [] } });
    expect(epicContextFor(store, 'X')).toBeUndefined();
  });

  it('saves checked context on the epic, and reports problems without saving', async () => {
    const updateArtifact = vi.fn(async () => undefined);
    const store = { getEpics: () => epics, updateArtifact } as never;
    const post = vi.fn();
    await saveEpicContext(store, 'E-1', { paths: 'src/auth', urls: '', note: 'v2' }, post);
    expect(updateArtifact).toHaveBeenCalledWith('epic', 'E-1', { metadata: { agentContext: { paths: ['src/auth'], urls: [], note: 'v2' } } });
    expect(post).toHaveBeenLastCalledWith({ type: 'kanban:epicContextSaved', artifactId: 'E-1', context: { paths: ['src/auth'], urls: [], note: 'v2' } });
    await saveEpicContext(store, 'E-1', { paths: '../outside' }, post);
    expect(post).toHaveBeenLastCalledWith({ type: 'kanban:epicContextError', artifactId: 'E-1', error: 'Path "../outside" must stay inside the workspace' });
    expect(updateArtifact).toHaveBeenCalledTimes(1);
  });
});

describe('questions a verdict puts to teammates', () => {
  const effect = (consults: Array<{ to: string; question: string }>) => ({ type: 'consults' as const, author: 'Dev', agent: dev, consults });

  it('sends the teammates\' answers back to the agent in one follow-up', async () => {
    const followUp = vi.fn(async () => undefined);
    const { deps, notified } = makeDeps({
      followUp,
      consult: async (ask) => ({ kind: 'answered', teammate: reviewer, reply: `Reviewer answered:\n${ask.question.toUpperCase()}` }),
    });
    await answerConsults(deps, 'S-1', effect([{ to: 'reviewer', question: 'a?' }, { to: 'reviewer', question: 'b?' }]));
    expect(followUp).toHaveBeenCalledWith('S-1', 'You asked:\n- a?\n\nReviewer answered:\nA?\n\nYou asked:\n- b?\n\nReviewer answered:\nB?');
    expect(notified).toEqual([]);
  });

  it('puts what no teammate answered in the Inbox, with the answers so far and the questions already waiting', async () => {
    const followUp = vi.fn(async () => undefined);
    const { deps, notified } = makeDeps({
      followUp,
      pendingQuestions: () => ['Ship today?'],
      consult: async (ask) => (ask.to === 'reviewer'
        ? { kind: 'answered', teammate: reviewer, reply: 'Reviewer answered:\nyes' }
        : { kind: 'user', reason: '"dba" is not on the team; asking you' }),
    });
    await answerConsults(deps, 'S-1', effect([{ to: 'reviewer', question: 'Covered?' }, { to: 'dba', question: 'Index?' }]));
    expect(followUp).not.toHaveBeenCalled();
    expect(notified).toEqual([['S-1', 'question', 'Dev asks 2 questions', {
      details: ['Ship today?', 'Index? ["dba" is not on the team; asking you]', '(answered) Covered? -> Reviewer answered:\nyes'],
    }]]);
  });
});

describe('hintsFor', () => {
  it('names teammates whose stories changed the card\'s files', () => {
    const store = {
      findArtifactById: (id: string) => (id === 'S-1' ? { type: 'story', artifact: { id: 'S-1', devAgentRecord: { filesModified: ['src/db.ts'] } } } : null),
      getEpics: () => [{ id: 'E-1', stories: [{ id: 'S-1' }, { id: 'S-0', devAgentRecord: { filesModified: [{ path: 'src/db.ts', action: 'modified' }] } }] }],
    };
    const hints = hintsFor(store as never, { agents: [dev, reviewer], assignments: { 'S-0': 'reviewer' } }, 'S-1');
    expect(hints.get('reviewer')).toEqual(['changed src/db.ts (S-0)']);
  });
});

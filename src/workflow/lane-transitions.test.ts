// ─── Unit tests: lane-transitions ──────────────────────────────────────────────
// Covers: findRule returns the correct transition rule for a known pair
// (happy path) and rejects with a "Status mismatch" blockedBy when the
// client's fromStatus doesn't match the store (most common error path).

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LaneTransitionEngine, TRANSITION_RULES } from './lane-transitions';
import { concurrencyQueue } from './concurrency-queue';
import * as vscode from 'vscode';

vi.mock('vscode', () => ({
  window: {
    showInformationMessage: vi.fn(async () => undefined),
    showWarningMessage: vi.fn(async () => undefined),
    showErrorMessage: vi.fn(async () => undefined),
  },
  workspace: {
    getConfiguration: vi.fn(() => ({ get: (_k: string, d: string) => d })),
    workspaceFolders: [{ uri: { fsPath: '/repo' } }],
  },
}));

// The project's own tests after a dragged implement run (card-isolation.verifyCard).
const verifyMock = vi.hoisted(() => ({ results: [] as Array<undefined | { passed: boolean; command: string; exitCode: number; timedOut: boolean; tail: string }>, cwds: [] as string[] }));
vi.mock('./harness/card-isolation', () => ({
  verifyCard: vi.fn(async (cwd: string) => { verifyMock.cwds.push(cwd); return verifyMock.results.shift(); }),
}));

vi.mock('./kanban-orchestrator', () => ({ kanbanOrchestrator: null }));
vi.mock('../harness/policy-engine', () => ({
  harnessEngine: { evaluate: vi.fn(async () => []) },
}));
vi.mock('../harness/harness-feedback', () => ({
  harnessFeedback: { recordEvaluation: vi.fn() },
}));
vi.mock('../acp/agent-bus/a2a-outbound-client', () => ({
  getA2AOutboundClient: vi.fn(() => ({ sendMessage: vi.fn(), getTask: vi.fn() })),
}));

// mockito-style controllable terminalExecutor — tests opt in to using it.
const mocks = vi.hoisted(() => ({
  terminal: {
    executeTerminalWorkflow: vi.fn(),
    launchHarness: vi.fn(),
    getTerminalSession: vi.fn(),
    getTerminalOutput: vi.fn(() => ''),
    jumpToTerminal: vi.fn(() => false),
    attachWebviewStream: vi.fn(() => ({ dispose: vi.fn() })),
    finishCardEdits: vi.fn(async () => undefined),
    applyBoardVerdict: vi.fn(),
  },
  verdict: {
    current: undefined as undefined | { verdict: string; summary?: string },
    calls: 0,
  },
}));
vi.mock('./terminal-executor', () => ({ terminalExecutor: mocks.terminal }));

vi.mock('./kanban-verdict', async (importOriginal) => {
  const real = await importOriginal<typeof import('./kanban-verdict')>();
  return {
    ...real,
    readVerdictFile: vi.fn(() => {
      mocks.verdict.calls++;
      return mocks.verdict.current;
    }),
    getOutputFolder: () => '.agileagentcanvas-context',
    resultFilePath: (_o: string, aid: string, wid: string) => `/result/${aid}-${wid}.json`,
  };
});

function fakeStore(artifactStatus: string) {
  let currentStatus = artifactStatus;
  return {
    findArtifactById: vi.fn((id: string) => ({ artifact: { id, type: 'story', status: currentStatus, title: id } })),
    updateArtifact: vi.fn(async (_type: string, _id: string, patch: any) => {
      if (patch && typeof patch.status === 'string') currentStatus = patch.status;
    }),
    _peekStatus: () => currentStatus,
  } as any;
}

function fakeExecutor() {
  return { executeLaneTransition: vi.fn(async () => ({ verdict: 'COMPLETED' })) } as any;
}

describe('LaneTransitionEngine', () => {
  beforeEach(() => {
    concurrencyQueue.releaseAll();
    mocks.verdict.current = undefined;
    mocks.verdict.calls = 0;
    mocks.terminal.executeTerminalWorkflow.mockReset();
    mocks.terminal.launchHarness.mockReset();
    mocks.terminal.getTerminalSession.mockReset();
  });

  it('happy: findRule picks the right rule for backlog → ready-for-dev', () => {
    // findRule is already exported as part of TRANSITION_RULES; test the
    // public surface by looking the rule up directly.
    const rule = TRANSITION_RULES.find(r =>
      r.artifactType === 'story' && r.fromStatus === 'backlog' && r.toStatus === 'ready-for-dev'
    );
    expect(rule).toBeDefined();
    expect(rule!.workflowId).toBe('story-enhancement');
  });

  it('approving into Done skips the agent review run when kanban.reviewOnApprove is off', async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (k: string, d: unknown) => (k === 'kanban.reviewOnApprove' ? false : d) } as never);
    try {
      const store = fakeStore('review');
      const result = await new LaneTransitionEngine(store, fakeExecutor()).handleTransition('S-1', 'review', 'done', 'story');
      expect(result).toMatchObject({ ok: true, workflowLaunched: false });
      expect(store._peekStatus()).toBe('done');
      expect(mocks.terminal.launchHarness).not.toHaveBeenCalled();
    } finally {
      vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_k: string, d: unknown) => d } as never);
    }
  });

  it('error: handleTransition rejects when fromStatus does not match the store', async () => {
    const engine = new LaneTransitionEngine(fakeStore('in-progress'), fakeExecutor());
    const result = await engine.handleTransition('S-1', 'backlog', 'ready-for-dev', 'story');
    expect(result.ok).toBe(false);
    expect(result.status).toBe('blocked');
    expect(result.blockedBy?.[0]).toMatch(/Status mismatch/);
  });

  // ponytail: regression for the "card wedged in in-progress after single-shot
  // terminal" bug. The watcher must revert UNKNOWN/BLOCKED/NEEDS_FIXES verdicts
  // to the pre-drag column. COMPLETED/APPROVED must NOT trigger a revert.
  it('single-shot terminal path: UNKNOWN verdict reverts card to pre-drag status', async () => {
    mocks.terminal.launchHarness.mockResolvedValue({ kind: 'cli', sessionId: 'session-1' });
    // Session is "alive" then closes without writing a verdict.
    mocks.terminal.getTerminalSession
      .mockReturnValueOnce({} as any)
      .mockReturnValueOnce(undefined);
    mocks.verdict.current = { verdict: 'UNKNOWN', summary: 'Terminal closed without a verdict file' };

    // store.updateArtifact is what the handler calls immediately when it moves
    // the card to in-progress. The watcher will call it AGAIN to revert.
    const store = fakeStore('ready-for-dev');
    const engine = new LaneTransitionEngine(store, fakeExecutor());
    const result = await engine.handleTransition('S-1', 'ready-for-dev', 'in-progress', 'story');

    // IPC handler returned terminal_launched immediately.
    expect(result.ok).toBe(true);
    expect(result.status).toBe('terminal_launched');

    // Wait for the watcher's first poll to read the verdict and the
    // microtask queue to drain.
    await new Promise((r) => setTimeout(r, 0));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // The watcher must have reverted the artifact back to ready-for-dev.
    expect(store.updateArtifact).toHaveBeenCalledWith('story', 'S-1', { status: 'ready-for-dev' });
    // And recorded the run, so a dragged run shows in run history and Usage.
    expect(mocks.terminal.applyBoardVerdict).toHaveBeenCalledWith('S-1', expect.any(String), expect.objectContaining({ verdict: 'UNKNOWN' }),
      expect.objectContaining({ runId: 'session-1', startedAtMs: expect.any(Number) }));
  });

  it('single-shot terminal path: COMPLETED verdict does NOT revert the card', async () => {
    mocks.terminal.launchHarness.mockResolvedValue({ kind: 'cli', sessionId: 'session-1' });
    mocks.terminal.getTerminalSession.mockReturnValue(undefined);
    mocks.verdict.current = { verdict: 'COMPLETED', summary: 'agent done' };

    const store = fakeStore('ready-for-dev');
    const engine = new LaneTransitionEngine(store, fakeExecutor());
    await engine.handleTransition('S-1', 'ready-for-dev', 'in-progress', 'story');

    await new Promise((r) => setTimeout(r, 0));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // updateArtifact may have been called once (for the initial move to
    // in-progress), but it must NOT be called again to revert.
    const revertCalls = (store.updateArtifact as any).mock.calls.filter(
      (c: any[]) => c[0] === 'story' && c[1] === 'S-1' && c[2]?.status === 'ready-for-dev'
    );
    expect(revertCalls.length).toBe(0);
  });

  describe('a dragged implement run is checked with the project tests', () => {
    const failing = { passed: false, command: 'npm test', exitCode: 1, timedOut: false, tail: 'AssertionError: expected [D,C,B,A] to equal [A,B,C,D]' };
    const passing = { passed: true, command: 'npm test', exitCode: 0, timedOut: false, tail: '' };
    const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0)); };
    const reverts = (store: any) => store.updateArtifact.mock.calls.filter((c: any[]) => c[2]?.status === 'ready-for-dev');
    const fixRequests = (store: any) => store.updateArtifact.mock.calls.filter((c: any[]) => c[2]?.metadata?.fixRequests);

    beforeEach(() => {
      verifyMock.results = [];
      verifyMock.cwds = [];
      mocks.terminal.launchHarness.mockResolvedValue({ kind: 'cli', sessionId: 'session-1' });
      mocks.terminal.getTerminalSession.mockReturnValue(undefined);
      mocks.verdict.current = { verdict: 'COMPLETED', summary: 'agent done' };
      vi.mocked(vscode.window.showWarningMessage).mockClear();
    });

    it('tests that fail go back to the agent with the output, and a passing retry keeps the card', async () => {
      verifyMock.results = [failing, passing];
      const store = fakeStore('ready-for-dev');
      await new LaneTransitionEngine(store, fakeExecutor()).handleTransition('S-1', 'ready-for-dev', 'in-progress', 'story');
      await flush();
      expect(verifyMock.cwds).toEqual(['/repo', '/repo']);
      expect(mocks.terminal.launchHarness).toHaveBeenCalledTimes(2);
      expect(fixRequests(store)[0][2].metadata.fixRequests[0]).toMatchObject({
        failing_criterion: 'Verification failed (exit 1): `npm test`',
        reproduction: failing.tail,
      });
      expect(reverts(store)).toHaveLength(0);
      expect(store._peekStatus()).toBe('in-progress');
    });

    it('tests still failing after the last attempt stop the card with the command, not COMPLETED', async () => {
      verifyMock.results = [failing, failing, failing];
      const store = fakeStore('ready-for-dev');
      await new LaneTransitionEngine(store, fakeExecutor()).handleTransition('S-1', 'ready-for-dev', 'in-progress', 'story');
      await flush();
      expect(mocks.terminal.launchHarness).toHaveBeenCalledTimes(3); // kanban.maxIterations default
      expect(reverts(store)).toHaveLength(1);
      const warning = String(vi.mocked(vscode.window.showWarningMessage).mock.calls.at(-1)?.[0]);
      expect(warning).toContain('Tests still failing after 3 attempt(s): npm test');
    });

    it("a retry never takes the previous attempt's verdict file as its own", async () => {
      // Found on a real run: attempts 2 and 3 "finished" in 0 s with attempt 1's summary.
      mocks.terminal.launchHarness
        .mockResolvedValueOnce({ kind: 'cli', sessionId: 'session-1' })
        .mockResolvedValueOnce({ kind: 'cli', sessionId: 'session-2' });
      mocks.verdict.current = { verdict: 'COMPLETED', summary: 'attempt 1', runId: 'session-1' } as typeof mocks.verdict.current;
      verifyMock.results = [failing, failing];
      const store = fakeStore('ready-for-dev');
      await new LaneTransitionEngine(store, fakeExecutor()).handleTransition('S-1', 'ready-for-dev', 'in-progress', 'story');
      await flush();
      expect(mocks.terminal.launchHarness).toHaveBeenCalledTimes(2);
      // Attempt 2 wrote nothing: it ends UNKNOWN, and its tests are never run on attempt 1's word.
      expect(verifyMock.cwds).toHaveLength(1);
      expect(mocks.terminal.applyBoardVerdict).toHaveBeenLastCalledWith('S-1', expect.any(String),
        expect.objectContaining({ verdict: 'UNKNOWN' }), expect.objectContaining({ runId: 'session-2' }));
    });

    it('no known test command: the verdict stands as before', async () => {
      verifyMock.results = [undefined];
      const store = fakeStore('ready-for-dev');
      await new LaneTransitionEngine(store, fakeExecutor()).handleTransition('S-1', 'ready-for-dev', 'in-progress', 'story');
      await flush();
      expect(mocks.terminal.launchHarness).toHaveBeenCalledTimes(1);
      expect(reverts(store)).toHaveLength(0);
    });
  });

  it('single-shot terminal path: a BLOCKED verdict that asks a teammate or the user keeps the card where it is', async () => {
    for (const board of [
      { questions: [], consults: [{ to: 'architect', question: 'Which table?' }], proposals: [] },
      { questions: ['8 or 12?'], proposals: [] },
    ]) {
      mocks.terminal.launchHarness.mockResolvedValue({ kind: 'cli', sessionId: 'session-1' });
      mocks.terminal.getTerminalSession.mockReturnValue({} as any); // the terminal stays open after the agent stops
      mocks.verdict.current = { verdict: 'BLOCKED', summary: 'Asking', board } as unknown as typeof mocks.verdict.current;
      const store = fakeStore('ready-for-dev');
      await new LaneTransitionEngine(store, fakeExecutor()).handleTransition('S-1', 'ready-for-dev', 'in-progress', 'story');
      await new Promise((r) => setTimeout(r, 0));
      await Promise.resolve();
      await Promise.resolve();
      const revertCalls = (store.updateArtifact as any).mock.calls.filter(
        (c: any[]) => c[0] === 'story' && c[1] === 'S-1' && c[2]?.status === 'ready-for-dev'
      );
      expect(revertCalls.length).toBe(0);
      // The board gets the verdict, so the questions reach a teammate or the Inbox.
      expect(mocks.terminal.applyBoardVerdict).toHaveBeenLastCalledWith('S-1', expect.any(String), expect.objectContaining({ verdict: 'BLOCKED', board }), expect.anything());
      // The card's lock is freed, so the answer's follow-up run can start while the terminal stays open.
      expect(concurrencyQueue.isLocked('S-1')).toBe(false);
    }
  });
});

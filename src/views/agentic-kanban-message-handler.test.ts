import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { TraceEntry } from '../trace/trace-recorder';

// Mock the trace recorder module so each test can drive `searchTraces()` from
// a fixture without touching disk. Hoisted above the import below so the
// handler module sees the mock during evaluation.
vi.mock('../trace/trace-recorder', async (importOriginal) => ({
  workflowOfSession: (await importOriginal<typeof import('../trace/trace-recorder')>()).workflowOfSession,
  getTraceRecorder: vi.fn(),
}));

// Mock visualPlanService — the IPC handler imports it at module level.
vi.mock('../workflow/visual-plan-service', () => ({
  visualPlanService: {
    generate: vi.fn(),
    createPendingPlan: vi.fn(),
    list: vi.fn(() => []),
    get: vi.fn(),
    addComment: vi.fn(),
    approve: vi.fn(),
    requestChanges: vi.fn(),
    fillPendingPlan: vi.fn(),
  },
}));

// The terminal-agent generate path uses the plan store (for the target file
// path) and the chat-bridge (to route the prompt to the selected provider).
vi.mock('../state/visual-plan-store', () => ({
  visualPlanStore: {
    planFilePath: vi.fn((id: string) => `/ws/.agileagentcanvas-context/plans/${id}.plan.json`),
    list: vi.fn(() => []),
    get: vi.fn(),
    save: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    onDidChange: vi.fn(() => ({ dispose: vi.fn() })),
  },
}));
// Plans go to the board's agent: a CLI runs in the background, VS Code's model
// gets the prompt in Copilot Chat.
vi.mock('../workflow/harness/board-harness', () => ({
  resolveBoardHarness: vi.fn(async () => ({ kind: 'lm', reason: '' })),
  agentRunBlockReason: vi.fn(() => undefined),
}));
vi.mock('../workflow/kanban-verdict', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workflow/kanban-verdict')>()),
  getOutputFolder: () => '/ws/.agileagentcanvas-context',
}));
vi.mock('../workflow/visual-plan-runner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workflow/visual-plan-runner')>()),
  runPlanAgent: vi.fn(async () => ({ kind: 'written' })),
  stopPlanAgent: vi.fn(() => true),
}));
vi.mock('../workflow/harness/one-off-runs', () => ({
  PLAN_WORKFLOW: 'visual-plan',
  budgetBlockReason: vi.fn(() => undefined),
  recordOneOffRun: vi.fn(),
}));
// The selected model: none by default (Copilot Chat path); an API provider in one test.
vi.mock('../chat/ai-provider', () => ({ selectModel: vi.fn(async () => null) }));
vi.mock('../commands/chat-bridge', () => ({
  getSelectedProvider: vi.fn(() => 'claude'),
  openChatWithResult: vi.fn(async () => ({ ok: true, provider: 'claude', usedTerminal: true, fallback: 'none' })),
}));

import { computeTraceBreakdownForMostRecentRun, handleAgenticKanbanMessage } from './agentic-kanban-message-handler';
import { VISUAL_PLAN_DISABLED_MESSAGE } from '../utils/visual-plan-config';
import { getTraceRecorder } from '../trace/trace-recorder';
import { visualPlanService } from '../workflow/visual-plan-service';
import { openChatWithResult } from '../commands/chat-bridge';
import { selectModel } from '../chat/ai-provider';
import { visualPlanStore } from '../state/visual-plan-store';
import { resolveBoardHarness } from '../workflow/harness/board-harness';
import { runPlanAgent, stopPlanAgent, getPlanProgress, setPlanProgress, clearPlanProgress } from '../workflow/visual-plan-runner';
import { budgetBlockReason, recordOneOffRun } from '../workflow/harness/one-off-runs';
import { getHarnessAdapter } from '../workflow/harness/harness-adapters';
import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';

// Shared wire-format shape contract (audit gap #20/#42) — same types as the
// `TracePanel` consumer test in the webview, so producer/consumer stay in
// sync end-to-end. See the helper's doc-comment for the architectural rationale.
import {
  TraceBreakdownMessage,
  UNTAGGED_BUCKET,
  isBreakdownMessage,
} from '../types/trace-breakdown';

// ── Helpers ──────────────────────────────────────────────────────────────────

// Fixed-time scaffolding so total-entries counts are deterministic without
// having to mock `Date.now()`. 500ms gaps keep timestamps lexically distinct.
const BASE_T = Date.parse('2024-06-15T12:00:00.000Z');
const t = (offsetMs: number): string => new Date(BASE_T + offsetMs).toISOString();

// TraceEntry fixture builder — make every required field explicit so a typo
// fails the test loud-and-clear instead of slipping past via TS partial
// structural compatibility.
function entry(fields: {
  sessionId: string;
  type: TraceEntry['type'];
  agent: string;
  timestamp: string;
  workflowName?: string;
  data?: TraceEntry['data'];
}): TraceEntry {
  const out: TraceEntry = {
    sessionId: fields.sessionId,
    type: fields.type,
    agent: fields.agent,
    timestamp: fields.timestamp,
    data: fields.data ?? {},
  };
  if (fields.workflowName !== undefined) {
    out.workflowName = fields.workflowName;
  }
  return out;
}

/**
 * Wire a mock TraceRecorder that filters `entries` based on the search query
 * exactly like the production search does — first call (decisions query)
 * returns `lane-transition` decisions only; second call (window query with
 * `since`) returns every entry timestamped ≥ the window start.
 */
function setupRecorder(entries: TraceEntry[]): void {
  vi.mocked(getTraceRecorder).mockReturnValue({
    flushAll: vi.fn(async () => undefined),
    searchTraces: vi.fn(async (query: {
      agent?: string;
      type?: string;
      since?: Date;
    }) => {
      if (query.agent === 'lane-transition' && query.type === 'decision') {
        return entries.filter(
          e => e.agent === 'lane-transition' && e.type === 'decision',
        );
      }
      if (query.since) {
        const sinceMs = query.since.getTime();
        return entries.filter(e => Date.parse(e.timestamp) >= sinceMs);
      }
      return [];
    }),
  } as never);
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('computeTraceBreakdownForMostRecentRun (audit gap #20/#42)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // (a) ── Empty trace ──────────────────────────────────────────────────────
  it('a) returns an empty breakdown when the trace is empty', async () => {
    setupRecorder([]);

    const result = await computeTraceBreakdownForMostRecentRun();

    // Compile-time anchor: the assertion type is the helper's shared
    // shape, so producer/consumer tests verify the same contract. Runtime
    // anchor: the type-guard forces a structural check up-front so a
    // structural drift surfaces here, before deep-equality fails for the
    // wrong reason (missing-field/extra-field confusion).
    expect(isBreakdownMessage(result)).toBe(true);
    expect(result).toEqual<TraceBreakdownMessage>({
      type: 'traceBreakdownResponse',
      workflowName: '',
      startedAt: '',
      endedAt: null,
      isRunning: false,
      totalEntries: 0,
      totalToolCalls: 0,
      totalErrors: 0,
      perWorkflow: [],
    });
  });

  // (b) ── Single completed run ────────────────────────────────────────────
  it('b) groups tool_calls within a single completed run', async () => {
    setupRecorder([
      entry({
        sessionId: 's1', agent: 'lane-transition', type: 'decision',
        timestamp: t(0),
        data: { decision: 'started dev-story' },
      }),
      entry({
        sessionId: 's1', agent: 'chat', type: 'tool_call',
        timestamp: t(500), workflowName: 'mock-workflow-fixture',
        data: { toolName: 'foo' },
      }),
      entry({
        sessionId: 's1', agent: 'chat', type: 'tool_call',
        timestamp: t(1000), workflowName: 'mock-workflow-fixture',
        data: { toolName: 'bar' },
      }),
      entry({
        sessionId: 's1', agent: 'lane-transition', type: 'decision',
        timestamp: t(1500),
        data: { decision: 'completed dev-story' },
      }),
    ]);

    const result = await computeTraceBreakdownForMostRecentRun();

    expect(result.workflowName).toBe('dev-story');
    expect(result.startedAt).toBe(t(0));
    expect(result.endedAt).toBe(t(1500));
    expect(result.isRunning).toBe(false);
    expect(result.totalEntries).toBe(4);
    expect(result.totalToolCalls).toBe(2);
    expect(result.totalErrors).toBe(0);
    // Two buckets: named workflow + (untagged) for the two decision entries
    // that don't currently carry a workflowName tag.
    expect(result.perWorkflow).toEqual<TraceBreakdownMessage['perWorkflow']>([
      {
        workflow: 'mock-workflow-fixture',
        toolCallCount: 2,
        errorCount: 0,
        distinctTools: ['bar', 'foo'],   // alphabetical for determinism
        totalEntries: 2,
      },
      {
        workflow: UNTAGGED_BUCKET,
        toolCallCount: 0,
        errorCount: 0,
        distinctTools: [],
        totalEntries: 2,
      },
    ]);
  });

  // (c) ── In-progress run ─────────────────────────────────────────────────
  it('c) marks the run as in-progress when started-but-not-terminal', async () => {
    setupRecorder([
      entry({
        sessionId: 's1', agent: 'lane-transition', type: 'decision',
        timestamp: t(0),
        data: { decision: 'started dev-story' },
      }),
      entry({
        sessionId: 's1', agent: 'chat', type: 'tool_call',
        timestamp: t(500), workflowName: 'mock-workflow-fixture',
        data: { toolName: 'foo' },
      }),
    ]);

    const result = await computeTraceBreakdownForMostRecentRun();

    expect(result.workflowName).toBe('dev-story');
    expect(result.startedAt).toBe(t(0));
    expect(result.endedAt).toBeNull();
    expect(result.isRunning).toBe(true);
    expect(result.totalEntries).toBe(2);
    expect(result.totalToolCalls).toBe(1);
    // (untagged) appears because the un-marked decision lands there.
    expect(result.perWorkflow).toEqual<TraceBreakdownMessage['perWorkflow']>([
      {
        workflow: 'mock-workflow-fixture',
        toolCallCount: 1,
        errorCount: 0,
        distinctTools: ['foo'],
        totalEntries: 1,
      },
      {
        workflow: UNTAGGED_BUCKET,
        toolCallCount: 0,
        errorCount: 0,
        distinctTools: [],
        totalEntries: 1,
      },
    ]);
  });

  // (d) ── Multiple sequential runs ───────────────────────────────────────
  it('d) only counts the most recent run when multiple runs exist', async () => {
    setupRecorder([
      // Run 1 (older): dev-story, ended cleanly at T+1000
      entry({
        sessionId: 'r1', agent: 'lane-transition', type: 'decision',
        timestamp: t(0),
        data: { decision: 'started dev-story' },
      }),
      entry({
        sessionId: 'r1', agent: 'chat', type: 'tool_call',
        timestamp: t(500), workflowName: 'dev-story',
        data: { toolName: 'r1-tool' },
      }),
      entry({
        sessionId: 'r1', agent: 'lane-transition', type: 'decision',
        timestamp: t(1000),
        data: { decision: 'completed dev-story' },
      }),
      // Run 2 (newer): code-review, abandoned mid-flight at T+3500
      entry({
        sessionId: 'r2', agent: 'lane-transition', type: 'decision',
        timestamp: t(2000),
        data: { decision: 'started code-review' },
      }),
      entry({
        sessionId: 'r2', agent: 'chat', type: 'tool_call',
        timestamp: t(2500), workflowName: 'code-review',
        data: { toolName: 'r2-review-1' },
      }),
      entry({
        sessionId: 'r2', agent: 'chat', type: 'tool_call',
        timestamp: t(3000), workflowName: 'code-review',
        data: { toolName: 'r2-review-2' },
      }),
      entry({
        sessionId: 'r2', agent: 'lane-transition', type: 'decision',
        timestamp: t(3500),
        data: { decision: 'abandoned', artifactId: 'a1', rationale: 'user stop' },
      }),
    ]);

    const result = await computeTraceBreakdownForMostRecentRun();

    // Most-recent run wins: code-review, abandoning at T+3500.
    expect(result.workflowName).toBe('code-review');
    expect(result.startedAt).toBe(t(2000));
    expect(result.endedAt).toBe(t(3500));
    expect(result.isRunning).toBe(false);
    // Only the second run's window — 4 entries (started-decision + 2 tools +
    // abandoned-decision). The run-1 entries are filtered out by `since`.
    expect(result.totalEntries).toBe(4);
    expect(result.totalToolCalls).toBe(2);
    expect(result.perWorkflow).toEqual<TraceBreakdownMessage['perWorkflow']>([
      {
        workflow: 'code-review',
        toolCallCount: 2,
        errorCount: 0,
        distinctTools: ['r2-review-1', 'r2-review-2'],
        totalEntries: 2,
      },
      {
        workflow: UNTAGGED_BUCKET,
        toolCallCount: 0,
        errorCount: 0,
        distinctTools: [],
        totalEntries: 2,
      },
    ]);
  });

  // (e) ── Untagged-bucket ─────────────────────────────────────────────────
  it('e) buckets entries lacking a workflowName under (untagged)', async () => {
    setupRecorder([
      entry({
        sessionId: 's1', agent: 'lane-transition', type: 'decision',
        timestamp: t(0),
        data: { decision: 'started dev-story' },
      }),
      entry({
        sessionId: 's1', agent: 'chat', type: 'tool_call',
        timestamp: t(500), workflowName: 'mock-workflow-fixture',
        data: { toolName: 'tagged-tool' },
      }),
      entry({
        sessionId: 's1', agent: 'chat', type: 'tool_call',
        timestamp: t(1000), workflowName: 'mock-workflow-fixture',
        data: { toolName: 'tagged-tool' },
      }),
      // The orphan entry — no workflowName tag.
      entry({
        sessionId: 's1', agent: 'legacy-trace', type: 'tool_call',
        timestamp: t(1500),
        data: { toolName: 'orphan-tool' },
      }),
      entry({
        sessionId: 's1', agent: 'lane-transition', type: 'decision',
        timestamp: t(2000),
        data: { decision: 'completed dev-story' },
      }),
    ]);

    const result = await computeTraceBreakdownForMostRecentRun();

    expect(result.totalEntries).toBe(5);
    expect(result.totalToolCalls).toBe(3);
    // The untagged bucket now has both the orphan tool_call AND the unmarked
    // decisions: 1 tool_call, 0 errors, 3 total entries — proves the
    // (untagged) group-style aggregation works without exception.
    expect(result.perWorkflow).toEqual<TraceBreakdownMessage['perWorkflow']>([
      {
        workflow: 'mock-workflow-fixture',
        toolCallCount: 2,
        errorCount: 0,
        distinctTools: ['tagged-tool'],
        totalEntries: 2,
      },
      {
        workflow: UNTAGGED_BUCKET,
        toolCallCount: 1,
        errorCount: 0,
        distinctTools: ['orphan-tool'],
        totalEntries: 3,
      },
    ]);
  });
});


// ── Visual Plan config gate tests ───────────────────────────────────────────

describe('handleAgenticKanbanMessage — visualPlan:generate config gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** Override the vscode config mock so .get('visualPlan.enabled') returns the given value. */
  function setVisualPlanEnabled(enabled: boolean): void {
    const config = vscode.workspace.getConfiguration();
    vi.mocked(config.get).mockImplementation(
      (key: string, defaultValue?: unknown) => {
        if (key === 'visualPlan.enabled') return enabled;
        return defaultValue;
      },
    );
  }

  const mockWebview = { postMessage: vi.fn() } as unknown as vscode.Webview;
  const mockStore = { findArtifactById: vi.fn(() => undefined) } as unknown as ArtifactStore;
  const mockUri = {} as vscode.Uri;

  it('returns visualPlan:error and does NOT call generate when visualPlan.enabled is false', async () => {
    setVisualPlanEnabled(false);

    const result = await handleAgenticKanbanMessage(
      { type: 'visualPlan:generate', goal: 'test goal', sourceArtifactId: 'S-1' },
      mockStore,
      mockUri,
      mockWebview,
    );

    expect(result).toBe(true);
    expect(mockWebview.postMessage).toHaveBeenCalledTimes(1);
    expect(mockWebview.postMessage).toHaveBeenCalledWith({
      type: 'visualPlan:error',
      error: VISUAL_PLAN_DISABLED_MESSAGE,
    });
    // The service must NOT be invoked
    expect(visualPlanService.generate).not.toHaveBeenCalled();
  });

  it("sends the plan to Copilot Chat when the board runs on VS Code's model", async () => {
    setVisualPlanEnabled(true);
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue({
      id: 'plan-abc-123', title: 'ship it', goal: 'ship it', status: 'generating',
      createdAt: 1, updatedAt: 1, sections: [], comments: [],
    });

    const result = await handleAgenticKanbanMessage(
      { type: 'visualPlan:generate', goal: 'ship it', sourceArtifactId: 'S-2' },
      mockStore,
      mockUri,
      mockWebview,
    );

    // Handler acknowledged the message
    expect(result).toBe(true);
    // A 'generating' stub was created with the right params
    expect(visualPlanService.createPendingPlan).toHaveBeenCalledWith({
      goal: 'ship it',
      sourceArtifactId: 'S-2',
      context: undefined,
    });
    // The prompt tells the agent to write the plan to the known file path.
    expect(openChatWithResult).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(openChatWithResult).mock.calls[0][0]!;
    expect(arg.provider).toBe('copilot');
    expect(runPlanAgent).not.toHaveBeenCalled();
    expect(arg.query).toContain('plan-abc-123.plan.json');
    // 'generating' status pushed to the webview
    expect(mockWebview.postMessage).toHaveBeenCalledWith({
      type: 'visualPlan:generating',
      planId: 'plan-abc-123',
      goal: 'ship it',
    });
  });

  it('posts visualPlan:error when generation setup throws, and still returns true', async () => {
    setVisualPlanEnabled(true);
    vi.mocked(visualPlanService.createPendingPlan).mockRejectedValue(new Error('disk full'));

    const result = await handleAgenticKanbanMessage(
      { type: 'visualPlan:generate', goal: 'risky plan', sourceArtifactId: 'S-3' },
      mockStore,
      mockUri,
      mockWebview,
    );

    // Handler still acknowledges the message (does not propagate the error)
    expect(result).toBe(true);
    expect(visualPlanService.createPendingPlan).toHaveBeenCalled();
    // No prompt routed when setup failed
    expect(openChatWithResult).not.toHaveBeenCalled();
    // Error surfaced to the webview
    expect(mockWebview.postMessage).toHaveBeenCalledWith({
      type: 'visualPlan:error',
      error: 'disk full',
    });
  });

  it('posts visualPlan:error when openChatWithResult returns ok:false with a fallback message', async () => {
    setVisualPlanEnabled(true);
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue({
      id: 'plan-fallback-1', title: 'fallback test', goal: 'fallback test', status: 'generating',
      createdAt: 1, updatedAt: 1, sections: [], comments: [],
    });
    // Simulate clipboard-fallback from openChatWithResult — happens when the
    // resolved providerId (still 'auto' in the bridge even after our ??-chain
    // fix because the host has no chat-capable CHAT_COMMANDS entry) has no
    // panel/terminal/withQuery/openOnly handler, so the bridge silently drops
    // the prompt on the clipboard and returns { ok: false, message, ... }.
    vi.mocked(visualPlanStore.get).mockReturnValue({
      id: 'plan-fallback-1', title: 'fallback test', goal: 'fallback test', status: 'generating',
      createdAt: 1, updatedAt: 1, sections: [], comments: [],
    });
    vi.mocked(openChatWithResult).mockResolvedValueOnce({
      ok: false,
      provider: 'auto',
      usedTerminal: false,
      fallback: 'clipboard',
      message: 'Could not open Auto chat automatically — command copied to clipboard.',
    });

    const result = await handleAgenticKanbanMessage(
      { type: 'visualPlan:generate', goal: 'fallback test', sourceArtifactId: 'S-4' },
      mockStore,
      mockUri,
      mockWebview,
    );

    // Handler still ack's the IPC so the webview drops the queue/loading bar.
    expect(result).toBe(true);
    // The plan stub was still created (so the card appears immediately) and
    // the 'generating' state was still posted — these are pre-failure steps.
    expect(visualPlanService.createPendingPlan).toHaveBeenCalledWith({
      goal: 'fallback test',
      sourceArtifactId: 'S-4',
      context: undefined,
    });
    expect(mockWebview.postMessage).toHaveBeenCalledWith({
      type: 'visualPlan:generating',
      planId: 'plan-fallback-1',
      goal: 'fallback test',
    });
    // The fix under test: when openChatWithResult fails AND carries a message,
    // the handler must post visualPlan:error with that message so the user
    // sees "command copied to clipboard" rather than a silent no-op.
    expect(mockWebview.postMessage).toHaveBeenCalledWith({
      type: 'visualPlan:error',
      error: 'Could not open Auto chat automatically — command copied to clipboard.',
    });
    // ...and the card says it failed, with the reason, instead of spinning.
    expect(visualPlanStore.save).toHaveBeenCalledWith(expect.objectContaining({
      id: 'plan-fallback-1', status: 'failed', error: expect.stringContaining('copied to clipboard'),
    }));
  });

  it("runs the board's agent CLI in the workspace, and marks the plan failed with what it said", async () => {
    setVisualPlanEnabled(true);
    const stub = { id: 'plan-cli-1', title: 'cli', goal: 'cli', status: 'generating' as const, createdAt: 1, updatedAt: 1, sections: [], comments: [] };
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue(stub);
    vi.mocked(visualPlanStore.get).mockReturnValue(stub);
    const adapter = getHarnessAdapter('codex')!;
    vi.mocked(resolveBoardHarness).mockResolvedValueOnce({ kind: 'cli', adapter, binary: 'codex', reason: '' });
    let finish!: (o: { kind: 'failed'; error: string }) => void;
    vi.mocked(runPlanAgent).mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const ws = vscode.workspace as { workspaceFolders?: unknown };
    ws.workspaceFolders = [{ uri: { fsPath: '/ws' } }];
    try {
      await handleAgenticKanbanMessage({ type: 'visualPlan:generate', goal: 'cli' }, mockStore, mockUri, mockWebview);
      expect(openChatWithResult).not.toHaveBeenCalled();
      expect(runPlanAgent).toHaveBeenCalledWith(expect.objectContaining({
        planId: 'plan-cli-1', adapter, binary: 'codex', workspaceDir: '/ws',
        planFile: '/ws/.agileagentcanvas-context/plans/plan-cli-1.plan.json',
        prompt: expect.stringContaining('plan-cli-1.plan.json'),
      }));
      // The handler does not wait for the agent; the card fails when it does.
      expect(visualPlanStore.save).not.toHaveBeenCalled();
      finish({ kind: 'failed', error: 'OpenAI Codex CLI stopped without writing the plan: not signed in' });
      await vi.waitFor(() => expect(visualPlanStore.save).toHaveBeenCalledWith(expect.objectContaining({
        id: 'plan-cli-1', status: 'failed', error: 'OpenAI Codex CLI stopped without writing the plan: not signed in',
      })));
    } finally {
      ws.workspaceFolders = undefined;
    }
  });

  it('records the run in history and the budget once the agent ends', async () => {
    setVisualPlanEnabled(true);
    const stub = { id: 'plan-rec', title: 'r', goal: 'r', status: 'generating' as const, createdAt: 1, updatedAt: 1, sections: [], comments: [] };
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue(stub);
    vi.mocked(resolveBoardHarness).mockResolvedValueOnce({ kind: 'cli', adapter: getHarnessAdapter('claude')!, binary: 'claude', reason: '' });
    const ws = vscode.workspace as { workspaceFolders?: unknown };
    ws.workspaceFolders = [{ uri: { fsPath: '/ws' } }];
    try {
      await handleAgenticKanbanMessage({ type: 'visualPlan:generate', goal: 'r' }, mockStore, mockUri, mockWebview);
      const opts = vi.mocked(runPlanAgent).mock.calls[0][0];
      opts.onFinished?.({ run: { code: 0, stdout: 'abcd', stderr: '', timedOut: false, aborted: false }, outcome: { kind: 'written' }, startedAt: 5, promptChars: 40 });
      expect(recordOneOffRun).toHaveBeenCalledWith('/ws/.agileagentcanvas-context', expect.objectContaining({
        workflowId: 'visual-plan', artifactId: 'plan-rec', harness: 'claude', cwd: '/ws', verdict: 'COMPLETED', startedAt: 5, promptChars: 40, outputChars: 4,
      }));
    } finally {
      ws.workspaceFolders = undefined;
    }
  });

  it('does not start a plan once the budget is spent, and says so on the card', async () => {
    setVisualPlanEnabled(true);
    const stub = { id: 'plan-budget', title: 'b', goal: 'b', status: 'generating' as const, createdAt: 1, updatedAt: 1, sections: [], comments: [] };
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue(stub);
    vi.mocked(visualPlanStore.get).mockReturnValue(stub);
    vi.mocked(budgetBlockReason).mockReturnValueOnce('Budget exhausted: $25.0000 / $25 daily cap');
    await handleAgenticKanbanMessage({ type: 'visualPlan:generate', goal: 'b' }, mockStore, mockUri, mockWebview);
    expect(openChatWithResult).not.toHaveBeenCalled();
    expect(runPlanAgent).not.toHaveBeenCalled();
    expect(visualPlanStore.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error: 'Budget exhausted: $25.0000 / $25 daily cap' }));
  });

  it('marks a plan sent to Copilot Chat as one nothing here can stop', async () => {
    setVisualPlanEnabled(true);
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue({ id: 'plan-chat', title: 'c', goal: 'c', status: 'generating', createdAt: 1, updatedAt: 1, sections: [], comments: [] });
    vi.mocked(openChatWithResult).mockResolvedValueOnce({ ok: true, provider: 'copilot', usedTerminal: false, fallback: 'none' } as never);
    await handleAgenticKanbanMessage({ type: 'visualPlan:generate', goal: 'c' }, mockStore, mockUri, mockWebview);
    expect(getPlanProgress('plan-chat')).toMatchObject({ agent: 'Copilot Chat', stoppable: false });
    clearPlanProgress('plan-chat');
  });

  it('has an API provider write the plan here, stoppable, and records the run', async () => {
    setVisualPlanEnabled(true);
    vi.mocked(selectModel).mockResolvedValueOnce({ provider: 'anthropic', label: 'Claude (API)' } as never);
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue({ id: 'plan-api', title: 'a', goal: 'a', status: 'generating', createdAt: 1, updatedAt: 1, sections: [], comments: [] });
    let seenProgress: unknown;
    vi.mocked(visualPlanService.fillPendingPlan).mockImplementation(async () => {
      seenProgress = getPlanProgress('plan-api');
      return { kind: 'written' };
    });
    await handleAgenticKanbanMessage({ type: 'visualPlan:generate', goal: 'a' }, mockStore, mockUri, mockWebview);
    await vi.waitFor(() => expect(recordOneOffRun).toHaveBeenCalledWith('/ws/.agileagentcanvas-context', expect.objectContaining({
      workflowId: 'visual-plan', artifactId: 'plan-api', harness: 'vscode-lm', verdict: 'COMPLETED', costRecorded: true,
    })));
    expect(openChatWithResult).not.toHaveBeenCalled();
    expect(vi.mocked(visualPlanService.fillPendingPlan).mock.calls[0][1]).toMatchObject({ goal: 'a' });
    expect(seenProgress).toMatchObject({ agent: 'Claude (API)', stoppable: true });
    expect(getPlanProgress('plan-api')).toBeUndefined();
  });

  it("fails the plan with the model's error", async () => {
    setVisualPlanEnabled(true);
    vi.mocked(selectModel).mockResolvedValueOnce({ provider: 'openai', label: 'GPT (API)' } as never);
    const stub = { id: 'plan-api2', title: 'a', goal: 'a', status: 'generating' as const, createdAt: 1, updatedAt: 1, sections: [], comments: [] };
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue(stub);
    vi.mocked(visualPlanStore.get).mockReturnValue(stub);
    vi.mocked(visualPlanService.fillPendingPlan).mockResolvedValue({ kind: 'failed', error: '401 invalid key' });
    await handleAgenticKanbanMessage({ type: 'visualPlan:generate', goal: 'a' }, mockStore, mockUri, mockWebview);
    await vi.waitFor(() => expect(visualPlanStore.save).toHaveBeenCalledWith(expect.objectContaining({
      id: 'plan-api2', status: 'failed', error: 'GPT (API) could not write the plan: 401 invalid key',
    })));
  });

  it('records a Copilot Chat plan in run history once its file arrives', async () => {
    setVisualPlanEnabled(true);
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue({ id: 'plan-chat', title: 'c', goal: 'c', status: 'generating', createdAt: 1, updatedAt: 1, sections: [], comments: [] });
    vi.mocked(openChatWithResult).mockResolvedValueOnce({ ok: true, provider: 'copilot', usedTerminal: false, fallback: 'none' } as never);
    await handleAgenticKanbanMessage({ type: 'visualPlan:generate', goal: 'c' }, mockStore, mockUri, mockWebview);
    const listener = vi.mocked(visualPlanStore.onDidChange).mock.calls.at(-1)![0] as () => void;
    vi.mocked(visualPlanStore.get).mockReturnValue({ id: 'plan-chat', title: 'c', goal: 'c', status: 'pending', createdAt: 1, updatedAt: 2, sections: [{ id: 's' } as never], comments: [] });
    listener();
    expect(recordOneOffRun).toHaveBeenCalledWith('/ws/.agileagentcanvas-context', expect.objectContaining({
      workflowId: 'visual-plan', artifactId: 'plan-chat', harness: 'copilot-chat', verdict: 'COMPLETED',
    }));
    expect(getPlanProgress('plan-chat')).toBeUndefined();
  });

  it('fails the plan at once when no agent is available', async () => {
    setVisualPlanEnabled(true);
    const stub = { id: 'plan-none', title: 'x', goal: 'x', status: 'generating' as const, createdAt: 1, updatedAt: 1, sections: [], comments: [] };
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue(stub);
    vi.mocked(visualPlanStore.get).mockReturnValue(stub);
    vi.mocked(resolveBoardHarness).mockResolvedValueOnce({ kind: 'none', message: 'Install Claude Code or Codex' });
    await handleAgenticKanbanMessage({ type: 'visualPlan:generate', goal: 'x' }, mockStore, mockUri, mockWebview);
    expect(runPlanAgent).not.toHaveBeenCalled();
    expect(visualPlanStore.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error: 'Install Claude Code or Codex' }));
  });

  it('returns true even when webview is missing (no-op, no crash)', async () => {
    setVisualPlanEnabled(false);

    // No webview — the gate should still work without crashing
    const result = await handleAgenticKanbanMessage(
      { type: 'visualPlan:generate', goal: 'no ui' },
      mockStore,
      mockUri,
      undefined,
    );

    expect(result).toBe(true);
    expect(visualPlanService.generate).not.toHaveBeenCalled();
  });
});

describe('handleAgenticKanbanMessage — retry and delete a plan', () => {
  const failed = {
    id: 'plan-old', title: 'Core loop', goal: 'Build the core loop', status: 'failed' as const,
    createdAt: 1, updatedAt: 1, sourceArtifactId: 'S-9', sections: [], comments: [],
  };
  const webview = { postMessage: vi.fn() } as unknown as vscode.Webview;
  const store = { findArtifactById: vi.fn(() => undefined) } as unknown as ArtifactStore;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(vscode.workspace.getConfiguration().get).mockImplementation((_k: string, d?: unknown) => d);
    vi.mocked(visualPlanService.get).mockReturnValue(failed);
  });

  it('retry replaces the failed plan with a new one for the same goal and source', async () => {
    vi.mocked(visualPlanService.createPendingPlan).mockResolvedValue({ ...failed, id: 'plan-new', status: 'generating' });
    await handleAgenticKanbanMessage({ type: 'visualPlan:retry', planId: 'plan-old' }, store, {} as vscode.Uri, webview);
    expect(stopPlanAgent).toHaveBeenCalledWith('plan-old');
    expect(visualPlanStore.delete).toHaveBeenCalledWith('plan-old');
    expect(visualPlanService.createPendingPlan).toHaveBeenCalledWith({ goal: 'Build the core loop', sourceArtifactId: 'S-9' });
    expect(vi.mocked(openChatWithResult).mock.calls[0][0]!.query).toContain('plan-new.plan.json');
  });

  it('delete removes the plan only after the user confirms', async () => {
    await handleAgenticKanbanMessage({ type: 'visualPlan:delete', planId: 'plan-old' }, store, {} as vscode.Uri, webview);
    expect(visualPlanStore.delete).not.toHaveBeenCalled();
    expect(stopPlanAgent).not.toHaveBeenCalled();
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce('Delete' as never);
    await handleAgenticKanbanMessage({ type: 'visualPlan:delete', planId: 'plan-old' }, store, {} as vscode.Uri, webview);
    // Deleting a plan its agent is still writing stops that agent.
    expect(stopPlanAgent).toHaveBeenCalledWith('plan-old');
    expect(visualPlanStore.delete).toHaveBeenCalledWith('plan-old');
  });
});

describe('handleAgenticKanbanMessage — plan progress', () => {
  it('a view watching a plan gets its latest progress at once, then every update', async () => {
    const view = { postMessage: vi.fn(async () => true) } as unknown as vscode.Webview;
    setPlanProgress({ planId: 'plan-p', agent: 'Claude Code', state: 'running', lines: ['Reading src/'], stoppable: true });
    await handleAgenticKanbanMessage({ type: 'visualPlan:watchProgress', planId: 'plan-p' }, {} as ArtifactStore, {} as vscode.Uri, view);
    expect(view.postMessage).toHaveBeenCalledWith({ type: 'visualPlan:progress', progress: expect.objectContaining({ lines: ['Reading src/'] }) });
    setPlanProgress({ planId: 'plan-p', agent: 'Claude Code', state: 'running', lines: ['Reading src/', 'Writing the plan'], stoppable: true });
    expect(view.postMessage).toHaveBeenLastCalledWith({ type: 'visualPlan:progress', progress: expect.objectContaining({ lines: ['Reading src/', 'Writing the plan'] }) });
    clearPlanProgress('plan-p');
  });

  it('deleting a plan Copilot Chat is writing says the chat keeps going', async () => {
    vi.clearAllMocks();
    vi.mocked(visualPlanService.get).mockReturnValue({ id: 'plan-c2', title: 'Chat plan', goal: 'g', status: 'generating', createdAt: 1, updatedAt: 1, sections: [], comments: [] });
    setPlanProgress({ planId: 'plan-c2', agent: 'Copilot Chat', state: 'running', lines: [], stoppable: false });
    await handleAgenticKanbanMessage({ type: 'visualPlan:delete', planId: 'plan-c2' }, {} as ArtifactStore, {} as vscode.Uri);
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ detail: expect.stringContaining('Copilot Chat is still writing it') }), 'Delete');
    clearPlanProgress('plan-c2');
  });
});

describe('handleAgenticKanbanMessage — Open in Editor', () => {
  it('opens the plan tab on the plan that was clicked, from any canvas', async () => {
    vi.clearAllMocks();
    const handled = await handleAgenticKanbanMessage({ type: 'openVisualPlan', artifactId: 'plan-7' }, {} as ArtifactStore, {} as vscode.Uri);
    expect(handled).toBe(true);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('agileagentcanvas.openVisualPlan', 'plan-7');
  });
});

describe('handleAgenticKanbanMessage — abandoning a run', () => {
  it("files the abandoned entry under the workflow the session started", async () => {
    vi.clearAllMocks();
    const record = vi.fn();
    vi.mocked(getTraceRecorder).mockReturnValue({
      flush: vi.fn(async () => undefined),
      getSessionTrace: vi.fn(async () => [{ timestamp: 't', sessionId: 'sess-1', type: 'decision', agent: 'terminal-claude', workflowName: 'aac-dev-story', data: { decision: 'started aac-dev-story via pty (claude, sandboxed)' } }]),
      record,
    } as never);
    await handleAgenticKanbanMessage({ type: 'kanban:abandonExecution', artifactId: 'S-1', sessionId: 'sess-1' }, {} as ArtifactStore, {} as vscode.Uri);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'sess-1', workflowName: 'aac-dev-story', data: expect.objectContaining({ decision: 'abandoned' }) }));
  });

  it('still records the abandoned entry when the trace cannot be read', async () => {
    vi.clearAllMocks();
    const record = vi.fn();
    vi.mocked(getTraceRecorder).mockReturnValue({
      flush: vi.fn(async () => { throw new Error('disk gone'); }),
      getSessionTrace: vi.fn(async () => []),
      record,
    } as never);
    await handleAgenticKanbanMessage({ type: 'kanban:abandonExecution', artifactId: 'S-1', sessionId: 'sess-1' }, {} as ArtifactStore, {} as vscode.Uri);
    expect(record).toHaveBeenCalledWith(expect.not.objectContaining({ workflowName: expect.anything() }));
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ decision: 'abandoned' }) }));
  });
});

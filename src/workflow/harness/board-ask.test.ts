// One answer from the board's agent: a CLI with the user's own sign-in, or the selected model.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./board-harness', () => ({ resolveBoardHarness: vi.fn() }));
vi.mock('./cli-ask', () => ({ askCli: vi.fn() }));
vi.mock('../../chat/ai-provider', () => ({ selectModel: vi.fn(), streamChatResponse: vi.fn() }));
vi.mock('./one-off-runs', () => ({ recordOneOffRun: vi.fn(), budgetBlockReason: vi.fn(() => undefined) }));
vi.mock('../kanban-verdict', () => ({ getOutputFolder: () => '/ws/.agileagentcanvas-context' }));

import { resolveBoardHarness } from './board-harness';
import { askCli } from './cli-ask';
import { selectModel, streamChatResponse } from '../../chat/ai-provider';
import { budgetBlockReason, recordOneOffRun } from './one-off-runs';
import { getHarnessAdapter } from './harness-adapters';
import { askBoardModel, NO_MODEL_ERROR, signalFor } from './board-ask';

beforeEach(() => vi.clearAllMocks());

describe("asking the board's agent once", () => {
  it('uses the board CLI (Claude Code on a subscription) and records the run under its workflow', async () => {
    const adapter = getHarnessAdapter('claude')!;
    vi.mocked(resolveBoardHarness).mockResolvedValue({ kind: 'cli', adapter, binary: 'claude', reason: '' });
    vi.mocked(askCli).mockImplementation(async ({ onFinished }) => {
      onFinished?.({ run: { code: 0, stdout: 'ok', stderr: '', timedOut: false, aborted: false }, workspaceDir: '/tmp/aac-ask-1', promptChars: 40 });
      return { ok: true, text: '{"content":{"epics":[]}}' };
    });
    const answer = await askBoardModel('Convert these', { workflowId: 'convert-to-json', timeoutMs: 900_000, artifactType: 'epics' });
    expect(answer).toEqual({ ok: true, text: '{"content":{"epics":[]}}', via: adapter.label });
    expect(vi.mocked(askCli).mock.calls[0][0]).toMatchObject({ prompt: 'Convert these', timeoutMs: 900_000 });
    expect(selectModel).not.toHaveBeenCalled();
    expect(recordOneOffRun).toHaveBeenCalledWith('/ws/.agileagentcanvas-context', expect.objectContaining({
      workflowId: 'convert-to-json', harness: 'claude', verdict: 'COMPLETED', cwd: '/tmp/aac-ask-1',
    }));
  });

  it('uses the selected model when the board runs on it, held to the schema when asked', async () => {
    vi.mocked(resolveBoardHarness).mockResolvedValue({ kind: 'lm', reason: '' });
    vi.mocked(selectModel).mockResolvedValue({ provider: 'anthropic', label: 'Claude (API)' } as never);
    vi.mocked(streamChatResponse).mockResolvedValue('{"nodes":[]}');
    expect(await askBoardModel('Extract', { workflowId: 'graphify', artifactType: 'epics' })).toEqual({ ok: true, text: '{"nodes":[]}', via: 'Claude (API)' });
    expect(vi.mocked(streamChatResponse).mock.calls[0][4]).toEqual({ artifactId: 'graphify', workflow: 'graphify', activeArtifactType: 'epics', forceStructuredOutput: true });
    expect(recordOneOffRun).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ workflowId: 'graphify', harness: 'vscode-lm', costRecorded: true }));
  });

  it('says how to get an agent when there is none and no model', async () => {
    vi.mocked(resolveBoardHarness).mockResolvedValue({ kind: 'none', message: 'none' });
    vi.mocked(selectModel).mockResolvedValue(undefined as never);
    expect(await askBoardModel('x', { workflowId: 'graphify' })).toEqual({ ok: false, error: NO_MODEL_ERROR });
  });

  it('starts nothing once the budget is spent', async () => {
    vi.mocked(budgetBlockReason).mockReturnValueOnce('Budget exhausted: $25.0000 / $25 daily cap');
    expect(await askBoardModel('x', { workflowId: 'goal-split' })).toEqual({ ok: false, error: 'Budget exhausted: $25.0000 / $25 daily cap' });
    expect(resolveBoardHarness).not.toHaveBeenCalled();
  });

  it('follows a VS Code cancellation token', () => {
    let fire: () => void = () => undefined;
    const token = { isCancellationRequested: false, onCancellationRequested: (f: () => void) => { fire = f; return { dispose: vi.fn() }; } };
    const { signal } = signalFor(token as never);
    expect(signal.aborted).toBe(false);
    fire();
    expect(signal.aborted).toBe(true);
  });
});

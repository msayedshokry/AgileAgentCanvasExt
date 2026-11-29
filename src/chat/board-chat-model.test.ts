// The chat answers with the board's agent CLI when the agent chip has one.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as vscode from 'vscode';

vi.mock('../workflow/harness/board-harness', () => ({
  resolveBoardHarness: vi.fn(),
  resolveEffectivePosture: vi.fn(async () => 'sandboxed'),
  agentRunBlockReason: vi.fn(() => undefined),
}));
vi.mock('./ai-provider', () => ({ selectModel: vi.fn(async () => ({ provider: 'copilot', label: 'Copilot (GPT-5)' })) }));
vi.mock('../workflow/kanban-verdict', () => ({ getOutputFolder: () => '/ws/.agileagentcanvas-context' }));

import { agentRunBlockReason, resolveBoardHarness } from '../workflow/harness/board-harness';
import { getHarnessAdapter } from '../workflow/harness/harness-adapters';
import { chatModel } from './board-chat-model';

beforeEach(() => {
  vi.clearAllMocks();
  (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [{ uri: { fsPath: '/ws' } }];
});
afterEach(() => { (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = undefined; });

describe("the chat's model", () => {
  it("is the board's agent CLI, working in the project with the card runs' posture", async () => {
    const adapter = getHarnessAdapter('opencode')!;
    vi.mocked(resolveBoardHarness).mockResolvedValue({ kind: 'cli', adapter, binary: 'opencode', reason: '' });
    expect(await chatModel()).toEqual({
      provider: 'harness', label: adapter.label,
      harness: { adapter, binary: 'opencode', posture: 'sandboxed', workspaceDir: '/ws', outputFolder: '/ws/.agileagentcanvas-context' },
    });
  });

  it("is VS Code's model when the board runs on it", async () => {
    vi.mocked(resolveBoardHarness).mockResolvedValue({ kind: 'lm', reason: '' });
    expect(await chatModel()).toMatchObject({ provider: 'copilot' });
  });

  it('falls back to the chat source in Restricted Mode, where no agent runs', async () => {
    vi.mocked(resolveBoardHarness).mockResolvedValue({ kind: 'cli', adapter: getHarnessAdapter('claude')!, binary: 'claude', reason: '' });
    vi.mocked(agentRunBlockReason).mockReturnValueOnce('Agents are disabled in Restricted Mode.');
    expect(await chatModel()).toMatchObject({ provider: 'copilot' });
  });
});

// The installed agent CLIs are offered as VS Code chat models, answering through the CLI chat turn.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as vscode from 'vscode';

vi.mock('./harness-chat', () => ({ runHarnessChatTurn: vi.fn() }));
vi.mock('../workflow/harness/board-harness', () => ({
  isOnPathCached: vi.fn(() => false),
  resolveEffectivePosture: vi.fn(async () => 'sandboxed'),
  agentRunBlockReason: vi.fn(() => undefined),
}));
vi.mock('../workflow/kanban-verdict', () => ({ getOutputFolder: () => '/ws/.agileagentcanvas-context' }));

import { runHarnessChatTurn } from './harness-chat';
import { agentRunBlockReason } from '../workflow/harness/board-harness';
import { AGENT_MODE_NOTE, CliModelProvider, cliMessages, installedCliModels, registerCliModels, toChatMessages } from './cli-model-provider';

const User = vscode.LanguageModelChatMessageRole.User;
const Assistant = vscode.LanguageModelChatMessageRole.Assistant;
const text = (value: string) => new vscode.LanguageModelTextPart(value);
const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) } as never;

beforeEach(() => {
  vi.clearAllMocks();
  (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [{ uri: { fsPath: '/ws' } }];
});
afterEach(() => { (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = undefined; });

describe('installed agent CLIs as chat models', () => {
  it('lists only the CLIs on this machine, named as the agent chip names them', () => {
    const models = installedCliModels((b) => b === 'claude' || b === 'opencode');
    expect(models.map((m) => [m.id, m.name, m.binary])).toEqual([['claude', 'Claude Code', 'claude'], ['opencode', expect.any(String), 'opencode']]);
    expect(models[0]).toMatchObject({ detail: 'Installed agent', capabilities: { toolCalling: true } });
  });

  it("turns VS Code's request messages into the chat turn's messages", () => {
    expect(toChatMessages([
      { role: User, content: [text('Make a PRD')], name: undefined },
      { role: Assistant, content: [text('Who are the users?')], name: undefined },
      { role: User, content: [text('Remote teams'), { callId: 'c1', content: [text('tool says hi')] }], name: undefined },
    ] as never)).toEqual([
      { role: 'user', content: 'Make a PRD' },
      { role: 'assistant', content: 'Who are the users?' },
      { role: 'user', content: 'Remote teams\ntool says hi' },
    ]);
  });

  it('passes an attached image on as a file the CLI can open', () => {
    const save = vi.fn(() => 'C:\\ws\\.ctx\\_terminal-output\\chat\\attachments\\1-attachment.png');
    const png = new Uint8Array([1, 2, 3]);
    expect(toChatMessages([{ role: User, content: [text('What is on this board?'), { mimeType: 'image/png', data: png }], name: undefined }] as never, save))
      .toEqual([{ role: 'user', content: 'What is on this board?\n[Attached image/png: C:/ws/.ctx/_terminal-output/chat/attachments/1-attachment.png]' }]);
    expect(save).toHaveBeenCalledWith('image/png', png);
  });

  it("leaves VS Code's system messages out, and in Agent mode says the CLI works with its own tools", () => {
    const System = 3; // LanguageModelChatMessageRole.System
    const messages = [
      { role: System, content: [text('You are an expert AI programming assistant. Use the tools...')], name: undefined },
      { role: User, content: [text('Add a login page')], name: undefined },
      { role: Assistant, content: [{ callId: 'c1', name: 'read_file', input: {} }], name: undefined },
    ] as never;
    expect(cliMessages(messages, false)).toEqual([{ role: 'user', content: 'Add a login page' }]);
    expect(cliMessages(messages, true)).toEqual([{ role: 'user', content: AGENT_MODE_NOTE }, { role: 'user', content: 'Add a login page' }]);
  });

  it('runs Agent mode requests (VS Code sends tools) with the agent-mode note', async () => {
    vi.mocked(runHarnessChatTurn).mockResolvedValue('Done.');
    const [model] = installedCliModels((b) => b === 'claude');
    await new CliModelProvider().provideLanguageModelChatResponse(model, [{ role: User, content: [text('Add a login page')], name: undefined }] as never,
      { tools: [{ name: 'read_file', description: '', inputSchema: {} }] } as never, { report: () => undefined }, token);
    expect(vi.mocked(runHarnessChatTurn).mock.calls[0][1][0]).toEqual({ role: 'user', content: AGENT_MODE_NOTE });
  });

  it("answers with the CLI's reply, in the open project with the card runs' posture", async () => {
    vi.mocked(runHarnessChatTurn).mockImplementation(async (_target, _messages, stream) => {
      stream.progress('Claude Code is working…');
      stream.markdown('TaskFlow is a task manager.');
      return 'TaskFlow is a task manager.';
    });
    const [model] = installedCliModels((b) => b === 'claude');
    const reported: unknown[] = [];
    await new CliModelProvider().provideLanguageModelChatResponse(model, [{ role: User, content: [text('What is this?')], name: undefined }] as never,
      {} as never, { report: (p) => reported.push(p) }, token);
    expect(reported).toEqual([text('TaskFlow is a task manager.')]);
    expect(vi.mocked(runHarnessChatTurn).mock.calls[0][0]).toMatchObject({ binary: 'claude', posture: 'sandboxed', workspaceDir: '/ws', outputFolder: '/ws/.agileagentcanvas-context' });
  });

  it('says why it cannot answer with no folder open, or in Restricted Mode', async () => {
    const [model] = installedCliModels((b) => b === 'claude');
    const ask = () => new CliModelProvider().provideLanguageModelChatResponse(model, [], {} as never, { report: () => undefined }, token);
    vi.mocked(agentRunBlockReason).mockReturnValueOnce('Agents are disabled in Restricted Mode.');
    await expect(ask()).rejects.toThrow('Restricted Mode');
    (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = undefined;
    await expect(ask()).rejects.toThrow('Open a folder');
    expect(runHarnessChatTurn).not.toHaveBeenCalled();
  });

  it('registers only where VS Code has the provider API', () => {
    const subscriptions: unknown[] = [];
    const lm = vscode.lm as unknown as { registerLanguageModelChatProvider?: unknown };
    const had = lm.registerLanguageModelChatProvider;
    lm.registerLanguageModelChatProvider = undefined;
    registerCliModels({ subscriptions } as never);
    expect(subscriptions).toEqual([]);
    const register = vi.fn(() => ({ dispose: () => undefined }));
    lm.registerLanguageModelChatProvider = register;
    registerCliModels({ subscriptions } as never);
    expect(register).toHaveBeenCalledWith('agileagentcanvas', expect.any(CliModelProvider));
    lm.registerLanguageModelChatProvider = had;
  });
});

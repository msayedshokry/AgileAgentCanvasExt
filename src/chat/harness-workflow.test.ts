// Only a workflow that stopped for the user's answer makes the next plain message continue it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('./ai-provider', () => ({ streamChatResponse: vi.fn() }));

import { streamChatResponse, type BmadModel } from './ai-provider';
import { harnessWorkflowRuns, lastHarnessWorkflow, runWorkflowOnHarness } from './harness-workflow';

let ws = '';
const model = (): BmadModel => ({
  provider: 'harness', label: 'Claude Code',
  harness: { adapter: {} as never, binary: 'claude', posture: 'sandboxed', workspaceDir: ws, outputFolder: path.join(ws, '.ctx') },
});
const stream = { markdown: vi.fn() } as never;
const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) } as never;
/** The marker file the prompt names, as the CLI would see it. */
const awaitingPathIn = (prompt: string) => prompt.match(/also create this empty file: (\S+)/)?.[1];

beforeEach(() => {
  vi.clearAllMocks();
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-wf-'));
  fs.mkdirSync(path.join(ws, '.ctx', '_terminal-output', 'chat'), { recursive: true });
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe("a workflow on the board's CLI", () => {
  it('counts as waiting for an answer only when the CLI says so, and leaves no marker behind', async () => {
    vi.mocked(streamChatResponse).mockImplementation(async (_m, messages) => {
      const marker = awaitingPathIn(messages[0].content);
      fs.writeFileSync(marker!, '');
      return 'Who are the users?';
    });
    const before = harnessWorkflowRuns();
    await runWorkflowOnHarness({ model: model(), task: 'Write the vision', artifact: null, bmadPath: '' }, stream, token);
    expect(harnessWorkflowRuns()).toBe(before + 1);
    expect(fs.readdirSync(path.join(ws, '.ctx', '_terminal-output', 'chat'))).toEqual([]);
    expect(lastHarnessWorkflow()).toMatchObject({ artifact: null });
  });

  it('does not wait when the workflow finished without a question', async () => {
    vi.mocked(streamChatResponse).mockResolvedValue('Done: vision updated.');
    const before = harnessWorkflowRuns();
    await runWorkflowOnHarness({ model: model(), task: 'Write the vision', artifact: null, bmadPath: '' }, stream, token);
    expect(harnessWorkflowRuns()).toBe(before);
  });

  it('tells the CLI where to signal, with forward slashes', async () => {
    vi.mocked(streamChatResponse).mockResolvedValue('ok');
    await runWorkflowOnHarness({ model: model(), task: 't', artifact: null, bmadPath: '' }, stream, token);
    const marker = awaitingPathIn(vi.mocked(streamChatResponse).mock.calls[0][1][0].content);
    expect(marker).toMatch(/_terminal-output\/chat\/awaiting-/);
    expect(marker).not.toContain('\\');
  });
});

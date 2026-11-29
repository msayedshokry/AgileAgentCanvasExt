// graphify's semantic step asks the board's agent (Claude Code on a subscription,
// Codex, …) or the selected model, and reads a graph fragment from the answer.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../workflow/harness/board-ask', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflow/harness/board-ask')>()),
  askBoardModel: vi.fn(),
}));
vi.mock('./graphify-runner', () => ({ getGraphifyOutputChannel: vi.fn() }));

import { askBoardModel, NO_MODEL_ERROR } from '../../workflow/harness/board-ask';
import { callLmForExtraction, GRAPHIFY_WORKFLOW } from './graphify-lm-extractor';

const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) } as never;
const fragment = { nodes: [{ id: 'tasks', label: 'createTask' }], edges: [{ source: 'tasks', target: 'test', relation: 'tested_by' }] };

beforeEach(() => vi.clearAllMocks());

describe('graphify semantic extraction', () => {
  it("reads a graph fragment from the board's agent, recorded under graphify", async () => {
    vi.mocked(askBoardModel).mockResolvedValue({ ok: true, text: '```json\n' + JSON.stringify(fragment) + '\n```', via: 'Claude Code' });
    expect(await callLmForExtraction('--- FILE: src/tasks.js ---\nexport function createTask() {}', token))
      .toEqual({ fragment: { ...fragment, hyperedges: [] }, via: 'Claude Code' });
    const [prompt, opts] = vi.mocked(askBoardModel).mock.calls[0];
    expect(prompt).toContain('--- FILE: src/tasks.js ---');
    expect(opts).toMatchObject({ workflowId: GRAPHIFY_WORKFLOW });
    expect(opts.signal).toBeInstanceOf(AbortSignal);
  });

  it('skips a chunk whose answer is not JSON or whose run failed', async () => {
    vi.mocked(askBoardModel).mockResolvedValueOnce({ ok: true, text: 'I could not read these files.', via: 'Codex' });
    expect(await callLmForExtraction('x', token)).toEqual({ fragment: null, via: 'Codex' });
    vi.mocked(askBoardModel).mockResolvedValueOnce({ ok: false, error: 'Claude Code gave no answer: not signed in' });
    expect(await callLmForExtraction('x', token)).toEqual({ fragment: null, via: '' });
  });

  it('says so when there is no agent or model to ask', async () => {
    vi.mocked(askBoardModel).mockResolvedValue({ ok: false, error: NO_MODEL_ERROR });
    expect(await callLmForExtraction('x', token)).toEqual({ unavailable: NO_MODEL_ERROR });
  });
});

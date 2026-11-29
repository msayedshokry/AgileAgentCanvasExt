// graphify's semantic step asks the board's agent (Claude Code on a subscription,
// Codex, …) or the selected model, and reads a graph fragment from the answer.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../workflow/harness/board-ask', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflow/harness/board-ask')>()),
  askBoardModel: vi.fn(),
}));
vi.mock('./graphify-runner', () => ({ getGraphifyOutputChannel: vi.fn() }));

import { askBoardModel, NO_MODEL_ERROR } from '../../workflow/harness/board-ask';
import { callLmForExtraction, extractChunks, GRAPHIFY_WORKFLOW, PARALLEL_CHUNKS, type ChunkResult } from './graphify-lm-extractor';

/** An answer the test releases by hand, to see which chunks run at the same time. */
function controlledAsk() {
  const pending = new Map<string, (r: ChunkResult) => void>();
  const asked: string[] = [];
  const ask = (text: string) => new Promise<ChunkResult>((resolve) => { asked.push(text); pending.set(text, resolve); });
  const answer = (text: string) => pending.get(text)!({ fragment: { nodes: [{ id: text, label: text }], edges: [] }, via: 'Claude Code' });
  return { ask, answer, asked };
}
const opts = (ask: (t: string) => Promise<ChunkResult>, extra: Partial<Parameters<typeof extractChunks<string>>[1]> = {}) =>
  ({ read: (c: string) => c, ask, isCancelled: () => false, log: () => undefined, ...extra });

describe('graphify chunks on a big repository', () => {
  it(`asks the first chunk alone, then ${PARALLEL_CHUNKS} at a time, and merges in chunk order`, async () => {
    const c = controlledAsk();
    const chunks = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
    const done = extractChunks(chunks, opts(c.ask));
    await vi.waitFor(() => expect(c.asked).toEqual(['c1']));
    c.answer('c1');
    await vi.waitFor(() => expect(c.asked).toEqual(['c1', 'c2', 'c3', 'c4']));
    // c3 finishes first: its worker takes the next chunk while c2 and c4 still run.
    c.answer('c3');
    await vi.waitFor(() => expect(c.asked).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']));
    for (const k of ['c5', 'c2', 'c4']) c.answer(k);
    await vi.waitFor(() => expect(c.asked).toContain('c6'));
    c.answer('c6');
    expect((await done)?.nodes.map((n) => n.id)).toEqual(chunks);
  });

  it('stops before asking more when there is no agent or model', async () => {
    const ask = vi.fn(async (): Promise<ChunkResult> => ({ unavailable: NO_MODEL_ERROR }));
    const log = vi.fn();
    expect(await extractChunks(['c1', 'c2', 'c3'], opts(ask, { log }))).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(`[graphify] ${NO_MODEL_ERROR}`);
  });

  it('skips empty chunks and failed answers, and stops taking chunks once cancelled', async () => {
    let cancelled = false;
    const ask = vi.fn(async (text: string): Promise<ChunkResult> => {
      if (text === 'c3') cancelled = true;
      return text === 'c2' ? { fragment: null, via: '' } : { fragment: { nodes: [{ id: text, label: text }], edges: [] }, via: 'Codex' };
    });
    const result = await extractChunks(['', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'], opts(ask, { isCancelled: () => cancelled, concurrency: 1 }));
    expect(ask.mock.calls.map(([t]) => t)).toEqual(['c1', 'c2', 'c3']);
    expect(result?.nodes.map((n) => n.id)).toEqual(['c1', 'c3']);
  });
});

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

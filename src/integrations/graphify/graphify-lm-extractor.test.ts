// The semantic step works with every provider the extension supports, not only VS Code's model.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../chat/ai-provider', () => ({ selectModel: vi.fn(), streamChatResponse: vi.fn() }));
vi.mock('./graphify-runner', () => ({ getGraphifyOutputChannel: vi.fn() }));

import { streamChatResponse, type BmadModel } from '../../chat/ai-provider';
import { callLmForExtraction, GRAPHIFY_WORKFLOW } from './graphify-lm-extractor';

const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) } as never;
const fragment = { nodes: [{ id: 'tasks', label: 'createTask' }], edges: [{ source: 'tasks', target: 'test', relation: 'tested_by' }] };

beforeEach(() => vi.clearAllMocks());

describe('graphify semantic extraction', () => {
  it.each(['anthropic', 'openai', 'gemini', 'ollama', 'copilot'])('reads a graph fragment from the %s model', async (provider) => {
    vi.mocked(streamChatResponse).mockResolvedValue('```json\n' + JSON.stringify(fragment) + '\n```');
    const model = { provider, label: provider } as unknown as BmadModel;
    expect(await callLmForExtraction(model, '--- FILE: src/tasks.js ---\nexport function createTask() {}', token))
      .toEqual({ ...fragment, hyperedges: [] });
    const [usedModel, messages, , , options] = vi.mocked(streamChatResponse).mock.calls[0];
    expect(usedModel).toBe(model);
    expect(messages[0].content).toContain('--- FILE: src/tasks.js ---');
    expect(options).toMatchObject({ workflow: GRAPHIFY_WORKFLOW });
  });

  it('gives nothing for an answer that is not JSON, or a failed call', async () => {
    const model = { provider: 'anthropic', label: 'claude' } as unknown as BmadModel;
    vi.mocked(streamChatResponse).mockResolvedValueOnce('I could not read these files.');
    expect(await callLmForExtraction(model, 'x', token)).toBeNull();
    vi.mocked(streamChatResponse).mockRejectedValueOnce(new Error('401 invalid key'));
    expect(await callLmForExtraction(model, 'x', token)).toBeNull();
  });
});

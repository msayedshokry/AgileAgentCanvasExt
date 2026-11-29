// The required-fields auto-fix asks the board's agent (Claude Code on a
// subscription, Codex, …) or the selected model for a story's missing fields.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../workflow/harness/board-ask', () => ({ askBoardModel: vi.fn() }));
vi.mock('../trace/trace-recorder', () => ({ getTraceRecorder: vi.fn(() => ({ record: vi.fn(), searchTraces: vi.fn() })) }));

import { askBoardModel } from '../workflow/harness/board-ask';
import { harnessEngine, type HarnessPolicy, type EvaluationContext } from './policy-engine';

const policy = (harnessEngine as unknown as { policies: HarnessPolicy[] }).policies.find((p) => p.id === 'required-fields')!;
const ctx = (artifact: Record<string, unknown>): EvaluationContext =>
  ({ artifactId: 'S-9', artifactType: 'story', artifact, phase: 'pre-flight' } as unknown as EvaluationContext);

beforeEach(() => vi.clearAllMocks());

describe('filling a story\'s missing fields', () => {
  it("uses the board agent's answer, under the story-fields workflow", async () => {
    vi.mocked(askBoardModel).mockResolvedValue({ ok: true, via: 'Claude Code', text: JSON.stringify({
      userStory: { asA: 'team member', iWant: 'a due date on tasks', soThat: 'I can plan my week' },
      acceptanceCriteria: [{ criterion: 'A task can be saved with a due date' }],
    }) });
    const result = await policy.autoFix!(ctx({ id: 'S-9', title: 'Due dates' }));
    expect(result).toMatchObject({ ok: true, data: {
      title: 'Due dates',
      userStory: { asA: 'team member', iWant: 'a due date on tasks', soThat: 'I can plan my week' },
      acceptanceCriteria: [{ criterion: 'A task can be saved with a due date' }],
    } });
    const [prompt, opts] = vi.mocked(askBoardModel).mock.calls[0];
    expect(prompt).toContain('Story ID: S-9');
    expect(opts).toEqual({ workflowId: 'story-fields' });
  });

  it('falls back to placeholders when no agent or model can answer', async () => {
    vi.mocked(askBoardModel).mockResolvedValue({ ok: false, error: 'No agent or AI model is available.' });
    const result = await policy.autoFix!(ctx({ id: 'S-9', title: 'Due dates' }));
    expect(result).toMatchObject({ ok: true, data: { userStory: { iWant: 'to use this feature' } } });
  });

  it('asks nothing when no field is missing', async () => {
    const result = await policy.autoFix!(ctx({ id: 'S-9', title: 'T', userStory: { iWant: 'x' }, acceptanceCriteria: [{ criterion: 'c' }] }));
    expect(result).toEqual({ ok: false });
    expect(askBoardModel).not.toHaveBeenCalled();
  });
});

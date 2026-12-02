// The required-fields auto-fix runs inside every save: it fills a story's
// missing fields with placeholders and never calls AI.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../workflow/harness/board-ask', () => ({ askBoardModel: vi.fn() }));
vi.mock('../trace/trace-recorder', () => ({ getTraceRecorder: vi.fn(() => ({ record: vi.fn(), searchTraces: vi.fn() })) }));

import { askBoardModel } from '../workflow/harness/board-ask';
import { harnessEngine, type HarnessPolicy, type EvaluationContext } from './policy-engine';

const policy = (harnessEngine as unknown as { policies: HarnessPolicy[] }).policies.find((p) => p.id === 'required-fields')!;
const ctx = (artifact: Record<string, unknown>): EvaluationContext =>
  ({ artifactId: 'S-9', artifactType: 'story', artifact, phase: 'pre-flight' } as unknown as EvaluationContext);

beforeEach(() => vi.clearAllMocks());

describe("filling a story's missing fields", () => {
  it('fills them with placeholders without asking any agent or model', async () => {
    const result = await policy.autoFix!(ctx({ id: 'S-9', title: 'Due dates' }));
    expect(result).toEqual({ ok: true, data: {
      id: 'S-9',
      title: 'Due dates',
      userStory: { asA: 'user', iWant: 'to use this feature', soThat: 'I can complete my work' },
      acceptanceCriteria: [
        { criterion: 'Due dates: basic functionality works as expected' },
        { criterion: 'Due dates: edge cases are handled gracefully' },
      ],
    } });
    expect(askBoardModel).not.toHaveBeenCalled();
  });

  it('keeps the fields the story already has', async () => {
    const result = await policy.autoFix!(ctx({ id: 'S-9', title: 'T', userStory: { asA: 'admin', iWant: 'to export', soThat: 'I can audit' } }));
    expect(result).toMatchObject({ ok: true, data: { userStory: { asA: 'admin', iWant: 'to export', soThat: 'I can audit' } } });
  });

  it('changes nothing when no field is missing', async () => {
    const result = await policy.autoFix!(ctx({ id: 'S-9', title: 'T', userStory: { iWant: 'x' }, acceptanceCriteria: [{ criterion: 'c' }] }));
    expect(result).toEqual({ ok: false });
    expect(askBoardModel).not.toHaveBeenCalled();
  });
});

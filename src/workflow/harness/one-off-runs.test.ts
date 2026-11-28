// Plans and Build with AI count like card runs: run history and the budget.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('../../chat/cost-tracker', () => ({ costTracker: { record: vi.fn() } }));
vi.mock('./cli-usage', () => ({ readCliUsage: vi.fn() }));

import { costTracker } from '../../chat/cost-tracker';
import { readCliUsage } from './cli-usage';
import { readRunHistory } from './run-history';
import { recordOneOffRun, type OneOffRun } from './one-off-runs';

let folder = '';
const run: OneOffRun = {
  workflowId: 'visual-plan', artifactId: 'plan-1', runId: 'plan-1-5', harness: 'gemini', cwd: '/ws',
  startedAt: 5, finishedAt: 9, verdict: 'FAILED', summary: 'not signed in', promptChars: 400, outputChars: 80,
};

beforeEach(() => {
  vi.clearAllMocks();
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-oneoff-'));
});

describe('recording a plan or draft run', () => {
  it('adds it to the run history, under its workflow', () => {
    recordOneOffRun(folder, run);
    expect(readRunHistory(folder)).toEqual([expect.objectContaining({
      runId: 'plan-1-5', artifactId: 'plan-1', workflowId: 'visual-plan', harness: 'gemini', verdict: 'FAILED', summary: 'not signed in',
    })]);
  });

  it('estimates the cost from what was sent and printed when the CLI keeps no usage log', () => {
    recordOneOffRun(folder, run);
    expect(costTracker.record).toHaveBeenCalledWith('plan-1-5', 'terminal-gemini', { inputTokens: 100, outputTokens: 20 }, 'plan-1', 'estimate', 'visual-plan');
  });

  it("uses the CLI's measured tokens when it logs them, in history too", () => {
    vi.mocked(readCliUsage).mockReturnValue({ model: 'claude-opus-5-5', inputTokens: 1000, outputTokens: 300, cacheReadTokens: 50, cacheCreationTokens: 7 });
    recordOneOffRun(folder, { ...run, harness: 'claude' });
    expect(readCliUsage).toHaveBeenCalledWith('claude', '/ws', 5);
    expect(costTracker.record).toHaveBeenCalledWith('plan-1-5', 'claude-opus-5-5',
      { inputTokens: 1000, outputTokens: 300, cacheReadTokens: 50, cacheCreationTokens: 7 }, 'plan-1', 'api', 'visual-plan');
    expect(readRunHistory(folder)[0].usage).toEqual({ input: 1000, output: 300, cacheRead: 50, cacheWrite: 7 });
  });

  it('records only history when the cost was already recorded (VS Code model drafts)', () => {
    recordOneOffRun(folder, { ...run, harness: 'vscode-lm', costRecorded: true });
    expect(readRunHistory(folder)[0]).toMatchObject({ harness: 'vscode-lm' });
    expect(costTracker.record).not.toHaveBeenCalled();
    expect(readCliUsage).not.toHaveBeenCalled();
  });

  it('never throws, even when nothing can be written', () => {
    vi.mocked(costTracker.record).mockImplementation(() => { throw new Error('disk full'); });
    expect(() => recordOneOffRun(path.join(folder, 'missing', '\0bad'), run)).not.toThrow();
  });
});

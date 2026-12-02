import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  shown: [] as string[],
  reply: undefined as string | undefined,
  executed: [] as string[],
}));

vi.mock('vscode', () => ({
  window: { showInformationMessage: async (message: string) => { h.shown.push(message); return h.reply; } },
  commands: { executeCommand: async (id: string) => { h.executed.push(id); } },
}));

import { awayMessage, CONTINUE, LAST_SEEN_KEY, showWelcomeBack, summarizeSince } from './welcome-back';
import type { RunHistoryEntry } from '../workflow/harness/run-history';
import type { AttentionItem } from './needs-you';

const run = (finishedAt: number, verdict = 'DONE'): RunHistoryEntry =>
  ({ runId: `r${finishedAt}`, artifactId: 'S-1', workflowId: 'dev', harness: 'claude', verdict, startedAt: 0, finishedAt });
const waiting: AttentionItem = { artifactId: 'S-2', kind: 'approval', reason: 'Approval needed', since: 1 };

describe('summarizeSince', () => {
  it('counts only runs that finished after the last visit', () => {
    expect(summarizeSince(100, [run(50), run(150), run(200, 'BLOCKED')], [waiting], 1))
      .toEqual({ finished: 2, done: 1, waiting: 1, interrupted: 1 });
  });
});

describe('awayMessage', () => {
  it('is null when nothing happened', () => {
    expect(awayMessage({ finished: 0, done: 0, waiting: 0, interrupted: 0 })).toBeNull();
  });

  it('lists what happened in one line', () => {
    expect(awayMessage({ finished: 3, done: 2, waiting: 1, interrupted: 2 }))
      .toBe('Welcome back: 3 runs finished (2 done), 1 card waits for you, 2 runs were interrupted when VS Code closed.');
  });
});

describe('showWelcomeBack', () => {
  let state: Map<string, unknown>;
  const context = () => ({
    subscriptions: [] as Array<{ dispose: () => void }>,
    workspaceState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } },
  });
  beforeEach(() => { state = new Map(); h.shown = []; h.executed = []; h.reply = undefined; });
  afterEach(() => vi.useRealTimers());

  it('says nothing on the first open but records the visit', async () => {
    const ctx = context();
    await showWelcomeBack(ctx as never, 3, { readHistory: () => [run(10)], waiting: () => [waiting] }, 1000);
    expect(h.shown).toEqual([]);
    expect(state.get(LAST_SEEN_KEY)).toBe(1000);
    ctx.subscriptions.forEach(s => s.dispose());
  });

  it('Continue does the next thing', async () => {
    state.set(LAST_SEEN_KEY, 100);
    h.reply = CONTINUE;
    const ctx = context();
    await showWelcomeBack(ctx as never, 0, { readHistory: () => [run(150)], waiting: () => [] }, 1000);
    expect(h.shown).toEqual(['Welcome back: 1 run finished (1 done).']);
    expect(h.executed).toEqual(['agileagentcanvas.doNext']);
    ctx.subscriptions.forEach(s => s.dispose());
  });

  it('keeps the last-seen time fresh while the window is open', async () => {
    vi.useFakeTimers();
    const ctx = context();
    await showWelcomeBack(ctx as never, 0, { readHistory: () => [], waiting: () => [] }, 1000);
    vi.setSystemTime(999_999);
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(state.get(LAST_SEEN_KEY)).toBe(999_999 + 5 * 60 * 1000);
    ctx.subscriptions.forEach(s => s.dispose());
  });
});

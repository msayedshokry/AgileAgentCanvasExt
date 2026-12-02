import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  shown: [] as Array<{ message: string; actions: string[] }>,
  reply: undefined as string | undefined,
  executed: [] as string[],
}));

vi.mock('vscode', () => ({
  window: { showInformationMessage: async (message: string, ...actions: string[]) => { h.shown.push({ message, actions }); return h.reply; } },
  commands: { executeCommand: async (id: string) => { h.executed.push(id); } },
}));

import { awayMessage, CONTINUE, SHOW_HISTORY, showWelcomeBack } from './welcome-back';
import type { AttentionItem } from './needs-you';

const item = (id: string): AttentionItem => ({ artifactId: id, kind: 'stopped', reason: 'x', since: 1 });

beforeEach(() => { h.shown = []; h.executed = []; h.reply = undefined; });

describe('awayMessage', () => {
  it('is null when nothing waits', () => {
    expect(awayMessage(0, 0)).toBeNull();
  });

  it('names interrupted runs and the other cards that wait', () => {
    expect(awayMessage(3, 1)).toBe('Welcome back: 1 run was interrupted when VS Code closed, 2 other cards wait for you.');
    expect(awayMessage(1, 0)).toBe('Welcome back: 1 card waits for you.');
    expect(awayMessage(2, 2)).toBe('Welcome back: 2 runs were interrupted when VS Code closed.');
  });
});

describe('showWelcomeBack', () => {
  it('stays silent when nothing waits', async () => {
    await showWelcomeBack(0, () => []);
    expect(h.shown).toEqual([]);
  });

  it('offers Continue, which does the next thing', async () => {
    h.reply = CONTINUE;
    await showWelcomeBack(1, () => [item('S-1')]);
    expect(h.shown).toEqual([{ message: 'Welcome back: 1 run was interrupted when VS Code closed.', actions: [CONTINUE, SHOW_HISTORY] }]);
    expect(h.executed).toEqual(['agileagentcanvas.doNext']);
  });

  it('Show history opens run history', async () => {
    h.reply = SHOW_HISTORY;
    await showWelcomeBack(0, () => [item('S-1')]);
    expect(h.executed).toEqual(['agileagentcanvas.showRunHistory']);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  registered: new Map<string, (...args: unknown[]) => unknown>(),
  executed: [] as Array<[string, unknown?]>,
  waiting: [] as unknown[],
  top: null as unknown,
}));

vi.mock('vscode', () => ({
  commands: {
    registerCommand: (id: string, fn: (...args: unknown[]) => unknown) => { h.registered.set(id, fn); return { dispose: () => undefined }; },
    executeCommand: async (id: string, arg?: unknown) => { h.executed.push([id, arg]); },
  },
  window: { setStatusBarMessage: () => ({ dispose: () => undefined }) },
}));
vi.mock('../views/needs-you', () => ({ needsYouList: () => h.waiting }));
vi.mock('../validation/next-up-view', () => ({ topStartableRow: () => h.top }));

import { chooseNextAction, hasArtifacts, registerDoNext } from './do-next';
import type { AttentionItem } from '../views/needs-you';
import type { NextUpRow } from '../validation/next-up';

const waiting: AttentionItem = { artifactId: 'S-1', kind: 'approval', reason: 'Approval needed', since: 1 };
const row = { id: 'S-2', gap: 'implement', kind: 'story', skill: 'aac-dev-story' } as unknown as NextUpRow;

describe('chooseNextAction', () => {
  it('opens what waits on you before anything else', () => {
    expect(chooseNextAction([waiting], row, true)).toEqual({ kind: 'needs-you', item: waiting });
  });

  it('starts the top Next Up item when nothing waits', () => {
    expect(chooseNextAction([], row, true)).toEqual({ kind: 'next-up', row });
  });

  it('turns the repo into a board when the project is empty', () => {
    expect(chooseNextAction([], null, false)).toEqual({ kind: 'repo-to-board' });
  });

  it('asks for a quick task when the plan has nothing left to start', () => {
    expect(chooseNextAction([], null, true)).toEqual({ kind: 'quick-task' });
  });
});

describe('hasArtifacts', () => {
  it('ignores empty lists, empty objects and plain values', () => {
    expect(hasArtifacts({ epics: [], prd: {}, projectName: 'x' })).toBe(false);
    expect(hasArtifacts(undefined)).toBe(false);
  });

  it('sees any epic or document', () => {
    expect(hasArtifacts({ epics: [{ id: 'EPIC-1' }] })).toBe(true);
    expect(hasArtifacts({ vision: { productName: 'x' } })).toBe(true);
  });
});

describe('agileagentcanvas.doNext', () => {
  const focusCard = vi.fn();
  beforeEach(() => {
    h.registered.clear(); h.executed = []; h.waiting = []; h.top = null; focusCard.mockReset();
    registerDoNext({ subscriptions: [] } as never, { getState: () => ({ epics: [{ id: 'EPIC-1' }] }) } as never, focusCard);
  });
  const run = () => h.registered.get('agileagentcanvas.doNext')!();

  it('focuses the waiting card on the board', async () => {
    h.waiting = [{ ...waiting, cardId: 'S-9' }];
    await run();
    expect(h.executed).toEqual([['agileagentcanvas.agenticKanban.focus', undefined]]);
    expect(focusCard).toHaveBeenCalledWith('S-9');
  });

  it('starts the Next Up row', async () => {
    h.top = row;
    await run();
    expect(h.executed).toEqual([['agileagentcanvas.nextUp.start', { kind: 'row', row }]]);
  });

  it('falls back to a quick task', async () => {
    await run();
    expect(h.executed).toEqual([['agileagentcanvas.quickTask', undefined]]);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  registered: new Map<string, (...args: unknown[]) => unknown>(),
  input: undefined as string | undefined,
  reply: undefined as string | undefined,
  errors: [] as string[],
  started: [] as string[],
}));

vi.mock('vscode', () => ({
  commands: { registerCommand: (id: string, fn: (...a: unknown[]) => unknown) => { h.registered.set(id, fn); return { dispose: () => undefined }; } },
  window: {
    showInputBox: async () => h.input,
    showInformationMessage: async () => h.reply,
    showErrorMessage: async (m: string) => { h.errors.push(m); },
  },
}));
vi.mock('../workflow/start-card', () => ({ startCard: async (_store: unknown, id: string) => { h.started.push(id); } }));
vi.mock('../workflow/quick-card', () => ({
  createQuickCard: async (_store: unknown, draft: { title: string }) => {
    if (draft.title === 'boom') throw new Error('disk full');
    return 'STORY-1-1';
  },
}));

import { addCard, JUST_ADD, registerQuickTask, START } from './quick-task';

const store = { syncToFiles: vi.fn(async () => undefined) } as never;

beforeEach(() => {
  h.registered.clear(); h.input = undefined; h.reply = undefined; h.errors = []; h.started = [];
  registerQuickTask({ subscriptions: [] } as never, store);
});
const run = (arg?: unknown) => h.registered.get('agileagentcanvas.quickTask')!(arg);

describe('agileagentcanvas.quickTask', () => {
  it('does nothing when the input is cancelled', async () => {
    await run();
    expect(h.started).toEqual([]);
  });

  it('starts the agent when asked', async () => {
    h.input = 'Add dark mode';
    h.reply = START;
    await run();
    expect(h.started).toEqual(['STORY-1-1']);
  });

  it('only adds the card on Just add it', async () => {
    h.reply = JUST_ADD;
    await run('Add dark mode');
    expect(h.started).toEqual([]);
  });
});

describe('addCard', () => {
  it('starts without asking when told to', async () => {
    expect(await addCard(store, { title: 'x' }, true)).toBe('STORY-1-1');
    expect(h.started).toEqual(['STORY-1-1']);
  });

  it('reports a failure instead of throwing', async () => {
    expect(await addCard(store, { title: 'boom' }, true)).toBeUndefined();
    expect(h.errors).toEqual(['Could not create the card: disk full']);
    expect(h.started).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  shown: [] as Array<{ message: string; actions: string[] }>,
  reply: undefined as string | undefined,
  commands: [] as string[],
  warnings: [] as string[],
}));

vi.mock('vscode', () => ({
  window: {
    showInformationMessage: async (message: string, ...actions: string[]) => { h.shown.push({ message, actions }); return h.reply; },
    showWarningMessage: async (message: string) => { h.warnings.push(message); return undefined; },
  },
  commands: { executeCommand: async (id: string) => { h.commands.push(id); } },
}));

import { APPROVE, BATCH_MS, createNeedsYouToasts, NewAttentionFilter, OPEN, SHOW, toastFor } from './needs-you-toast';
import type { AttentionItem } from './needs-you';

const item = (artifactId: string, kind: AttentionItem['kind'] = 'stopped', extra: Partial<AttentionItem> = {}): AttentionItem =>
  ({ artifactId, kind, reason: `${kind} reason`, since: 1, ...extra });

describe('NewAttentionFilter', () => {
  it('returns an item once, and again only after it cleared', () => {
    const f = new NewAttentionFilter();
    expect(f.next([item('S-1')]).map(i => i.artifactId)).toEqual(['S-1']);
    expect(f.next([item('S-1', 'stopped', { reason: 'changed' })])).toEqual([]);
    expect(f.next([])).toEqual([]);
    expect(f.next([item('S-1')]).map(i => i.artifactId)).toEqual(['S-1']);
  });
});

describe('toastFor', () => {
  it('offers Approve for an approval checkpoint', () => {
    expect(toastFor([item('S-1', 'approval')])).toEqual({ message: 'S-1 needs you: approval reason', actions: [APPROVE, OPEN] });
  });

  it('quotes the first question and names the card it is about', () => {
    expect(toastFor([item('Q-1', 'question', { cardId: 'S-9', details: ['8 or 12?'] })])?.message)
      .toBe('S-9 needs you: question reason: “8 or 12?”');
  });

  it('batches several items into one message', () => {
    expect(toastFor([item('S-1'), item('S-2')])).toEqual({ message: '2 cards need you.', actions: [SHOW] });
    expect(toastFor([])).toBeNull();
  });
});

describe('createNeedsYouToasts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.shown = []; h.commands = []; h.warnings = []; h.reply = undefined;
  });
  afterEach(() => vi.useRealTimers());

  const setup = (enabled = true, approved = true) => {
    const focusCard = vi.fn();
    const approve = vi.fn(async () => approved);
    const toasts = createNeedsYouToasts({ focusCard, approve, enabled: () => enabled });
    return { toasts, focusCard, approve };
  };

  it('shows one toast for items arriving together', async () => {
    const { toasts } = setup();
    toasts.update([item('S-1')]);
    toasts.update([item('S-1'), item('S-2')]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(h.shown).toEqual([{ message: '2 cards need you.', actions: [SHOW] }]);
  });

  it('does not repeat a toast for an item that only changed', async () => {
    const { toasts } = setup();
    toasts.update([item('S-1')]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    toasts.update([item('S-1', 'stopped', { reason: 'new reason' })]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(h.shown).toHaveLength(1);
  });

  it('skips items that cleared before the batch went out', async () => {
    const { toasts } = setup();
    toasts.update([item('S-1')]);
    toasts.update([]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(h.shown).toEqual([]);
  });

  it('does not announce quiet items (restored runs the welcome-back line covers)', async () => {
    const { toasts } = setup();
    toasts.update([item('S-1', 'stopped', { quiet: true })]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(h.shown).toEqual([]);
  });

  it('stays quiet when the setting is off', async () => {
    const { toasts } = setup(false);
    toasts.update([item('S-1')]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(h.shown).toEqual([]);
  });

  it('Approve resolves the checkpoint', async () => {
    h.reply = APPROVE;
    const { toasts, approve } = setup();
    toasts.update([item('S-1', 'approval')]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(approve).toHaveBeenCalledWith('S-1');
    expect(h.warnings).toEqual([]);
  });

  it('says so when the approval already expired', async () => {
    h.reply = APPROVE;
    const { toasts } = setup(true, false);
    toasts.update([item('S-1', 'approval')]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(h.warnings).toEqual(['S-1 is no longer waiting for approval.']);
  });

  it('Open focuses the card on the board', async () => {
    h.reply = OPEN;
    const { toasts, focusCard } = setup();
    toasts.update([item('Q-1', 'question', { cardId: 'S-9' })]);
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(h.commands).toEqual(['agileagentcanvas.agenticKanban.focus']);
    expect(focusCard).toHaveBeenCalledWith('S-9');
  });
});

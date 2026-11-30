// ─── Unit tests: reload after external file changes ─────────────────────────

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ExternalReloader } from './external-reload';

describe('ExternalReloader', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function setup(canReload = () => true) {
    const reload = vi.fn(async () => {});
    const onSkipped = vi.fn();
    const r = new ExternalReloader({ reload, canReload, onSkipped, debounceMs: 1000, cooldownMs: 3000, now: () => Date.now() });
    return { r, reload, onSkipped };
  }

  it('reloads once after a burst of changes', async () => {
    const { r, reload } = setup();
    r.notify(); r.notify(); r.notify();
    await vi.advanceTimersByTimeAsync(1000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits for a save or edit in progress, and says files changed if it never ends', async () => {
    const { r, reload, onSkipped } = setup(() => false);
    expect(r.notify()).toBe('scheduled');
    await vi.advanceTimersByTimeAsync(1000 + 5 * 1000);
    expect(reload).not.toHaveBeenCalled();
    expect(onSkipped).toHaveBeenCalledTimes(1);
  });

  it('reloads once the save in progress ends', async () => {
    let busy = true;
    const { r, reload, onSkipped } = setup(() => !busy);
    r.notify();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reload).not.toHaveBeenCalled();
    busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onSkipped).not.toHaveBeenCalled();
  });

  it('reloads a change made during the cooldown once the cooldown ends', async () => {
    const { r, reload } = setup();
    r.notify();
    await vi.advanceTimersByTimeAsync(1000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(r.notify()).toBe('scheduled'); // could be our own write, or a real edit
    await vi.advanceTimersByTimeAsync(2000);
    expect(reload).toHaveBeenCalledTimes(1); // still cooling down
    await vi.advanceTimersByTimeAsync(2000);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('falls back to the badge when reloads keep setting each other off', async () => {
    const onSkipped = vi.fn();
    // Every reload "writes" again, and the watcher reports it just after the reload.
    const reload = vi.fn(async () => { setTimeout(() => r.notify(), 1); });
    const r: ExternalReloader = new ExternalReloader({ reload, canReload: () => true, onSkipped, debounceMs: 10, cooldownMs: 100 });
    r.notify();
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload).toHaveBeenCalledTimes(3);
    expect(onSkipped).toHaveBeenCalledTimes(1);
  });

  it('ignores changes while a reload is running', async () => {
    let finish: () => void = () => {};
    const reload = vi.fn(() => new Promise<void>(res => { finish = res; }));
    const r = new ExternalReloader({ reload, canReload: () => true, onSkipped: vi.fn(), debounceMs: 10, cooldownMs: 0 });
    r.notify();
    await vi.advanceTimersByTimeAsync(10);
    expect(r.notify()).toBe('ignored');
    finish();
  });

  it('reports a failed reload and keeps working', async () => {
    const onError = vi.fn();
    const reload = vi.fn().mockRejectedValueOnce(new Error('bad json')).mockResolvedValue(undefined);
    const onSkipped = vi.fn();
    const r = new ExternalReloader({ reload, canReload: () => true, onSkipped, debounceMs: 10, cooldownMs: 0, onError });
    r.notify();
    await vi.advanceTimersByTimeAsync(10);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSkipped).toHaveBeenCalledTimes(1); // the user still learns files changed
    r.notify();
    await vi.advanceTimersByTimeAsync(10);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

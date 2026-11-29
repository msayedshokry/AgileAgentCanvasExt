// ─── Unit tests: reload after external file changes ─────────────────────────

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ExternalReloader } from './external-reload';

describe('ExternalReloader', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function setup(canReload = () => true) {
    const reload = vi.fn(async () => {});
    const r = new ExternalReloader({ reload, canReload, debounceMs: 1000, cooldownMs: 3000, now: () => Date.now() });
    return { r, reload };
  }

  it('reloads once after a burst of changes', async () => {
    const { r, reload } = setup();
    r.notify(); r.notify(); r.notify();
    await vi.advanceTimersByTimeAsync(1000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when something in memory is unsaved (or the setting is off)', async () => {
    const { r, reload } = setup(() => false);
    r.notify();
    await vi.advanceTimersByTimeAsync(1000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('ignores changes right after a reload (its own migration writes), then listens again', async () => {
    const { r, reload } = setup();
    r.notify();
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.notify()).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(r.notify()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('reports a failed reload and keeps working', async () => {
    const onError = vi.fn();
    const reload = vi.fn().mockRejectedValueOnce(new Error('bad json')).mockResolvedValue(undefined);
    const r = new ExternalReloader({ reload, canReload: () => true, debounceMs: 10, cooldownMs: 0, onError });
    r.notify();
    await vi.advanceTimersByTimeAsync(10);
    expect(onError).toHaveBeenCalledTimes(1);
    r.notify();
    await vi.advanceTimersByTimeAsync(10);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

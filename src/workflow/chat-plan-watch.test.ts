// Plans sent to Copilot Chat end like CLI plans: written, failed or deleted.
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { VisualPlan } from '../types/visual-plan';
import { CHAT_PLAN_TIMEOUT_ERROR, watchChatPlan, type WatchedPlans } from './chat-plan-watch';

const plan = (over: Partial<VisualPlan> = {}): VisualPlan => ({
  id: 'plan-1', title: 't', goal: 'g', status: 'generating', createdAt: 1, updatedAt: 1, sections: [], comments: [], ...over,
});

/** A plan store whose one plan the test changes. */
function fakePlans(initial: VisualPlan | undefined) {
  let current = initial;
  const listeners = new Set<() => void>();
  const plans: WatchedPlans = {
    get: () => current,
    onDidChange: (l) => { listeners.add(l); return { dispose: () => listeners.delete(l) }; },
  };
  const change = (next: VisualPlan | undefined) => { current = next; listeners.forEach((l) => l()); };
  return { plans, change, listening: () => listeners.size };
}

afterEach(() => vi.useRealTimers());

describe('watching a plan Copilot Chat is writing', () => {
  it('ends as written when its file arrives, once', () => {
    const store = fakePlans(plan());
    const onEnd = vi.fn();
    watchChatPlan({ planId: 'plan-1', plans: store.plans, onTimeout: vi.fn(), onEnd });
    store.change(plan({ updatedAt: 2 }));
    expect(onEnd).not.toHaveBeenCalled();
    const written = plan({ status: 'pending', sections: [{ id: 's' } as never] });
    store.change(written);
    store.change(written);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith('written', written);
    expect(store.listening()).toBe(0);
  });

  it('ends as deleted when the plan is deleted or retried', () => {
    const store = fakePlans(plan());
    const onEnd = vi.fn();
    watchChatPlan({ planId: 'plan-1', plans: store.plans, onTimeout: vi.fn(), onEnd });
    store.change(undefined);
    expect(onEnd).toHaveBeenCalledWith('deleted', undefined);
  });

  it('asks for the plan to be failed when the chat takes too long, then ends as failed', () => {
    vi.useFakeTimers();
    const store = fakePlans(plan());
    const onEnd = vi.fn();
    const onTimeout = vi.fn(() => store.change(plan({ status: 'failed', error: CHAT_PLAN_TIMEOUT_ERROR })));
    watchChatPlan({ planId: 'plan-1', plans: store.plans, timeoutMs: 1000, onTimeout, onEnd });
    vi.advanceTimersByTime(999);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledWith('failed', expect.objectContaining({ error: CHAT_PLAN_TIMEOUT_ERROR }));
  });

  it('does not time out a plan that already ended', () => {
    vi.useFakeTimers();
    const store = fakePlans(plan());
    const onTimeout = vi.fn();
    watchChatPlan({ planId: 'plan-1', plans: store.plans, timeoutMs: 1000, onTimeout, onEnd: vi.fn() });
    store.change(plan({ status: 'pending' }));
    vi.advanceTimersByTime(5000);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('says how long the chat had', () => {
    expect(CHAT_PLAN_TIMEOUT_ERROR).toContain('within 20 minutes');
  });
});

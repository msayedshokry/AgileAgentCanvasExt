// ─── Plans sent to Copilot Chat ──────────────────────────────────────────────
// With VS Code's model as the board's agent, a plan's prompt goes to Copilot
// Chat, which writes the plan file itself; nothing here runs or can stop it.
// The plan is watched instead: it ends when its file arrives, when it is
// deleted (or retried), or when the chat has not written it in time, so it
// gets a run-history entry and a reason like a plan written by a CLI agent.

import type { VisualPlan } from '../types/visual-plan';
import { PLAN_AGENT_TIMEOUT_MS } from './visual-plan-runner';

/** As long as a CLI agent gets. */
export const CHAT_PLAN_TIMEOUT_MS = PLAN_AGENT_TIMEOUT_MS;
export const CHAT_PLAN_TIMEOUT_ERROR =
  `Copilot Chat did not write this plan within ${CHAT_PLAN_TIMEOUT_MS / 60_000} minutes. Check the chat for what it said.`;

/** How a watched plan ended: written, failed (or timed out), or deleted. */
export type ChatPlanEnd = 'written' | 'failed' | 'deleted';

/** The part of the plan store the watch needs. */
export interface WatchedPlans {
  get(id: string): VisualPlan | undefined;
  onDidChange(listener: () => void): { dispose(): void };
}

export interface ChatPlanWatchOptions {
  readonly planId: string;
  readonly plans: WatchedPlans;
  readonly timeoutMs?: number;
  /** The chat took too long: mark the plan failed (which ends the watch). */
  readonly onTimeout: () => void;
  /** Called once, when the plan ends. */
  readonly onEnd: (end: ChatPlanEnd, plan: VisualPlan | undefined) => void;
}

/** Watch one plan until it ends. The returned dispose stops watching without calling onEnd. */
export function watchChatPlan(opts: ChatPlanWatchOptions): { dispose(): void } {
  let done = false;
  const stop = () => {
    done = true;
    clearTimeout(timer);
    subscription.dispose();
  };
  const check = () => {
    if (done) return;
    const plan = opts.plans.get(opts.planId);
    if (plan && plan.status === 'generating') return;
    stop();
    opts.onEnd(!plan ? 'deleted' : plan.status === 'failed' ? 'failed' : 'written', plan);
  };
  const subscription = opts.plans.onDidChange(check);
  const timer = setTimeout(() => { if (!done) opts.onTimeout(); }, opts.timeoutMs ?? CHAT_PLAN_TIMEOUT_MS);
  timer.unref?.();
  return { dispose: stop };
}

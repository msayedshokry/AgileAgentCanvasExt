// ─── Visual Plan agent runs ──────────────────────────────────────────────────
// A plan is written by the board's agent CLI (the agent chip), run in the
// background with the sandboxed posture in the workspace. Each run is kept by
// plan id so Delete and Retry can stop it instead of letting it spend tokens on
// a plan nobody will see.

import * as fs from 'fs';
import { failureDetail, runCli } from './harness/cli-ask';
import type { HarnessAdapter } from './harness/harness-adapters';
import { disposePromptFile, stagePromptFile } from './harness/prompt-staging';

/** Longer than a card step: the agent reads the repository before it writes. */
export const PLAN_AGENT_TIMEOUT_MS = 20 * 60_000;

export interface PlanAgentOptions {
  readonly planId: string;
  readonly adapter: HarnessAdapter;
  readonly binary: string;
  readonly prompt: string;
  /** The `<id>.plan.json` the agent is told to write. */
  readonly planFile: string;
  /** Where the agent runs (the workspace folder). */
  readonly workspaceDir: string;
  /** The output folder, where the prompt is staged. */
  readonly outputFolder: string;
  readonly timeoutMs?: number;
}

export type PlanAgentOutcome =
  | { readonly kind: 'written' }
  | { readonly kind: 'stopped' }
  | { readonly kind: 'failed'; readonly error: string };

const running = new Map<string, AbortController>();

/** True once the agent replaced the "generating" stub with a real plan. */
export function isPlanWritten(planFile: string): boolean {
  try {
    const plan = JSON.parse(fs.readFileSync(planFile, 'utf-8')) as { status?: unknown; sections?: unknown };
    return plan.status !== 'generating' || (Array.isArray(plan.sections) && plan.sections.length > 0);
  } catch {
    return false;
  }
}

/** Run the plan's agent to the end (or until stopped). Never throws. */
export async function runPlanAgent(opts: PlanAgentOptions): Promise<PlanAgentOutcome> {
  stopPlanAgent(opts.planId);
  const controller = new AbortController();
  running.set(opts.planId, controller);
  const timeoutMs = opts.timeoutMs ?? PLAN_AGENT_TIMEOUT_MS;
  let promptFile: string | undefined;
  try {
    promptFile = stagePromptFile(opts.outputFolder, 'plan', opts.planId, opts.prompt);
    const run = await runCli({
      adapter: opts.adapter, binary: opts.binary, promptFile, resultPath: opts.planFile,
      workspaceDir: opts.workspaceDir, timeoutMs, signal: controller.signal,
    });
    if (run.aborted) return { kind: 'stopped' };
    if (isPlanWritten(opts.planFile)) return { kind: 'written' };
    if (run.timedOut) return { kind: 'failed', error: `${opts.adapter.label} did not write the plan within ${Math.round(timeoutMs / 60_000)} minutes.` };
    const detail = failureDetail(run);
    return { kind: 'failed', error: `${opts.adapter.label} stopped without writing the plan${detail ? `: ${detail}` : '.'}` };
  } catch (err) {
    return { kind: 'failed', error: `${opts.adapter.label} could not be started: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    if (running.get(opts.planId) === controller) running.delete(opts.planId);
    disposePromptFile(promptFile);
  }
}

/** Stop the agent writing this plan. Returns false when none is running. */
export function stopPlanAgent(planId: string): boolean {
  const controller = running.get(planId);
  if (!controller) return false;
  running.delete(planId);
  controller.abort();
  return true;
}

export function isPlanAgentRunning(planId: string): boolean {
  return running.has(planId);
}

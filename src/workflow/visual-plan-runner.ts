// ─── Visual Plan agent runs ──────────────────────────────────────────────────
// A plan is written by the board's agent CLI (the agent chip), run in the
// background with the sandboxed posture in the workspace. Each run is kept by
// plan id so Delete and Retry can stop it instead of letting it spend tokens on
// a plan nobody will see. At most MAX_PLAN_RUNS run at once; the rest wait.
// What the agent prints is passed on as progress, so a slow plan can be told
// from a stuck one.

import * as fs from 'fs';
import { failureDetail, runCli, stripAnsi, type CliRun } from './harness/cli-ask';
import type { HarnessAdapter } from './harness/harness-adapters';
import { disposePromptFile, stagePromptFile } from './harness/prompt-staging';

/** Longer than a card step: the agent reads the repository before it writes. */
export const PLAN_AGENT_TIMEOUT_MS = 20 * 60_000;
/** Plans read the whole repository, so only a couple run at a time. */
export const MAX_PLAN_RUNS = 2;
/** Lines of the agent's output shown while it works. */
export const PROGRESS_LINES = 12;
const PROGRESS_THROTTLE_MS = 1_000;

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
  /** Called once the agent ran (not when it was stopped while waiting), to record the run. */
  readonly onFinished?: (info: { readonly run: CliRun; readonly outcome: PlanAgentOutcome; readonly startedAt: number; readonly promptChars: number }) => void;
}

export type PlanAgentOutcome =
  | { readonly kind: 'written' }
  | { readonly kind: 'stopped' }
  | { readonly kind: 'failed'; readonly error: string };

/** What a plan's views show while it is being written. */
export interface PlanProgress {
  readonly planId: string;
  /** Who is writing it: an agent's label, or "Copilot Chat". */
  readonly agent: string;
  readonly state: 'waiting' | 'running';
  /** Last lines the agent printed, without colour codes. */
  readonly lines: readonly string[];
  /** False when nothing here can stop it (a plan sent to Copilot Chat). */
  readonly stoppable: boolean;
}

type ProgressListener = (progress: PlanProgress) => void;

const running = new Map<string, AbortController>();
const progress = new Map<string, PlanProgress>();
const listeners = new Set<ProgressListener>();
const waiting: Array<() => void> = [];
let active = 0;

/** Listen for progress of every plan. Returns a function that stops listening. */
export function onPlanProgress(listener: ProgressListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The plan's latest progress, for a view that opens mid-run. */
export function getPlanProgress(planId: string): PlanProgress | undefined {
  return progress.get(planId);
}

/** Show progress for a plan (also used for plans sent to Copilot Chat). */
export function setPlanProgress(next: PlanProgress): void {
  progress.set(next.planId, next);
  for (const listener of listeners) {
    try { listener(next); } catch { /* a listener never stops the run */ }
  }
}

/** Forget a plan's progress once it was written, failed or deleted. */
export function clearPlanProgress(planId: string): void {
  progress.delete(planId);
}

/** The last `max` non-empty lines of `text`, without colour codes. */
export function tailLines(text: string, max = PROGRESS_LINES): string[] {
  return stripAnsi(text).split(/\r?\n|\r/).map((l) => l.trimEnd()).filter((l) => l.trim()).slice(-max).map((l) => l.slice(0, 300));
}

/** True once the agent replaced the "generating" stub with a real plan. */
export function isPlanWritten(planFile: string): boolean {
  try {
    const plan = JSON.parse(fs.readFileSync(planFile, 'utf-8')) as { status?: unknown; sections?: unknown };
    return plan.status !== 'generating' || (Array.isArray(plan.sections) && plan.sections.length > 0);
  } catch {
    return false;
  }
}

/** Wait for a free run slot; false when stopped while waiting. */
function acquireSlot(signal: AbortSignal): Promise<boolean> {
  if (active < MAX_PLAN_RUNS) {
    active++;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const take = () => {
      signal.removeEventListener('abort', onAbort);
      active++;
      resolve(true);
    };
    const onAbort = () => {
      const i = waiting.indexOf(take);
      if (i >= 0) waiting.splice(i, 1);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    waiting.push(take);
  });
}

function releaseSlot(): void {
  active--;
  waiting.shift()?.();
}

/** Run the plan's agent to the end (or until stopped). Never throws. */
export async function runPlanAgent(opts: PlanAgentOptions): Promise<PlanAgentOutcome> {
  stopPlanAgent(opts.planId);
  const controller = new AbortController();
  running.set(opts.planId, controller);
  const base = { planId: opts.planId, agent: opts.adapter.label, stoppable: true } as const;
  try {
    if (active >= MAX_PLAN_RUNS) setPlanProgress({ ...base, state: 'waiting', lines: [] });
    if (!(await acquireSlot(controller.signal))) return { kind: 'stopped' };
    try {
      return await runAgent(opts, controller.signal, base);
    } finally {
      releaseSlot();
    }
  } finally {
    if (running.get(opts.planId) === controller) running.delete(opts.planId);
    clearPlanProgress(opts.planId);
  }
}

async function runAgent(opts: PlanAgentOptions, signal: AbortSignal, base: Pick<PlanProgress, 'planId' | 'agent' | 'stoppable'>): Promise<PlanAgentOutcome> {
  const timeoutMs = opts.timeoutMs ?? PLAN_AGENT_TIMEOUT_MS;
  const startedAt = Date.now();
  let output = '';
  let lastSent = 0;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const send = () => { pending = undefined; lastSent = Date.now(); setPlanProgress({ ...base, state: 'running', lines: tailLines(output) }); };
  send();
  let promptFile: string | undefined;
  try {
    promptFile = stagePromptFile(opts.outputFolder, 'plan', opts.planId, opts.prompt);
    const run = await runCli({
      adapter: opts.adapter, binary: opts.binary, promptFile, resultPath: opts.planFile,
      workspaceDir: opts.workspaceDir, timeoutMs, signal,
      onOutput: (text) => {
        // Keep only the recent part: the view shows a tail, never the whole log.
        output = (output + text).slice(-20_000);
        if (pending) return;
        pending = setTimeout(send, Math.max(0, PROGRESS_THROTTLE_MS - (Date.now() - lastSent)));
      },
    });
    const outcome = outcomeOf(run, opts, timeoutMs);
    try { opts.onFinished?.({ run, outcome, startedAt, promptChars: opts.prompt.length }); } catch { /* recording never fails the run */ }
    return outcome;
  } catch (err) {
    return { kind: 'failed', error: `${opts.adapter.label} could not be started: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    if (pending) clearTimeout(pending);
    disposePromptFile(promptFile);
  }
}

function outcomeOf(run: CliRun, opts: PlanAgentOptions, timeoutMs: number): PlanAgentOutcome {
  if (run.aborted) return { kind: 'stopped' };
  if (isPlanWritten(opts.planFile)) return { kind: 'written' };
  if (run.timedOut) return { kind: 'failed', error: `${opts.adapter.label} did not write the plan within ${Math.round(timeoutMs / 60_000)} minutes.` };
  const detail = failureDetail(run);
  return { kind: 'failed', error: `${opts.adapter.label} stopped without writing the plan${detail ? `: ${detail}` : '.'}` };
}

/** Stop the agent writing this plan (or its place in the queue). Returns false when none is running. */
export function stopPlanAgent(planId: string): boolean {
  const controller = running.get(planId);
  if (!controller) return false;
  running.delete(planId);
  controller.abort();
  return true;
}

/**
 * Stop every plan agent, running or waiting, before this returns (the extension
 * is shutting down). Without it a CLI outlives VS Code on Windows and writes
 * its plan unrecorded. Returns how many were stopped.
 */
export function stopAllPlanAgents(): number {
  const ids = [...running.keys()];
  for (const id of ids) stopPlanAgent(id);
  return ids.length;
}

export function isPlanAgentRunning(planId: string): boolean {
  return running.has(planId);
}

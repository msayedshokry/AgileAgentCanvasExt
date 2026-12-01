// ─── Running one consult ─────────────────────────────────────────────────────
// The teammate answers once, on its own CLI (sandboxed, with the model the user
// gave it), in the card's own folder so it reads the current code. The folder
// is snapshotted first and anything the teammate changed is put back, so a
// consult can never edit the card's work. The run is recorded in history
// under the teammate's name and counted against the budget. The rules for who
// is asked and what it is told are in consult.ts.

import * as path from 'path';
import { changesSince, takeSnapshot, undoChanges } from '../../chat/turn-snapshot';
import type { CliAskInOptions, CliAskResult } from './cli-ask';
import type { HarnessAdapter } from './harness-adapters';
import type { OneOffRun } from './one-off-runs';
import type { TeamAgent } from './agent-team';
import { buildConsultPrompt, CONSULT_TIMEOUT_MS, CONSULT_WORKFLOW, parseConsultAnswer, type ConsultOutcome, type ConsultPromptInput } from './consult';

export interface ConsultGuard {
  /** Put back whatever changed since the guard was taken; the files restored, and those that could not be. */
  restore(): Promise<{ readonly restored: readonly string[]; readonly failed: readonly string[] }>;
}

/** The folder as it is now (git, or copies outside git); `restore` puts back what changed since. */
export async function snapshotGuard(dir: string, ignore: (file: string) => boolean): Promise<ConsultGuard | undefined> {
  const snap = await takeSnapshot(dir);
  if (!snap || snap.listOnly) return undefined;
  return {
    async restore() {
      const changes = (await changesSince(snap)).filter((c) => !ignore(c.file));
      if (changes.length === 0) return { restored: [], failed: [] };
      const { failed, changedSince } = await undoChanges(snap, changes);
      const notBack = [...failed, ...changedSince];
      return { restored: changes.map((c) => c.file).filter((f) => !notBack.includes(f)), failed: notBack };
    },
  };
}

export interface ConsultRunnerDeps {
  /** The teammate's installed CLI, or why it cannot answer. */
  readonly resolveCli: (agent: TeamAgent) => Promise<{ readonly adapter: HarnessAdapter; readonly binary: string } | { readonly error: string }>;
  readonly ask: (opts: CliAskInOptions) => Promise<CliAskResult>;
  /** Snapshot the folder (leaving out `ignore`d files); undefined when it cannot be done. */
  readonly guard: (dir: string, ignore: (file: string) => boolean) => Promise<ConsultGuard | undefined>;
  readonly record: (run: OneOffRun) => void;
  /** Why no run may start now (the budget is spent), or undefined. */
  readonly budgetBlock: (cardId: string) => string | undefined;
  readonly now?: () => number;
}

export interface ConsultRun extends ConsultPromptInput {
  /** The card's folder: its worktree, or the checkout. */
  readonly cwd: string;
  /** Inside the sandbox's writable area: the prompt and answer files go here. */
  readonly answerDir: string;
  /**
   * The board's own folder (the output folder, which holds answerDir). The
   * board keeps saving there while the teammate works (notes, history, other
   * cards), so it is never put back. Defaults to answerDir.
   */
  readonly boardDir?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export type ConsultRunResult =
  | { readonly ok: true; readonly outcome: ConsultOutcome; readonly restored: readonly string[] }
  | { readonly ok: false; readonly error: string; readonly restored: readonly string[] };

/** Ask the teammate once. Never throws. */
export async function runConsult(deps: ConsultRunnerDeps, req: ConsultRun): Promise<ConsultRunResult> {
  const { agent, card } = req;
  const overBudget = deps.budgetBlock(card.id);
  if (overBudget) return { ok: false, error: overBudget, restored: [] };
  const cli = await deps.resolveCli(agent);
  if ('error' in cli) return { ok: false, error: cli.error, restored: [] };

  // The board's folder is the board's, not the card's work: never "restored".
  const boardRel = path.relative(req.cwd, req.boardDir ?? req.answerDir).replace(/\\/g, '/');
  const inBoardDir = (file: string) => !boardRel.startsWith('..') && !path.isAbsolute(boardRel) && (file === boardRel || file.startsWith(`${boardRel}/`));
  const guard = await deps.guard(req.cwd, inBoardDir);
  if (!guard) return { ok: false, error: `the card's folder could not be snapshotted, so ${agent.name} was not let in`, restored: [] };

  const now = deps.now ?? Date.now;
  const startedAt = now();
  const model = agent.harness === cli.adapter.id ? agent.model : undefined;
  const answer = await deps.ask({
    adapter: cli.adapter, binary: cli.binary, prompt: buildConsultPrompt(req), workspaceDir: req.cwd, answerDir: req.answerDir,
    timeoutMs: req.timeoutMs ?? CONSULT_TIMEOUT_MS, signal: req.signal, ...(model ? { model } : {}),
    onFinished: ({ run, workspaceDir, promptChars }) => deps.record({
      workflowId: CONSULT_WORKFLOW, artifactId: card.id, runId: `${CONSULT_WORKFLOW}-${card.id}-${startedAt}`, harness: cli.adapter.id,
      agent: agent.name, ...(model ? { model } : {}), cwd: workspaceDir, startedAt, finishedAt: now(),
      verdict: run.aborted ? 'ABORTED' : run.code === 0 ? 'COMPLETED' : 'FAILED',
      summary: `${req.from} asked: ${req.question.slice(0, 200)}`, promptChars, outputChars: run.stdout.length + run.stderr.length,
    }),
  });
  let restored: readonly string[] = [];
  try {
    const put = await guard.restore();
    restored = put.restored;
    if (put.failed.length) return { ok: false, error: `${agent.name} changed files that could not be put back: ${put.failed.join(', ')}`, restored };
  } catch (err) {
    return { ok: false, error: `${agent.name}'s changes could not be checked: ${err instanceof Error ? err.message : String(err)}`, restored };
  }
  if (!answer.ok) return { ok: false, error: answer.error, restored };
  const outcome = parseConsultAnswer(answer.text);
  return outcome ? { ok: true, outcome, restored } : { ok: false, error: `${agent.name} gave an empty answer`, restored };
}

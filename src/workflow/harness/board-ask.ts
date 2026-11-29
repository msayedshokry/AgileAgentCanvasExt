// ─── One answer from the board's agent ───────────────────────────────────────
// Features that need one model answer (Build with AI, graphify's semantic step,
// /convert-to-json) ask the agent the board runs, its agent chip: a CLI such
// as Claude Code or Codex answers with the user's own sign-in (a subscription
// needs no API key), in a sandboxed temporary folder. When the chip is VS
// Code's model, or no agent is installed, the extension's selected model
// answers (Copilot, or an API provider). Either way the run is recorded in
// run history and its cost against the budget.

import * as vscode from 'vscode';
import { resolveBoardHarness } from './board-harness';
import { askCli } from './cli-ask';
import { budgetBlockReason, recordOneOffRun, type OneOffWorkflow } from './one-off-runs';
import { createHeadlessStream } from './headless-lm-run';
import { selectModel, streamChatResponse } from '../../chat/ai-provider';
import { getOutputFolder } from '../kanban-verdict';
import { errMsg } from '../../utils/error';

export const NO_MODEL_ERROR =
  "No agent or AI model is available. Pick an installed agent in the board's agent chip, sign in to GitHub Copilot, or set an AI provider in the extension settings.";

export type BoardAnswer =
  | { readonly ok: true; readonly text: string; readonly via: string }
  | { readonly ok: false; readonly error: string };

export interface BoardAskOptions {
  /** What the run is recorded under (history and per-workflow cost). */
  readonly workflowId: OneOffWorkflow;
  readonly signal?: AbortSignal;
  /** For a CLI: how long it may take (its default is a few minutes). */
  readonly timeoutMs?: number;
  /** For a model: hold the answer to this artifact type's schema. */
  readonly artifactType?: string;
}

/** Ask once. Never throws; a stopped ask, or a spent budget, is an error result. */
export async function askBoardModel(prompt: string, opts: BoardAskOptions): Promise<BoardAnswer> {
  // Like a card run, nothing starts once the daily budget is spent.
  const overBudget = budgetBlockReason(opts.workflowId);
  if (overBudget) return { ok: false, error: overBudget };
  const resolved = await resolveBoardHarness();
  if (resolved.kind !== 'cli') return askSelectedModel(prompt, opts);
  const { adapter } = resolved;
  const startedAt = Date.now();
  const answer = await askCli({
    adapter, binary: resolved.binary, prompt, signal: opts.signal, timeoutMs: opts.timeoutMs,
    // Counted like a card run: run history and the budget.
    onFinished: ({ run, workspaceDir, promptChars }) => recordOneOffRun(getOutputFolder(), {
      workflowId: opts.workflowId, artifactId: opts.workflowId, runId: `${opts.workflowId}-${startedAt}`, harness: adapter.id, cwd: workspaceDir,
      startedAt, finishedAt: Date.now(), verdict: run.aborted ? 'ABORTED' : run.code === 0 ? 'COMPLETED' : 'FAILED',
      promptChars, outputChars: run.stdout.length + run.stderr.length,
    }),
  });
  return answer.ok ? { ...answer, via: adapter.label } : answer;
}

/** The extension's selected model (VS Code's, or the configured API provider). */
async function askSelectedModel(prompt: string, opts: BoardAskOptions): Promise<BoardAnswer> {
  const model = await selectModel();
  if (!model) return { ok: false, error: NO_MODEL_ERROR };
  const cancel = new vscode.CancellationTokenSource();
  const onAbort = () => cancel.cancel();
  opts.signal?.addEventListener('abort', onAbort);
  const startedAt = Date.now();
  // In run history like a CLI run; streamChatResponse records the cost itself, under this workflow.
  const record = (verdict: 'COMPLETED' | 'FAILED' | 'ABORTED', outputChars: number, summary?: string) => recordOneOffRun(getOutputFolder(), {
    workflowId: opts.workflowId, artifactId: opts.workflowId, runId: `${opts.workflowId}-${startedAt}`, harness: 'vscode-lm', cwd: '',
    startedAt, finishedAt: Date.now(), verdict, summary, promptChars: prompt.length, outputChars, costRecorded: true,
  });
  try {
    const { stream } = createHeadlessStream();
    const raw = await streamChatResponse(model, [{ role: 'user', content: prompt }], stream, cancel.token, {
      artifactId: opts.workflowId, workflow: opts.workflowId,
      ...(opts.artifactType ? { activeArtifactType: opts.artifactType, forceStructuredOutput: true } : {}),
    });
    if (opts.signal?.aborted) {
      record('ABORTED', 0);
      return { ok: false, error: 'Stopped.' };
    }
    const text = String(raw ?? '');
    record('COMPLETED', text.length);
    return { ok: true, text, via: model.label ?? 'your AI model' };
  } catch (err) {
    record(opts.signal?.aborted ? 'ABORTED' : 'FAILED', 0, errMsg(err));
    return { ok: false, error: `The AI model failed: ${errMsg(err)}` };
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    cancel.dispose();
  }
}

/** An AbortSignal that follows a VS Code cancellation token. */
export function signalFor(token: vscode.CancellationToken): { readonly signal: AbortSignal; dispose(): void } {
  const controller = new AbortController();
  if (token.isCancellationRequested) controller.abort();
  const subscription = token.onCancellationRequested(() => controller.abort());
  return { signal: controller.signal, dispose: () => subscription.dispose() };
}

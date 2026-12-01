// ─── Runs outside a card: plans and Build with AI ────────────────────────────
// They spend tokens like card runs, so they count the same way: an entry in the
// run history (Show Agent Run History, per-agent usage) and a cost against the
// budget, measured from the CLI's own logs where it keeps them (Claude Code,
// Codex), estimated from the prompt and output size otherwise.

import { costTracker } from '../../chat/cost-tracker';
import { budgetEnforcer } from '../budget-enforcer';
import { createLogger } from '../../utils/logger';
import { errMsg } from '../../utils/error';
import { readCliUsage } from './cli-usage';
import { appendRunHistory } from './run-history';

const logger = createLogger('one-off-runs');

import type { OneOffWorkflow } from './one-off-workflows';
import type { CONSULT_WORKFLOW } from './consult';

// Workflow ids these runs are recorded under (history and per-workflow cost).
export {
  PLAN_WORKFLOW, DRAFT_WORKFLOW, GRAPHIFY_WORKFLOW, CONVERT_WORKFLOW, GOAL_WORKFLOW, STORY_FIELDS_WORKFLOW, CHAT_WORKFLOW, type OneOffWorkflow,
} from './one-off-workflows';

/** Card-run verdict words, so history and its viewer read these runs the same way. */
export type OneOffVerdict = 'COMPLETED' | 'FAILED' | 'ABORTED';

export interface OneOffRun {
  /** A one-off workflow, or `consult` (recorded against the card it was about). */
  readonly workflowId: OneOffWorkflow | typeof CONSULT_WORKFLOW;
  /** The team agent that ran it (a consult's teammate), for per-agent usage. */
  readonly agent?: string;
  readonly model?: string;
  /** The plan id, or the draft's id. */
  readonly artifactId: string;
  readonly runId: string;
  /** Harness id (`claude`, `codex`, …). */
  readonly harness: string;
  /** Folder the CLI ran in: where its logs are found. */
  readonly cwd: string;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly verdict: OneOffVerdict;
  readonly summary?: string;
  /** For the estimate when the CLI keeps no usage log. */
  readonly promptChars: number;
  readonly outputChars: number;
  /** The cost was already recorded (VS Code's model records its own); history only. */
  readonly costRecorded?: boolean;
}

/** Record the run in history and its cost against the budget. Never throws. */
export function recordOneOffRun(outputFolder: string, run: OneOffRun): void {
  const usage = run.costRecorded ? undefined : readCliUsage(run.harness, run.cwd, run.startedAt);
  try {
    appendRunHistory(outputFolder, {
      runId: run.runId, artifactId: run.artifactId, workflowId: run.workflowId, harness: run.harness,
      ...(run.agent ? { agent: run.agent } : {}), ...(run.model ? { model: run.model } : {}),
      verdict: run.verdict, summary: run.summary, startedAt: run.startedAt, finishedAt: run.finishedAt,
      ...(usage ? { usage: { input: usage.inputTokens, output: usage.outputTokens, cacheRead: usage.cacheReadTokens, cacheWrite: usage.cacheCreationTokens } } : {}),
    });
  } catch (err) {
    logger.warn(`Could not record ${run.workflowId} run in history: ${errMsg(err)}`);
  }
  if (run.costRecorded) return;
  try {
    if (usage) {
      costTracker.record(run.runId, usage.model, {
        inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens, cacheCreationTokens: usage.cacheCreationTokens,
      }, run.artifactId, 'api', run.workflowId);
    } else {
      costTracker.record(run.runId, `terminal-${run.harness}`, {
        inputTokens: Math.ceil(run.promptChars / 4), outputTokens: Math.ceil(run.outputChars / 4),
      }, run.artifactId, 'estimate', run.workflowId);
    }
  } catch (err) {
    logger.warn(`Could not record ${run.workflowId} cost: ${errMsg(err)}`);
  }
}

/** Why a new plan or draft may not start: the daily budget is spent. */
export function budgetBlockReason(artifactId: string): string | undefined {
  if (budgetEnforcer.canStart(artifactId)) return undefined;
  return budgetEnforcer.getStatus(artifactId).bannerMessage
    ?? 'The agent budget is spent. Raise it in the settings or wait until tomorrow.';
}

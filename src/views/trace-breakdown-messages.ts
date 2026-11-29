// ─── Trace Breakdown messages ────────────────────────────────────────────────
// Per-workflow tool-call counts for the most recent board run (audit gap #20/#42).

import * as vscode from 'vscode';
import { ArtifactStore } from '../state/artifact-store';
import { getTraceRecorder } from '../trace/trace-recorder';
import { errMsg } from '../utils/error';
import type { TraceBreakdownRow, TraceBreakdownMessage } from '../types/trace-breakdown';
import { UNTAGGED_BUCKET } from '../types/trace-breakdown';
import { createLogger } from '../utils/logger';

const logger = createLogger('trace-breakdown-messages');

// =============================================================================
// Trace Breakdown (Audit follow-up to gap #20/#42)
// =============================================================================
//
// Mirror of `TraceBreakdownMessage` / `TraceBreakdownRow` in
// webview-ui/src/types.ts. Defined locally here (not imported) because the
// extension and webview-ui are separate TS projects with independent
// tsconfigs — the wire format is the structural identity, and any drift
// will be caught by the consumer's structural check on receipt.

/**
 * Compute the trace breakdown for the most recent Kanban autonomous-loop
 * run window.
 *
 * A "run" is a `(started X, completed X | abandoned | error)` pair detected
 * from `lane-transition` agent decisions — same heuristic as
 * `TraceRecorder.scanInterruptedSessions` so what the panel shows matches
 * what the extension considers an active-or-just-finished run. Includes
 * `flushAll()` before searching because `searchTraces` only reads from
 * disk; without a flush the panel would lag up to 2s behind active tool
 * calls during the run window.
 *
 * Exported as a testing seam so unit tests in
 * `agentic-kanban-message-handler.test.ts` can drive it directly with
 * mocked `TraceRecorder` dependencies. Production code calls it through
 * the `case 'getTraceBreakdown':` IPC handler below.
 */
export async function computeTraceBreakdownForMostRecentRun(): Promise<TraceBreakdownMessage> {
  const trace = getTraceRecorder();

  // Force in-flight buffered entries to disk so the search is current.
  // Cheap (writes a buffered blob) and necessary — searchTraces does not
  // consult the in-memory buffer.
  await trace.flushAll();

  // Pull decisions emitted by the lane-transition agent. Same sentinel
  // shape used by `TraceRecorder.scanInterruptedSessions`
  // (src/trace/trace-recorder.ts:373-379): `data.decision` starts with
  // `started ` for run-start and `completed ` (or `abandoned`, or `type:
  // 'error'` for a transition error) for run-end.
  const decisions = await trace.searchTraces({
    agent: 'lane-transition',
    type: 'decision',
    limit: 1000,
  });
  decisions.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  // Walk chronologically: (started X) → next terminal-style entry closes
  // the run. Most recent pair wins; an un-terminated `started` becomes a
  // still-running run with `endedAt: null` and `isRunning: true`.
  let startInfo: { time: string; workflow: string } | null = null;
  let lastWindow: { startedAt: string; endedAt: string | null; workflow: string; isRunning: boolean } | null = null;
  for (const d of decisions) {
    const decision: string = d.data?.decision ?? '';
    if (decision.startsWith('started ')) {
      startInfo = { time: d.timestamp, workflow: decision.slice('started '.length) };
      continue;
    }
    const isTerminalMark =
      decision.startsWith('completed ') || decision === 'abandoned' || d.type === 'error';
    if (startInfo && isTerminalMark) {
      lastWindow = {
        startedAt: startInfo.time,
        endedAt: d.timestamp,
        workflow: startInfo.workflow,
        isRunning: false,
      };
      startInfo = null;
    }
  }
  if (startInfo) {
    // No matching terminal marker → run is still in progress.
    lastWindow = {
      startedAt: startInfo.time,
      endedAt: null,
      workflow: startInfo.workflow,
      isRunning: true,
    };
  }

  if (!lastWindow) {
    return {
      type: 'traceBreakdownResponse',
      workflowName: '',
      startedAt: '',
      endedAt: null,
      isRunning: false,
      totalEntries: 0,
      totalToolCalls: 0,
      totalErrors: 0,
      perWorkflow: [],
    };
  }

  // Pull every entry in the window. Use a generous limit and trim by
  // terminal time so we don't include post-run noise.
  const allInWindow = await trace.searchTraces({
    since: new Date(lastWindow.startedAt),
    limit: 5000,
  });
  const endMs = lastWindow.endedAt ? Date.parse(lastWindow.endedAt) : Date.now();
  const filtered = allInWindow.filter(e => Date.parse(e.timestamp) <= endMs);

  // Group by `entry.workflowName` (top-level field). Pre-audit entries                // show under `UNTAGGED_BUCKET` — same convention as the underlying helper
  // semantics: no workflow name → not part of a named workflow.
  const buckets = new Map<string, { toolCalls: number; errors: number; tools: Set<string>; total: number }>();
  for (const e of filtered) {                const key = e.workflowName ?? UNTAGGED_BUCKET;
    const bucket = buckets.get(key) ?? {
      toolCalls: 0,
      errors: 0,
      tools: new Set<string>(),
      total: 0,
    };
    if (e.type === 'tool_call') bucket.toolCalls += 1;
    if (e.type === 'error') bucket.errors += 1;
    const toolName = e.data?.toolName;
    if (typeof toolName === 'string') bucket.tools.add(toolName);
    bucket.total += 1;
    buckets.set(key, bucket);
  }
  const perWorkflow: TraceBreakdownRow[] = Array.from(buckets.entries())
    .map(([workflow, b]) => ({
      workflow,
      toolCallCount: b.toolCalls,
      errorCount: b.errors,
      distinctTools: Array.from(b.tools).sort(),
      totalEntries: b.total,
    }))
    .sort((a, b) => b.toolCallCount - a.toolCallCount);

  return {
    type: 'traceBreakdownResponse',
    workflowName: lastWindow.workflow,
    startedAt: lastWindow.startedAt,
    endedAt: lastWindow.endedAt,
    isRunning: lastWindow.isRunning,
    totalEntries: filtered.length,
    totalToolCalls: filtered.filter(e => e.type === 'tool_call').length,
    totalErrors: filtered.filter(e => e.type === 'error').length,
    perWorkflow,
  };
}

export async function handleTraceBreakdownMessage(
  message: { type: string; [key: string]: unknown },
  store: ArtifactStore,
  webview?: vscode.Webview,
): Promise<boolean> {
  switch (message.type) {
    /**
     * Audit follow-up to gap #20/#42 — return a per-workflow aggregation of
     * tool-call entries from the most recent Kanban autonomous-loop run
     * window, so the webview can render a "Trace" panel that answers
     * "what workflows ran during the kanban loop, and how many tool calls
     * did each one make?".
     */
    case 'getTraceBreakdown': {
      if (webview) {
        try {
          const breakdown = await computeTraceBreakdownForMostRecentRun();
          webview.postMessage(breakdown);
        } catch (error) {
          logger.warn(`[AgenticKanban] computeTraceBreakdownForMostRecentRun failed: ${errMsg(error)}`);
          // Surface an empty breakdown rather than failing the IPC — the
          // panel renders its own empty-state hint when perWorkflow is [].
          webview.postMessage({
            type: 'traceBreakdownResponse',
            workflowName: '',
            startedAt: '',
            endedAt: null,
            isRunning: false,
            totalEntries: 0,
            totalToolCalls: 0,
            totalErrors: 0,
            perWorkflow: [],
          });
        }
      }
      return true;
    }

    default:
      return false;
  }
}

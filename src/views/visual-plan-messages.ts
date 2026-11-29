// ─── Visual Plan messages ─────────────────────────────────────────────────────
// Plan IPC from the canvas, the board and the plan tab: generate (through the
// board's agent), retry, delete, progress, comments, answers and approval.

import * as vscode from 'vscode';
import { ArtifactStore } from '../state/artifact-store';
import { buildArtifacts } from '../canvas/artifact-transformer';
import { visualPlanService } from '../workflow/visual-plan-service';
import { getOutputFolder } from '../workflow/kanban-verdict';
import { visualPlanStore } from '../state/visual-plan-store';
import { openChatWithResult } from '../commands/chat-bridge';
import { agentRunBlockReason, resolveBoardHarness } from '../workflow/harness/board-harness';
import { clearPlanProgress, getPlanProgress, onPlanProgress, runPlanAgent, setPlanProgress, stopPlanAgent } from '../workflow/visual-plan-runner';
import { budgetBlockReason, PLAN_WORKFLOW, recordOneOffRun } from '../workflow/harness/one-off-runs';
import { CHAT_PLAN_TIMEOUT_ERROR, watchChatPlan } from '../workflow/chat-plan-watch';
import { isVisualPlanEnabled, VISUAL_PLAN_DISABLED_MESSAGE } from '../utils/visual-plan-config';
import type { VisualPlan, VisualPlanGenerateRequest } from '../types/visual-plan';
import { errMsg } from '../utils/error';
import { createLogger } from '../utils/logger';

const logger = createLogger('visual-plan-messages');

/**
 * Build the prompt sent to the selected agent for terminal-based plan
 * generation. The agent is told to WRITE the finished plan as JSON to an exact
 * file path (not print it), so the store's plans-dir watcher can ingest it and
 * render the structured card.
 */
function buildVisualPlanTerminalPrompt(plan: VisualPlan, filePath: string, sourceTitle?: string): string {
  return [
    'You are generating a Visual Plan — a structured, reviewable implementation plan.',
    sourceTitle ? `Scope: changes for "${sourceTitle}".` : '',
    `Goal: ${plan.goal}`,
    '',
    'Ground the plan in the actual repository (real files, symbols, schemas).',
    'When finished, WRITE the plan as a SINGLE JSON object to this exact file path',
    '(create/overwrite it — do NOT print the JSON in chat):',
    `  ${filePath}`,
    '',
    'The JSON MUST have this shape:',
    '{',
    `  "id": ${JSON.stringify(plan.id)},`,
    '  "title": string,',
    `  "goal": ${JSON.stringify(plan.goal)},`,
    '  "status": "pending",',
    `  "createdAt": ${plan.createdAt},`,
    '  "updatedAt": <current epoch ms>,',
    ...(plan.sourceArtifactId ? [`  "sourceArtifactId": ${JSON.stringify(plan.sourceArtifactId)},`] : []),
    '  "targets": string[]  (artifact ids this plan affects, optional),',
    '  "comments": [],',
    '  "sections": PlanSection[]',
    '}',
    '',
    'Each PlanSection has a unique string "id" and a "kind". Supported kinds:',
    '- { "kind": "overview", "markdown": string, "risk"?: "low"|"medium"|"high", "groundedFiles"?: string[] }',
    '- { "kind": "fileMap", "entries": [{ "path": string, "change": "add"|"modify"|"delete"|"rename", "note"?: string }] }',
    '- { "kind": "diagram", "diagram": { "id": string, "title"?: string, "nodes"?: [{ "id": string, "label": string }], "edges"?: [{ "from": string, "to": string, "label"?: string }] } }',
    '- { "kind": "apiSpec", "entries": [{ "method": string, "path": string, "summary"?: string, "responses"?: [{ "code": string, "description": string }] }] }',
    '- { "kind": "schemaMap", "entities": [{ "name": string, "fields"?: [{ "name": string, "type": string, "required"?: boolean }] }] }',
    '- { "kind": "openQuestions", "questions": [{ "id": string, "question": string }] }',
    '- { "kind": "tasks", "tasks": [{ "id": string, "title": string, "description"?: string, "priority"?: string }] }',
    '',
    'Include at minimum an "overview", a "fileMap", and a "tasks" section. Write valid JSON only to that file.',
  ].filter(Boolean).join('\n');
}

/** Mark a plan that was never written as failed, saying why (unless it was deleted). */
async function failPlan(planId: string, error: string, webview?: vscode.Webview): Promise<void> {
  clearPlanProgress(planId);
  const current = visualPlanStore.get(planId);
  if (!current || current.status !== 'generating') return;
  await visualPlanStore.save({ ...current, status: 'failed', error, updatedAt: Date.now() });
  webview?.postMessage({ type: 'visualPlan:error', error });
}

// ── Plan progress ── every view showing a plan being written asks to watch it
// (visualPlan:watchProgress) and then gets each update.
const progressHosts = new Set<vscode.Webview>();
onPlanProgress((progress) => {
  for (const host of progressHosts) {
    Promise.resolve(host.postMessage({ type: 'visualPlan:progress', progress })).catch(() => progressHosts.delete(host));
  }
});

/** Record a plan's agent run in run history and against the budget. */
function recordPlanRun(planId: string, harness: string, cwd: string, info: { run: { stdout: string; stderr: string }; outcome: { kind: string; error?: string }; startedAt: number; promptChars: number }): void {
  const verdict = info.outcome.kind === 'written' ? 'COMPLETED' : info.outcome.kind === 'stopped' ? 'ABORTED' : 'FAILED';
  recordOneOffRun(getOutputFolder(), {
    workflowId: PLAN_WORKFLOW, artifactId: planId, runId: `${planId}-${info.startedAt}`, harness, cwd,
    startedAt: info.startedAt, finishedAt: Date.now(), verdict, summary: info.outcome.error,
    promptChars: info.promptChars, outputChars: info.run.stdout.length + info.run.stderr.length,
  });
}

/**
 * A plan sent to Copilot Chat: watched until its file arrives, it is deleted,
 * or the chat runs out of time (then it fails, saying so). Each end is a
 * run-history entry with an estimated cost, like a CLI plan.
 */
function watchChatPlanRun(planId: string, promptChars: number, webview?: vscode.Webview): void {
  const startedAt = Date.now();
  watchChatPlan({
    planId,
    plans: visualPlanStore,
    onTimeout: () => void failPlan(planId, CHAT_PLAN_TIMEOUT_ERROR, webview),
    onEnd: (end, plan) => {
      clearPlanProgress(planId);
      recordOneOffRun(getOutputFolder(), {
        workflowId: PLAN_WORKFLOW, artifactId: planId, runId: `${planId}-${startedAt}`, harness: 'copilot-chat', cwd: '',
        startedAt, finishedAt: Date.now(), verdict: end === 'written' ? 'COMPLETED' : end === 'deleted' ? 'ABORTED' : 'FAILED',
        summary: end === 'failed' ? plan?.error : undefined, promptChars,
        outputChars: end === 'written' ? JSON.stringify(plan?.sections ?? []).length : 0,
      });
      logger.info(`[AgenticKanban] plan ${planId} in Copilot Chat ${end}`);
    },
  });
}

/**
 * Start a plan through the board's agent (the agent chip), like cards and
 * Build with AI. A CLI agent runs in the background and can be stopped by
 * Delete or Retry; VS Code's model gets the prompt in Copilot Chat. A
 * 'generating' stub is saved so a card appears at once; the agent writes the
 * finished JSON to a known path, which the plans-dir watcher ingests. Errors
 * are posted to the webview, never thrown.
 */
async function startPlanGeneration(request: VisualPlanGenerateRequest, store: ArtifactStore, webview?: vscode.Webview): Promise<void> {
  try {
    const sourceTitle = request.sourceArtifactId
      ? store.findArtifactById(request.sourceArtifactId)?.artifact?.title
      : undefined;
    const plan = await visualPlanService.createPendingPlan({
      goal: request.goal,
      sourceArtifactId: request.sourceArtifactId,
      context: request.context as never,
    });
    const filePath = visualPlanStore.planFilePath(plan.id);
    if (!filePath) throw new Error('Open a workspace folder to generate a Visual Plan.');
    webview?.postMessage({ type: 'visualPlan:generating', planId: plan.id, goal: request.goal });

    const prompt = buildVisualPlanTerminalPrompt(plan, filePath, sourceTitle);
    const harness = await resolveBoardHarness();
    if (harness.kind === 'none') {
      await failPlan(plan.id, harness.message, webview);
      return;
    }
    const overBudget = budgetBlockReason(plan.id);
    if (overBudget) {
      await failPlan(plan.id, overBudget, webview);
      return;
    }
    if (harness.kind === 'lm') {
      const chatResult = await openChatWithResult({ provider: 'copilot', query: prompt });
      // If the prompt landed on the clipboard (no model configured, etc.),
      // say so rather than leaving a silent spinner.
      if (!chatResult.ok && chatResult.message) await failPlan(plan.id, chatResult.message, webview);
      else {
        // Nothing here can stop a chat; the plan's views say so.
        setPlanProgress({ planId: plan.id, agent: 'Copilot Chat', state: 'running', lines: [], stoppable: false });
        watchChatPlanRun(plan.id, prompt.length, webview);
      }
      return;
    }
    const blocked = agentRunBlockReason();
    const workspaceDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (blocked || !workspaceDir) {
      await failPlan(plan.id, blocked ?? 'Open a workspace folder to generate a Visual Plan.', webview);
      return;
    }
    // In the background: the plan's card shows progress, and Delete/Retry stop it.
    void runPlanAgent({
      planId: plan.id, adapter: harness.adapter, binary: harness.binary, prompt,
      planFile: filePath, workspaceDir, outputFolder: getOutputFolder(),
      onFinished: (info) => recordPlanRun(plan.id, harness.adapter.id, workspaceDir, info),
    }).then(async (outcome) => {
      if (outcome.kind === 'failed') await failPlan(plan.id, outcome.error, webview);
      logger.info(`[AgenticKanban] plan ${plan.id} agent ${outcome.kind}`);
    });
  } catch (error) {
    logger.warn(`[AgenticKanban] plan generation failed: ${errMsg(error)}`);
    webview?.postMessage({ type: 'visualPlan:error', error: errMsg(error) });
  }
}


/** The fields Visual Plan messages carry, type-checked; a field of the wrong type is treated as absent. */
interface VisualPlanInbound {
  planId: string;
  sourceArtifactId?: string;
  goal?: string;
  text?: string;
  context?: string;
  comment?: { sectionId?: string; body?: string };
  taskIds: string[];
  comments: { sectionId: string; body: string }[];
}

const optionalString = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function readVisualPlanMessage(message: { [key: string]: unknown }): VisualPlanInbound {
  const comment = isRecord(message.comment)
    ? { sectionId: optionalString(message.comment.sectionId), body: optionalString(message.comment.body) }
    : undefined;
  const comments = Array.isArray(message.comments)
    ? message.comments.filter(isRecord).map(c => ({ sectionId: String(c.sectionId ?? ''), body: String(c.body ?? '') }))
    : [];
  return {
    planId: optionalString(message.planId) ?? '',
    sourceArtifactId: optionalString(message.sourceArtifactId),
    goal: optionalString(message.goal),
    text: optionalString(message.text),
    context: optionalString(message.context),
    comment,
    taskIds: Array.isArray(message.taskIds) ? message.taskIds.filter((t): t is string => typeof t === 'string') : [],
    comments,
  };
}

export async function handleVisualPlanMessage(
  message: { type: string; [key: string]: unknown },
  store: ArtifactStore,
  webview?: vscode.Webview,
): Promise<boolean> {
  const m = readVisualPlanMessage(message);
  switch (message.type) {
    // ── Visual Plan IPC ────────────────────────────────────────────────────

    case 'visualPlan:generate': {
      // Check if the Visual Plan feature is enabled
      if (!isVisualPlanEnabled()) {
        if (webview) {
          webview.postMessage({
            type: 'visualPlan:error',
            error: VISUAL_PLAN_DISABLED_MESSAGE,
          });
        }
        return true;
      }
      const sourceTitle = m.sourceArtifactId
        ? store.findArtifactById(m.sourceArtifactId)?.artifact?.title
        : undefined;
      let goal = (m.goal ?? m.text ?? '').trim();
      if (!goal) {
        // No goal supplied (e.g. the canvas/kanban "Plan" button posts
        // goal:'') — prompt natively rather than generating an empty,
        // meaningless plan. Pre-contextualize when scoped to an artifact.
        const entered = await vscode.window.showInputBox({
          title: 'Generate Visual Plan',
          prompt: sourceTitle
            ? `Describe the change to plan for "${sourceTitle}"`
            : 'Describe what you want to plan',
          placeHolder: 'e.g. Add OAuth login with GitHub',
          ignoreFocusOut: true,
        });
        goal = (entered ?? '').trim();
        if (!goal) return true; // user cancelled the prompt — no-op
      }
      await startPlanGeneration({ goal, sourceArtifactId: m.sourceArtifactId, context: m.context }, store, webview);
      return true;
    }

    // A plan whose agent never wrote it: start it again with the same goal,
    // replacing the old card.
    case 'visualPlan:retry': {
      const old = visualPlanService.get(m.planId);
      if (!old) {
        webview?.postMessage({ type: 'visualPlan:error', error: `Plan not found: ${m.planId}` });
        return true;
      }
      if (!isVisualPlanEnabled()) {
        webview?.postMessage({ type: 'visualPlan:error', error: VISUAL_PLAN_DISABLED_MESSAGE });
        return true;
      }
      stopPlanAgent(old.id);
      clearPlanProgress(old.id);
      await visualPlanStore.delete(old.id);
      webview?.postMessage({ type: 'visualPlan:deleted', planId: old.id });
      await startPlanGeneration({ goal: old.goal, sourceArtifactId: old.sourceArtifactId }, store, webview);
      return true;
    }

    // A view showing a plan being written: send it updates, starting with the latest.
    case 'visualPlan:watchProgress': {
      if (!webview) return true;
      progressHosts.add(webview);
      const latest = typeof m.planId === 'string' ? getPlanProgress(m.planId) : undefined;
      if (latest) webview.postMessage({ type: 'visualPlan:progress', progress: latest });
      return true;
    }

    // "Open in Editor" from any canvas: the plan's own tab, showing that plan.
    case 'openVisualPlan':
      await vscode.commands.executeCommand('agileagentcanvas.openVisualPlan', typeof message.artifactId === 'string' ? message.artifactId : undefined);
      return true;

    case 'visualPlan:delete': {
      const plan = visualPlanService.get(m.planId);
      if (!plan) return true;
      // A plan sent to Copilot Chat keeps being written there; say so before deleting.
      const inChat = plan.status === 'generating' && getPlanProgress(plan.id)?.stoppable === false;
      const choice = await vscode.window.showWarningMessage(
        `Delete the plan "${plan.title}"?`,
        { modal: true, detail: inChat
          ? 'Its file is removed from the plans folder. This cannot be undone. Copilot Chat is still writing it: stop the chat there, or it may write the file again.'
          : 'Its file is removed from the plans folder. This cannot be undone.' },
        'Delete',
      );
      if (choice === 'Delete') {
        stopPlanAgent(plan.id);
        clearPlanProgress(plan.id);
        await visualPlanStore.delete(plan.id);
        webview?.postMessage({ type: 'visualPlan:deleted', planId: plan.id });
      }
      return true;
    }

    case 'visualPlan:list': {
      if (webview) {
        const plans = visualPlanService.list();
        webview.postMessage({ type: 'visualPlan:list:result', plans });
      }
      return true;
    }

    case 'visualPlan:fetch': {
      if (webview) {
        const plan = visualPlanService.get(m.planId);
        if (plan) {
          webview.postMessage({ type: 'visualPlan:ready', plan });
        } else {
          webview.postMessage({ type: 'visualPlan:error', error: `Plan not found: ${m.planId}` });
        }
      }
      return true;
    }

    case 'visualPlan:comment': {
      try {
        await visualPlanService.addComment(
          m.planId,
          m.comment?.sectionId ?? '',
          m.comment?.body ?? ''
        );
        // Refresh the plan so the webview shows the new comment
        if (webview) {
          const plan = visualPlanService.get(m.planId);
          if (plan) {
            webview.postMessage({ type: 'visualPlan:ready', plan });
          }
        }
      } catch (error) {
        logger.warn(`[AgenticKanban] visualPlan:comment failed: ${errMsg(error)}`);
        if (webview) {
          webview.postMessage({ type: 'visualPlan:error', error: errMsg(error) });
        }
      }
      return true;
    }

    case 'visualPlan:answerQuestion': {
      try {
        await visualPlanService.answerQuestion(
          m.planId,
          optionalString(message.questionId) ?? '',
          optionalString(message.answer) ?? ''
        );
        // Refresh the plan so the webview shows the answered question
        if (webview) {
          const plan = visualPlanService.get(m.planId);
          if (plan) {
            webview.postMessage({ type: 'visualPlan:ready', plan });
          }
        }
      } catch (error) {
        logger.warn(`[AgenticKanban] visualPlan:answerQuestion failed: ${errMsg(error)}`);
        if (webview) {
          webview.postMessage({ type: 'visualPlan:error', error: errMsg(error) });
        }
      }
      return true;
    }

    case 'visualPlan:approve': {
      try {
        const dispatchedIds = await visualPlanService.approve(m.planId, m.taskIds ?? []);
        if (webview) {
          // Refresh board so ghost cards become solid
          const artifacts = buildArtifacts(store, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanService.list());
          webview.postMessage({ type: 'updateArtifacts', artifacts });
          webview.postMessage({ type: 'visualPlan:dispatched', planId: m.planId, dispatchedIds });
        }
      } catch (error) {
        logger.warn(`[AgenticKanban] visualPlan:approve failed: ${errMsg(error)}`);
        if (webview) {
          webview.postMessage({ type: 'visualPlan:error', error: errMsg(error) });
        }
      }
      return true;
    }

    case 'visualPlan:requestChanges': {
      try {
        const plan = await visualPlanService.requestChanges(m.planId, m.comments ?? []);
        if (webview) {
          webview.postMessage({ type: 'visualPlan:ready', plan });
        }
      } catch (error) {
        logger.warn(`[AgenticKanban] visualPlan:requestChanges failed: ${errMsg(error)}`);
        if (webview) {
          webview.postMessage({ type: 'visualPlan:error', error: errMsg(error) });
        }
      }
      return true;
    }

    default:
      return false;
  }
}

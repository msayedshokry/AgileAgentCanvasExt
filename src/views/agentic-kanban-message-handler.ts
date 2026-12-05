import { addBoardHost, boardMounted } from './board-hosts';
import { createLogger } from '../utils/logger';
const logger = createLogger('agentic-kanban-message-handler');
import * as vscode from 'vscode';
import { ArtifactStore } from '../state/artifact-store';
import { buildArtifacts } from '../canvas/artifact-transformer';
import { laneTransitionEngine } from '../workflow/lane-transitions';
import { getActiveChatSession } from '../chat/active-session';
import { concurrencyQueue } from '../workflow/concurrency-queue';
import { getTraceRecorder, workflowOfSession } from '../trace/trace-recorder';
import { terminalExecutor } from '../workflow/terminal-executor';
import { setActivePtyBackend } from '../workflow/embedded-terminal-provider';
import { setKanbanAutoAdvance, isKanbanAutoAdvanceEnabled, getKanbanWipLimits } from '../workflow/kanban-settings';
import { schedulerWebviewControls, MSG_SCHEDULER_STATE } from '../workflow/scheduler-webview-controls';
import { goalDecomposer } from '../workflow/goal-decomposer';
import { visualPlanService } from '../workflow/visual-plan-service';
import { budgetEnforcer } from '../workflow/budget-enforcer';
import { circuitBreaker } from '../workflow/circuit-breaker';
import { autoScheduler } from '../workflow/auto-scheduler';

import { kanbanOrchestrator } from '../workflow/kanban-orchestrator';
import { handleAgentUxMessage } from './agent-ux-messages';
import { doneRefusedFailure } from '../workflow/harness/agent-failure';
import { cardGateState } from './card-gate-state';
import { handleAgentTeamMessage } from './agent-team-messages';
import { handleFollowUpMessage } from './follow-up-messages';
import { handleRunThreadMessage } from './run-thread-messages';
import { handleBoardProtocolMessage } from './board-protocol';
import { handleVisualPlanMessage } from './visual-plan-messages';
import { handleTraceBreakdownMessage } from './trace-breakdown-messages';
import { handleAgentInfoMessage } from './agent-info-messages';
// Re-exported: tests and callers import it from here.
export { computeTraceBreakdownForMostRecentRun } from './trace-breakdown-messages';
import { leadCoordinator } from './lead-coordinator';
import { epicStartedWithoutLeadNotice } from '../workflow/harness/lead-plan';

import { isTerminalInbound } from './terminal-protocol';
import { TerminalSessionRouter } from './terminal-session-router';
import type { TerminalBackend } from '../workflow/terminal-backend';
import { VsCodeTerminalBackend } from '../workflow/vscode-terminal-backend';
import { NodePtyTerminalBackend } from '../workflow/node-pty-terminal-backend';

// ── Terminal-close → terminal:exit bridge ────────────────────────────────────
// The terminalExecutor already handles internal cleanup when a VS Code terminal
// closes, but the webview Terminals view needs to display [session ended]. This
// listener watches every closed terminal, parses the AAC naming convention
// ("AAC: {workflowId} {artifactId}"), and posts terminal:exit for the matching
// sessionId (= artifactId) so AgentTerminal tiles show the end-of-session marker.
//
// Lazy-registered (not at module load) so test mocks that don't include
// vscode.window.onDidCloseTerminal don't crash the Cucumber suite.
let terminalCloseListener: vscode.Disposable | undefined;
function ensureTerminalCloseListener(): void {
  if (terminalCloseListener) return;
  if (typeof vscode.window.onDidCloseTerminal !== 'function') return;
  terminalCloseListener = vscode.window.onDidCloseTerminal((closed) => {
    const router = terminalRouter;
    if (!router) return;
    const name = closed.name;
    const match = name.match(/^AAC:\s+\S+\s+(\S+)/);
    if (match) {
      const artifactId = match[1];
      router.emitExit(artifactId);
    }
  });
}

import { errMsg } from '../utils/error';
import { boardNextUp, startFromBoard } from '../validation/next-up-view';
import { setDodConfirmed } from '../validation/dod';

// ─── Terminal router (backend-agnostic, bridges protocol → TerminalBackend) ───
// Re-created when the webview changes so `postMessage` always targets the
// active panel (not a stale, closed one from a previous view lifecycle).
let terminalRouter: TerminalSessionRouter | undefined;
let lastWebview: vscode.Webview | undefined;
function getTerminalRouter(webview: vscode.Webview): TerminalSessionRouter {
  ensureTerminalCloseListener();
  if (webview !== lastWebview || !terminalRouter) {
    terminalRouter?.dispose();
    const useEmbedded = vscode.workspace
      .getConfiguration('agileagentcanvas.agenticKanban')
      .get<boolean>('embeddedTerminal', false);
    // Only create the pty backend when the setting is on (avoids wasted
    // binary loads of node-pty when the user stays on Option A).
    const ptyBackend = useEmbedded ? new NodePtyTerminalBackend() : undefined;
    const backend: TerminalBackend = ptyBackend?.supportsInput
      ? ptyBackend
      : new VsCodeTerminalBackend(terminalExecutor);
    terminalRouter = new TerminalSessionRouter(
      backend,
      (m) => webview.postMessage(m),
    );
    // Notify the webview of current backend capabilities
    webview.postMessage({
      type: 'terminal:capabilities',
      supportsInput: backend.supportsInput,
    });
    // Wire the pty backend into the terminal executor so agents spawned
    // via executeTerminalWorkflow run in embedded pty shells instead of
    // VS Code terminals. When the setting is off or node-pty failed to
    // load, ptyBackend is undefined and the executor falls back to Option A.
    if (ptyBackend?.supportsInput) {
      setActivePtyBackend(ptyBackend);
      // When the pty shell exits, clean up executor tracking AND post
      // terminal:exit to the webview so AgentTerminal tiles show the
      // [session ended] marker.
      ptyBackend.onSessionExit = (_sessionId, artifactId, exitCode) => {
        terminalExecutor.onPtySessionExit(artifactId, exitCode);
        terminalRouter?.emitExit(artifactId);
      };
    } else {
      setActivePtyBackend(undefined);
    }
    lastWebview = webview;
  }
  return terminalRouter;
}

// P0 #1 fix: Track active webview stream disposables per artifact so repeated
// `kanban:jumpToTerminal` clicks don't stack listeners and duplicate output.
const terminalStreamDisposables = new Map<string, vscode.Disposable>();
function disposeTerminalStream(artifactId: string): void {
  const d = terminalStreamDisposables.get(artifactId);
  if (d) {
    try { d.dispose(); } catch (err) { logger.debug(`[AgenticKanban] stream dispose failed: ${errMsg(err)}`); }
    terminalStreamDisposables.delete(artifactId);
  }
}

/** Dispose every active terminal stream listener. Called when the view is torn down. */
export function disposeAllTerminalStreams(): void {
  for (const [artifactId] of terminalStreamDisposables) {
    disposeTerminalStream(artifactId);
  }
}

/** The workflow a session ran, read from its trace; undefined when it cannot be read. */
async function sessionWorkflow(trace: ReturnType<typeof getTraceRecorder>, sessionId: string): Promise<string | undefined> {
  try {
    await trace.flush(sessionId);
    return workflowOfSession(await trace.getSessionTrace(sessionId));
  } catch (err) {
    logger.debug(`[AgenticKanban] could not read the trace of ${sessionId}: ${errMsg(err)}`);
    return undefined;
  }
}

export async function handleAgenticKanbanMessage(
  message: { type: string; [key: string]: any },
  store: ArtifactStore,
  extensionUri: vscode.Uri,
  webview?: vscode.Webview
): Promise<boolean> {
  // Any webview that talks to the board gets its live updates (see board-hosts.ts).
  if (webview && (message.type.startsWith('kanban:') || message.type === 'agenticKanban:refresh')) addBoardHost(webview);
  if (message.type === 'kanban:boardMounted') {
    if (webview) {
      boardMounted(webview);
      // The terminal backend from the start: with the embedded terminal on, runs open in it
      // (not VS Code's panel), and the board learns it can show a card's terminal live.
      getTerminalRouter(webview);
    }
    return true;
  }

  // ── Terminal protocol routing (backend-agnostic) ─────────────────────────
  if (isTerminalInbound(message)) {
    if (webview) {
      getTerminalRouter(webview).handle(message);
    }
    return true;
  }

  if (await handleAgentUxMessage(message, store, webview)) return true;
  if (await handleAgentTeamMessage(message, webview, store)) return true;
  if (await handleFollowUpMessage(message, store, webview)) return true;
  if (handleRunThreadMessage(message, webview)) return true;
  if (await handleBoardProtocolMessage(message, store, webview)) return true;
  if (await handleVisualPlanMessage(message, store, webview)) return true;
  if (await handleTraceBreakdownMessage(message, store, webview)) return true;
  if (await handleAgentInfoMessage(message, store, extensionUri, webview)) return true;

  switch (message.type) {
    case 'kanban:statusChanged': {
      const { artifactId, fromStatus, toStatus, artifactType } = message;

      try {
        const activeSession = getActiveChatSession();
        // P1 #12: push fresh chat session state on every card drag so the
        // Resume button stays in sync when the user opens/closes a chat
        // without otherwise triggering a message.
        if (webview) {
          const hasSession = !!(activeSession?.model && activeSession?.stream);
          webview.postMessage({
            type: 'chatSessionState',
            active: hasSession,
            model: hasSession ? activeSession?.model?.label : undefined,
          });
        }

        const result = await laneTransitionEngine.handleTransition(
          artifactId,
          fromStatus,
          toStatus,
          artifactType || 'unknown',
          activeSession?.model,
          activeSession?.stream,
          activeSession?.token
        );
        // A person's story moved to done wakes the epic's lead (L8).
        if (toStatus === 'done') void leadCoordinator()?.storyMovedToDone(artifactId);
        // Refused by the Done gate: the card keeps the reasons with their fixes until it moves.
        const failure = !result.ok && result.blockedBy ? doneRefusedFailure(result.blockedBy) : undefined;
        if (failure || result.ok) cardGateState.fire({ artifactId, failure });

        if (webview) {
          const found = store.findArtifactById(artifactId);
          const notice = result.ok ? epicStartedWithoutLeadNotice({
            isEpic: found?.type === 'epic',
            toStatus,
            leadOwns: !!leadCoordinator()?.owns({ id: artifactId, type: 'epic' }),
          }) : undefined;
          webview.postMessage({
            type: 'transitionResult',
            artifactId,
            ...result,
            ...(notice ? { notice } : {}),
            ...(failure ? { failure } : {}),
          });

          // When terminal execution was launched, push agent state so the
          // webview shows the terminal badge and jump-to-terminal action.
          if (result.status === 'terminal_launched' && result.terminalSessionId) {
            const session = terminalExecutor.getTerminalSession(artifactId);
            webview.postMessage({
              type: 'agentStateUpdated',
              artifactId,
              agentState: {
                status: 'running',
                agentRole: session?.agentRole || 'Agent',
                terminalId: result.terminalSessionId,
              },
            });
          }
        }
      } catch (error) {
        logger.error(`[AgenticKanban] Transition failed: ${artifactId}`, { error });
        if (webview) {
          webview.postMessage({
            type: 'transitionResult',
            artifactId,
            ok: false,
            blockedBy: [errMsg(error)],
          });
        }
      }
      return true;
    }

    case 'kanban:setAutoAdvance': {
      await setKanbanAutoAdvance(!!message.enabled);
      if (webview) {
        webview.postMessage({
          type: 'autoAdvanceState',
          enabled: isKanbanAutoAdvanceEnabled(),
        });
      }
      return true;
    }

    case 'kanban:getAutoAdvance': {
      if (webview) {
        webview.postMessage({
          type: 'autoAdvanceState',
          enabled: isKanbanAutoAdvanceEnabled(),
        });
      }
      return true;
    }

    case 'agenticKanban:refresh': {
      const artifacts = buildArtifacts(store, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanService.list());
      if (webview) {
        webview.postMessage({ type: 'updateArtifacts', artifacts });
        webview.postMessage({ type: 'kanban:nextUp', ...boardNextUp() });
      }
      return true;
    }

    case 'kanban:nextUpStart': {
      await startFromBoard(message.id, message.gap);
      return true;
    }

    case 'kanban:setDodConfirmed': {
      let failed = false;
      const saved = await setDodConfirmed(store, message.artifactId, message.id, message.checked).catch((err: unknown) => {
        failed = true;
        void vscode.window.showErrorMessage(`Could not save the Definition of Done: ${errMsg(err)}`);
        return false;
      });
      // Not saved: say so (once), and send the artifacts as stored so the checkbox shows the truth again.
      if (!saved && !failed) void vscode.window.showWarningMessage(`The Definition of Done item for ${String(message.artifactId)} was not saved: the card or the item no longer exists.`);
      if (!saved && webview) {
        webview.postMessage({ type: 'updateArtifacts', artifacts: buildArtifacts(store, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanService.list()) });
      }
      return true;
    }

    case 'kanban:viewTrace': {
      const { sessionId } = message;
      vscode.commands.executeCommand('agileagentcanvas.openTraceViewer', sessionId);
      return true;
    }

    case 'openTraceViewer': {
      vscode.commands.executeCommand('agileagentcanvas.openTraceViewer');
      return true;
    }

    case 'kanban:abandonExecution': {
      const { artifactId: abandonId, sessionId: abandonSessionId } = message;

      try {
        // #26: Signal the orchestrator to abort any running autonomous loop
        // BEFORE releasing the lock. If abort() returns true, the orchestrator's
        // finally block will handle lock release. If false, no active run exists
        // so we release the lock directly (interrupted session).
        const wasRunning = kanbanOrchestrator?.abort(abandonId) ?? false;
        if (!wasRunning) {
          concurrencyQueue.release(abandonId);
        }        // Write a trace entry so this session is no longer identified as
        // interrupted on the next restart. The entry has type 'decision'
        // with decision 'abandoned' — scanInterruptedSessions recognizes
        // this as a terminal state. It carries the workflow the session
        // started, so the Trace Breakdown files it under that workflow.
        try {
            if (abandonSessionId) {
                const trace = getTraceRecorder();
                const workflowName = await sessionWorkflow(trace, abandonSessionId);
                trace.record({
                    sessionId: abandonSessionId,
                    type: 'decision',
                    agent: 'lane-transition',
                    ...(workflowName ? { workflowName } : {}),
                    data: {
                        decision: 'abandoned',
                        artifactId: abandonId,
                        rationale: 'User abandoned the interrupted execution',
                    },
                });
            }
        } catch {
            // Trace recorder may not be initialized (shouldn't happen, but guard)
        }

        if (webview) {
          webview.postMessage({
            type: 'agentStateUpdated',
            artifactId: abandonId,
            agentState: { status: 'idle' },
            lockInfo: { locked: false },
          });
        }

        logger.info(`[AgenticKanban] Abandoned interrupted execution for ${abandonId}`);
      } catch (error) {
        logger.error(`[AgenticKanban] Abandon execution failed: ${abandonId}`, { error });
      }
      return true;
    }

    case 'kanban:undoAbandonExecution': {
      const { artifactId: undoId, sessionId: undoSessionId } = message;
      try {
        // Reviewer feedback: acquire the lock FIRST. If acquire throws, we
        // bail out without having touched the trace file. Re-acquire the
        // concurrency lock (use a generic agent name since we can't
        // guarantee the original agent role is available here).
        const requestId = `undo-${undoId}-${Date.now()}`;
        concurrencyQueue.acquire(undoId, 'undo-revert', requestId);

        // P0 #3 fix: actually undo the abandon by removing the
        // `decision: 'abandoned'` trace entry, so scanInterruptedSessions
        // will surface this artifact as interrupted again on the next
        // restart (instead of silently keeping the lock gone).
        if (undoSessionId) {
          try {
            await getTraceRecorder().removeDecision(undoSessionId, 'abandoned');
          } catch (traceErr) {
            logger.warn(`[AgenticKanban] Could not remove abandoned trace entry: ${errMsg(traceErr)}`);
          }
        }

        if (webview) {
          webview.postMessage({
            type: 'agentStateUpdated',
            artifactId: undoId,
            agentState: { status: 'interrupted', interruptionReason: 'user-abort' },
            lockInfo: { locked: true, agentName: 'undo-revert' },
          });
        }

        logger.info(`[AgenticKanban] Undid abandon for ${undoId}`);
      } catch (error) {
        logger.error(`[AgenticKanban] Undo abandon failed for ${undoId}`, { error });
        if (webview) {
          webview.postMessage({
            type: 'transitionResult',
            artifactId: undoId,
            ok: false,
            blockedBy: [errMsg(error)],
          });
        }
      }
      return true;
    }

    case 'kanban:closeTerminal': {
      // Bug fix #2: webview closed the terminal modal — dispose the stream
      // listener so IPC doesn't keep spamming a hidden webview.
      const { artifactId: closeId } = message;
      disposeTerminalStream(closeId);
      return true;
    }

    // P1 #5: approval checkpoint response — resolve the orchestrator's
    // pending Promise so the paused autonomous loop continues or aborts.
    case 'kanban:approvalResponse': {
      const { artifactId: approvalId, approved } = message;
      if (kanbanOrchestrator && approvalId) {
        const found = kanbanOrchestrator.resolveApproval(approvalId, !!approved);
        if (found) {
          logger.info(`[AgenticKanban] Approval ${approved ? 'granted' : 'denied'} for ${approvalId}`);
        }
      }
      return true;
    }

    // P1 #4: agent take-over — acknowledge the webview's take-over request
    // and push the latest terminal:capabilities so the UI knows whether
    // interactive input is available for this session.
    case 'kanban:takeOverAgent': {
      const { artifactId: takeoverId } = message;
      if (webview) {
        // Re-push capabilities so the webview knows if input works
        webview.postMessage({
          type: 'terminal:capabilities',
          supportsInput: terminalRouter?.supportsInput ?? false,
        });
        // Jump to the terminal in the VS Code panel as fallback
        terminalExecutor.jumpToTerminal(takeoverId);
        logger.info(`[AgenticKanban] Take-over requested for ${takeoverId}`);
      }
      return true;
    }

    case 'kanban:terminalSubscribe': {
      // ponytail: live-strip subscription. Same streaming plumbing as
      // kanban:jumpToTerminal but DOES NOT focus the VS Code terminal,
      // so the bottom strip can watch multiple agents in parallel.
      const { artifactId: subId } = message;
      disposeTerminalStream(subId);
      const snapshot = terminalExecutor.getTerminalOutput(subId);
      if (webview) {
        webview.postMessage({ type: 'terminalOutput', artifactId: subId, data: snapshot });
      }
      terminalStreamDisposables.set(subId, terminalExecutor.attachWebviewStream(subId, (chunk: string) => {
        if (webview) {
          try {
            webview.postMessage({ type: 'terminalOutputAppend', artifactId: subId, data: chunk });
          } catch { disposeTerminalStream(subId); }
        } else { disposeTerminalStream(subId); }
      }));
      return true;
    }

    case 'kanban:terminalUnsubscribe': {
      // ponytail: counterpart — called when a session ends or the strip
      // drops an artifact. Clears the backend listener so we don't leak
      // subscribers across runs.
      disposeTerminalStream(message.artifactId);
      return true;
    }

    case 'kanban:jumpToTerminal': {
      const { artifactId: jumpId } = message;

      // P0 #1 fix: dispose any prior stream listener for this artifact so
      // repeated clicks don't stack listeners and duplicate output.
      disposeTerminalStream(jumpId);

      // Send accumulated terminal output to the webview for modal display
      const output = terminalExecutor.getTerminalOutput(jumpId);
      if (webview) {
        webview.postMessage({
          type: 'terminalOutput',
          artifactId: jumpId,
          data: output,
        });
      }

      // Attach a streaming callback so the modal shows live output
      const streamDisposable = terminalExecutor.attachWebviewStream(jumpId, (chunk: string) => {
        if (webview) {
          try {
            webview.postMessage({
              type: 'terminalOutputAppend',
              artifactId: jumpId,
              data: chunk,
            });
          } catch {
            disposeTerminalStream(jumpId);
          }
        } else {
          disposeTerminalStream(jumpId);
        }
      });
      terminalStreamDisposables.set(jumpId, streamDisposable);

      // Always show terminal in VS Code panel as well (backup)
      const found = terminalExecutor.jumpToTerminal(jumpId);
      if (!found) {
        vscode.window.showInformationMessage(
          `No active terminal found for ${jumpId}. The terminal session may have ended.`
        );
      }
      return true;
    }

    case 'kanban:updateArtifactTitle': {
      const { artifactId, title } = message;
      try {
        const found = store.findArtifactById(artifactId);
        if (!found) {
          logger.warn(`[AgenticKanban] updateArtifactTitle: ${artifactId} not found`);
          return true;
        }
        // Typed: for an epic we accept a Partial<Epic>-shaped title patch.
        await store.updateArtifact(found.type, artifactId, { title } as Partial<import('../types').Epic> & { metadata?: import('../types').BmadMetadata });
        logger.info(`[AgenticKanban] Updated title for ${artifactId} to "${title}"`);
        // Push updated artifacts to webview so the title persists visually
        if (webview) {
          const artifacts = buildArtifacts(store, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanService.list());
          webview.postMessage({ type: 'updateArtifacts', artifacts });
        }
      } catch (error) {
        logger.error(`[AgenticKanban] updateArtifactTitle failed: ${artifactId}`, { error });
      }
      return true;
    }

    case 'kanban:getWipLimits': {
      if (webview) {
        webview.postMessage({
          type: 'kanban:wipLimits',
          limits: getKanbanWipLimits(),
        });
      }
      return true;
    }

    case 'setSchedulerState': {
      schedulerWebviewControls.handleSetState(message.state ?? {});
      // Echo current state back so the webview can re-render immediately
      if (webview) {
        webview.postMessage({ type: MSG_SCHEDULER_STATE, ...schedulerWebviewControls.buildStateMessage() });
      }
      return true;
    }

    case 'getSchedulerState': {
      if (webview) {
        webview.postMessage({ type: MSG_SCHEDULER_STATE, ...schedulerWebviewControls.buildStateMessage() });
      }
      return true;
    }

    case 'getBudgetStatus': {
      if (webview) {
        webview.postMessage({ type: 'budgetStatus', ...budgetEnforcer.getStatus(message.artifactId) });
      }
      return true;
    }

    case 'kanban:resetCircuit': {
      // You fixed the cause (signed in, reinstalled): runs may start again now.
      circuitBreaker.resetAll();
      if (autoScheduler.getState() === 'paused' && autoScheduler.getPauseReason() === 'circuit') autoScheduler.resume();
      webview?.postMessage({ type: 'kanban:systemNotice', message: 'Circuit breaker reset. Runs can start again.' });
      return true;
    }

    case 'kanban:budgetRecheck': {
      const stillPaused = budgetEnforcer.recheck();
      webview?.postMessage({ type: 'budgetStatus', ...budgetEnforcer.getStatus() });
      webview?.postMessage({ type: 'kanban:systemNotice', message: stillPaused ? "Still over today's budget cap. Raise it in Settings (Budget) or wait for tomorrow." : 'Under the budget cap again. Runs can start.' });
      return true;
    }

    case 'getCircuitStatus': {
      if (webview) {
        const workflowId = (message.workflowId as string) ?? '';
        webview.postMessage({ type: 'circuitStatus', workflowId, status: circuitBreaker.getStatus(workflowId) ?? null });
      }
      return true;
    }

    case 'submitGoal': {
      try {
        // With a lead agent on the team, the lead plans the goal as an epic.
        const id = (await leadCoordinator()?.planGoal(String(message.text ?? ''))) ?? await goalDecomposer.submit(message.text ?? '');
        // Splitting the goal can fail (no agent, an answer that is not a story list): say why.
        const failed = goalDecomposer.getGoal(id);
        if (webview && failed?.status === 'rejected') {
          webview.postMessage({ type: 'goalSubmitError', error: failed.error ?? 'the goal could not be split into stories' });
        } else if (webview) {
          webview.postMessage({ type: 'goalSubmitted', goalId: id, text: message.text });
        }
      } catch (error) {
        if (webview) {
          webview.postMessage({ type: 'goalSubmitError', error: errMsg(error) });
        }
      }
      return true;
    }

    case 'approveGoalStories': {
      try {
        const goal = await goalDecomposer.approveStories(message.goalId, message.storyIds);
        // Approved stories become cards. Before, nothing called dispatch, so an
        // approved goal said "dispatched" but created no cards.
        if (goal.status === 'approved') await goalDecomposer.dispatch(goal.id);
      } catch (error) {
        logger.warn(`[AgenticKanban] approveGoalStories failed: ${errMsg(error)}`);
      }
      return true;
    }

    default:
      return false;
  }
}

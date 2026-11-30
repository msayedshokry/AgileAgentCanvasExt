import { onBoardHostAdded, onBoardMounted, postToBoardHosts } from './board-hosts';
import { closeAllRunThreads } from './run-thread-messages';
import { createLogger } from '../utils/logger';
const logger = createLogger('agentic-kanban-view-provider');
import * as vscode from 'vscode';
import { ArtifactStore } from '../state/artifact-store';
import { buildArtifacts } from '../canvas/artifact-transformer';
import { handleAgenticKanbanMessage, disposeAllTerminalStreams } from './agentic-kanban-message-handler';
import { handleCommonWebviewMessage } from './webview-message-handler';
import { kanbanProgress } from '../workflow/kanban-orchestrator';
import { cardGateState } from './card-gate-state';
import { withDoneGateReasons, type AgentFailure } from '../workflow/harness/agent-failure';
import { doneGateReasonsNow } from '../validation/done-gate';
import { DONE_STATUSES } from '../harness/relational-guards';

/** workspaceState key: Done-gate refusals per card, shown again after a restart. */
const REFUSALS_KEY = 'agileagentcanvas.doneGateRefusals';
/** A kept refusal and the status the card had when Done was refused. */
interface KeptRefusal { failure: AgentFailure; from?: string }
const RECHECK_DELAY_MS = 400;
import { getKanbanWipLimits } from '../workflow/kanban-settings';
import { harnessEngine, type HarnessEvaluatedEvent } from '../harness/policy-engine';
import { HarnessCardResults } from './harness-card-results';

import { errMsg } from '../utils/error';
import { webviewAssetUri } from './webview-asset-uri';

/**
 * Webview provider for the Agentic Kanban — execution orchestration surface.
 *
 * This is a SEPARATE view from the Canvas, registered under its own view type
 * (`agileagentcanvas.agenticKanban`). It shares the same ArtifactStore but uses
 * mode-based routing in the React app (`window.__AC_MODE__ = 'agentic-kanban'`)
 * — same pattern as detail tabs.
 */
export class AgenticKanbanViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'agileagentcanvas.agenticKanban';

  private _view?: vscode.WebviewView;
  private store: ArtifactStore;
  /** Pending agent states pushed before the webview was ready (keyed by artifactId) */
  private pendingAgentStates = new Map<string, { agentState: any; lockInfo?: any }>();
  /** Latest harness outcome per card; replayed when the webview (re)opens. */
  private harnessResults = new HarnessCardResults();

  constructor(
    private readonly extensionUri: vscode.Uri,
    store: ArtifactStore,
    /** Keeps Done-gate refusals across VS Code restarts (the workspace's state). */
    private readonly memory?: vscode.Memento,
  ) {
    this.store = store;
    this.restoreRefusals();

    // A board opened in another webview (the Canvas tab) gets the run states
    // that happened before it opened, as this view does when it resolves.
    const replay = (webview: vscode.Webview) => {
      for (const [artifactId, { agentState, lockInfo }] of this.pendingAgentStates) {
        void webview.postMessage({ type: 'agentStateUpdated', artifactId, agentState, lockInfo });
      }
    };
    onBoardHostAdded(replay);
    // Again when the board itself mounts: the webview may have joined before it was on screen.
    onBoardMounted(replay);

    // Listen to artifact changes and push to Kanban view.
    // No explicit dispose needed — ArtifactStore cleans up listeners on deactivation.
    this.store.onDidChangeArtifacts(() => {
      this.sendArtifacts();
      this.scheduleRecheck();
    });

    // Forward orchestrator progress (running/completed/interrupted) so cards
    // show live agent badges during an autonomous auto-advance run.
    kanbanProgress.event((evt) => {
      this.sendAgentState(evt.artifactId, evt.agentState);
      // An approved run whose move to Done was refused: keep it like a refused drag.
      const failure = (evt.agentState as { failure?: AgentFailure }).failure;
      if (failure?.kind === 'done-blocked') this.rememberRefusal(evt.artifactId, failure);
    });

    // A Done-gate refusal stays on the card (replayed when the board reopens,
    // and after a restart) until the card moves; then it clears.
    cardGateState.event(({ artifactId, failure }) => {
      if (failure) {
        this.sendAgentState(artifactId, { status: 'interrupted', failure });
        this.rememberRefusal(artifactId, failure);
      } else {
        if (this.pendingAgentStates.get(artifactId)?.agentState?.failure?.kind === 'done-blocked') {
          this.sendAgentState(artifactId, { status: 'idle' });
        }
        this.rememberRefusal(artifactId, undefined);
      }
    });

    // Every harness evaluation (pre-flight, post-flight, continuous) updates
    // the card's policy badge and the detail panel's policy list.
    harnessEngine.on('evaluated', (evt: HarnessEvaluatedEvent) => {
      this.sendHarnessResults(evt);
    });
  }

  private rechecking = false;
  private recheckAgain = false;
  private recheckTimer: ReturnType<typeof setTimeout> | undefined;
  /** Status each refused card had when Done was refused; a card that moved on drops its refusal. */
  private refusalFrom = new Map<string, string>();

  /** Agents save in bursts: ask the gate once things settle, not on every write. */
  private scheduleRecheck(): void {
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    this.recheckTimer = setTimeout(() => { this.recheckTimer = undefined; void this.recheckRefusals(); }, RECHECK_DELAY_MS);
  }

  private statusOf(artifactId: string): string | undefined {
    const found = this.store.findArtifactById?.(artifactId)?.artifact as { status?: unknown } | undefined;
    return found ? String(found.status ?? '') : undefined;
  }

  private clearRefusal(artifactId: string): void {
    this.sendAgentState(artifactId, { status: 'idle' });
    this.rememberRefusal(artifactId, undefined);
  }

  /**
   * A Done refusal can stop being true (you drafted the missing test case,
   * a failing test passed): ask the gate again after each artifact change and
   * clear the refusal, or show its current reasons.
   */
  async recheckRefusals(): Promise<void> {
    if (typeof this.store.getState !== 'function') return;
    if (this.rechecking) {
      this.recheckAgain = true;
      return;
    }
    this.rechecking = true;
    try {
      const rejectsEmptyDrafts = () => vscode.workspace.getConfiguration('agileagentcanvas').get<boolean>('harness.doneRejectsEmptyDrafts', true);
      for (const [artifactId, { agentState }] of [...this.pendingAgentStates]) {
        const failure = (agentState as { failure?: AgentFailure }).failure;
        // Only the Done gate's own reasons are re-asked; other policies' refusals stay as they were.
        if (failure?.kind !== 'done-blocked') continue;
        // Moved back, or along, since the refusal (Move back, a file edit, an agent): it no longer applies.
        const from = this.refusalFrom.get(artifactId);
        if (from !== undefined && this.statusOf(artifactId) !== from) {
          this.clearRefusal(artifactId);
          continue;
        }
        if (!failure.detail.includes('story-done-validation')) continue;
        const reasons = await doneGateReasonsNow(this.store.getState(), artifactId, rejectsEmptyDrafts);
        if (!reasons?.length) {
          this.clearRefusal(artifactId);
          continue;
        }
        const updated = withDoneGateReasons(failure, reasons);
        if (updated.detail === failure.detail) continue;
        this.sendAgentState(artifactId, { ...agentState, failure: updated } as typeof agentState);
        this.rememberRefusal(artifactId, updated);
      }
    } catch (err) {
      logger.debug(`Rechecking Done refusals failed: ${errMsg(err)}`);
    } finally {
      this.rechecking = false;
      if (this.recheckAgain) {
        this.recheckAgain = false;
        this.scheduleRecheck();
      }
    }
  }

  /** Refusals kept from the last session, for cards not done since (a file edit may have finished them). */
  private restoreRefusals(): void {
    const kept = this.memory?.get<Record<string, KeptRefusal>>(REFUSALS_KEY) ?? {};
    for (const [artifactId, entry] of Object.entries(kept)) {
      // Older builds stored the failure itself.
      const { failure, from } = 'failure' in entry ? entry : { failure: entry as unknown as AgentFailure, from: undefined };
      const status = this.statusOf(artifactId);
      if (status !== undefined && (DONE_STATUSES.has(status) || (from !== undefined && status !== from))) continue;
      if (from !== undefined) this.refusalFrom.set(artifactId, from);
      this.pendingAgentStates.set(artifactId, { agentState: { status: 'interrupted', failure } });
    }
  }

  private rememberRefusal(artifactId: string, failure: AgentFailure | undefined): void {
    if (failure) {
      if (!this.refusalFrom.has(artifactId)) {
        const from = this.statusOf(artifactId);
        if (from !== undefined) this.refusalFrom.set(artifactId, from);
      }
    } else {
      this.refusalFrom.delete(artifactId);
    }
    if (!this.memory) return;
    const kept = { ...(this.memory.get<Record<string, KeptRefusal>>(REFUSALS_KEY) ?? {}) };
    if (failure) kept[artifactId] = { failure, from: this.refusalFrom.get(artifactId) };
    else if (artifactId in kept) delete kept[artifactId];
    else return;
    void this.memory.update(REFUSALS_KEY, kept);
  }

  /** Merge an evaluation into the card's results and push them to the webview. */
  sendHarnessResults(evt: HarnessEvaluatedEvent): void {
    const results = this.harnessResults.record(evt);
    this.broadcast({ type: 'harnessResults', artifactId: evt.artifactId, harnessResults: results });
  }

  /**
   * Push agent execution state to the Kanban webview from outside the provider
   * (e.g., during extension activation to restore interrupted sessions).
   */
  sendAgentState(
    artifactId: string,
    agentState: { status: 'idle' | 'queued' | 'running' | 'completed' | 'failed' | 'interrupted'; agentRole?: string; sessionId?: string; startedAt?: string; workflowId?: string; terminalId?: string; failure?: unknown },
    lockInfo?: { locked: boolean; agentName?: string; since?: string }
  ): void {
    // Buffer pending states so they can be replayed when the webview opens
    this.pendingAgentStates.set(artifactId, { agentState, lockInfo });
    // Another state replaced a Done refusal (a run started, the card moved): forget the kept one.
    if ((agentState as { failure?: { kind?: string } }).failure?.kind !== 'done-blocked') this.rememberRefusal(artifactId, undefined);

    const message = { type: 'agentStateUpdated', artifactId, agentState, lockInfo };
    // Every webview showing the board: the Canvas tab as well as this view.
    postToBoardHosts(message, this._view?.webview);
    if (!this._view) return;
    this._view.webview.postMessage(message);
  }

  /**
   * Generic broadcast — sends an arbitrary message to the Agentic Kanban
   * webview (if visible). Used by the autonomy lifecycle to push state
   * updates (scheduler state, budget gauge, circuit-breaker status) that
   * don't have a dedicated method. Silently no-ops if the view is not open.
   */
  broadcast(message: any): void {
    postToBoardHosts(message, this._view?.webview);
    if (!this._view) return;
    try {
      this._view.webview.postMessage(message);
    } catch (err) {
      logger.debug(`[AgenticKanbanProvider] broadcast failed: ${errMsg(err)}`);
    }
  }

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void | Thenable<void> {
    logger.debug('[AgenticKanbanProvider] resolveWebviewView called');
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'webview-ui', 'build'),
      ],
    };

    webviewView.webview.html = this.getHtmlContent(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (message) => {
      logger.debug(`[AgenticKanbanProvider] Received: ${message.type}`);

      if (await handleAgenticKanbanMessage(message, this.store, this.extensionUri, this._view?.webview)) {
        return;
      }

      // Delegate common card-level actions (startDevelopment, startDocumentation,
      // refineWithAI, breakDown, updateArtifact, deleteArtifact, jiraAction, …)
      // to the central handler — same delegation the main canvas panel uses.
      // Without this, all card actions silently fall through and "don't work".
      if (await handleCommonWebviewMessage(message, this.store, this.extensionUri, '[AgenticKanban]', this._view?.webview)) {
        return;
      }

      // View-specific cases
      switch (message.type) {
        case 'agenticKanbanReady':
          this.sendArtifacts();
          // Replay pending agent states so interrupted/terminal cards
          // display their badges even if the states were pushed before
          // the webview was open (e.g., on startup restore).
          this.flushPendingAgentStates();
          // Send WIP limits from VS Code settings so the webview
          // replaces its hardcoded defaults.
          this._view?.webview.postMessage({
            type: 'kanban:wipLimits',
            limits: getKanbanWipLimits(),
          });
          break;
      }
    });

    // Send artifacts + replay pending agent states when view becomes visible
    // (e.g., after a webview crash/reload or the user switching back to this tab).
    // Artifacts are refreshed first, then agent states are overlaid so badges
    // survive the full replacement of items in the webview.
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        this.sendArtifacts();
        this.flushPendingAgentStates();
      }
    });

    // P0 #1 follow-up: when the webview is disposed, free every active
    // terminal stream listener so the module-level map doesn't leak
    // across webview reopens.
    webviewView.onDidDispose(() => {
      disposeAllTerminalStreams();
      closeAllRunThreads();
    });
  }

  private sendArtifacts(): void {
    if (!this._view) return;
    const artifacts = buildArtifacts(this.store, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath);
    this._view.webview.postMessage({
      type: 'updateArtifacts',
      artifacts,
    });
  }

  private flushPendingAgentStates(): void {
    if (!this._view) return;
    for (const [artifactId, { agentState, lockInfo }] of this.pendingAgentStates) {
      this._view.webview.postMessage({
        type: 'agentStateUpdated',
        artifactId,
        agentState,
        lockInfo,
      });
    }
    for (const [artifactId, harnessResults] of this.harnessResults.entries()) {
      this._view.webview.postMessage({ type: 'harnessResults', artifactId, harnessResults });
    }

    // P1 #14: prune terminal + cap non-terminal entries so the buffer
    // doesn't grow unboundedly across long sessions. Terminal states
    // (completed/idle/failed) are removed after flush. Non-terminal
    // entries (running/queued/interrupted) are capped at 100 — when the
    // cap is exceeded, the oldest non-terminal entry is evicted.
    const terminalStates = new Set(['completed', 'idle', 'failed']);
    const MAX_PENDING = 100;

    // First pass: remove terminal states
    for (const [artifactId, { agentState }] of this.pendingAgentStates) {
      if (agentState.status && terminalStates.has(agentState.status)) {
        this.pendingAgentStates.delete(artifactId);
      }
    }

    // Second pass: if still over cap, evict the oldest non-terminal
    // entries. We iterate insertion order (Map preserves it) and remove
    // entries until we're at or below the cap.
    if (this.pendingAgentStates.size > MAX_PENDING) {
      const toEvict = this.pendingAgentStates.size - MAX_PENDING;
      let evicted = 0;
      for (const [artifactId] of this.pendingAgentStates) {
        if (evicted >= toEvict) break;
        this.pendingAgentStates.delete(artifactId);
        evicted++;
      }
      logger.debug(`[AgenticKanbanProvider] Evicted ${evicted} oldest pending agent state(s) to cap at ${MAX_PENDING}`);
    }
  }

  private getHtmlContent(webview: vscode.Webview): string {
    const buildPath = vscode.Uri.joinPath(this.extensionUri, 'webview-ui', 'build');
    const scriptUri = webviewAssetUri(webview, vscode.Uri.joinPath(buildPath, 'assets', 'index.js'));
    const styleUri = webviewAssetUri(webview, vscode.Uri.joinPath(buildPath, 'assets', 'index.css'));

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data:;">
  <link rel="stylesheet" href="${styleUri}">
  <title>Agentic Kanban</title>
</head>
<body>
  <script>window.__AC_MODE__ = 'agentic-kanban';</script>
  <div id="root"></div>
  <script src="${scriptUri}"></script>
</body>
</html>`;
  }
}

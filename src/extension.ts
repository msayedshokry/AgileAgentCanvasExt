import * as vscode from 'vscode';
import { registerAgentChanges } from './chat/agent-changes';
import * as path from 'path';
import * as fs from 'fs';
import { AgileAgentCanvasChatParticipant } from './chat/chat-participant';
import { ArtifactsTreeProvider } from './views/artifacts-tree-provider';
import { WizardStepsProvider } from './views/wizard-steps-provider';
import { AgenticKanbanViewProvider } from './views/agentic-kanban-view-provider';
import { needsYouList, notifyNeedsYou, registerNeedsYou } from './views/needs-you';
import { showWelcomeBack } from './views/welcome-back';
import { registerDoNext } from './commands/do-next';
import { allowSmokeHooks, smokeHooksOn } from './utils/smoke-hooks';
import { offerRepoToBoard, registerRepoToBoard } from './commands/repo-to-board';
import { registerQuickTask } from './commands/quick-task';
import { registerEditorCapture } from './views/editor-capture';
import { registerDevHubCommands } from './commands/dev-hub-commands';
import { registerAutopilots, type CardSource } from './workflow/autopilot/autopilot-scheduler';
import { AgentSessionsViewProvider } from './views/agent-sessions-view-provider';
import { ArtifactStore } from './state/artifact-store';
import { WorkspaceResolver } from './state/workspace-resolver';
import { registerValidation } from './validation/register';
import { boardNextUp, onNextUpRows } from './validation/next-up-view';
import { dodItemsForBoard } from './validation/dod';
import { OPEN_ARTIFACT_DETAIL_COMMAND } from './validation/artifact-files';
import { SHOW_THREAD_COMMAND, threadPickItems, threadTargetOf } from './views/show-thread';
import { ExternalReloader } from './state/external-reload';
import { changeOrigin } from './state/own-write-check';
import { getWorkflowExecutor } from './workflow/workflow-executor';
import { initializeLaneTransitionEngine, laneTransitionEngine } from './workflow/lane-transitions';
import { initializeKanbanOrchestrator } from './workflow/kanban-orchestrator';
import { concurrencyQueue } from './workflow/concurrency-queue';
import { agentProgress, terminalExecutor } from './workflow/terminal-executor';
import { epicOf, registerBoardProtocol } from './views/board-protocol';
import { setBundledSkillsRoot } from './workflow/harness/skill-catalog';
import { registerLeadCoordinator } from './views/lead-coordinator';
import { initializeAcpSessionManager } from './acp/session-manager';
import { agentMessageBus } from './acp/agent-bus/message-bus';
import { initializeTraceRecorder, getTraceRecorder } from './trace/trace-recorder';
import { registerTraceCommands } from './commands/trace-commands';
import { registerA2ACommands } from './commands/a2a-commands';
import { registerHarnessCommands } from './commands/harness-commands';
import { retireApiKeys } from './chat/removed-api-keys';
import { registerCliModels } from './chat/cli-model-provider';
import { isAgentEditing, setAgentEditReloader } from './chat/agent-edits';
import { sweepStalePromptFiles } from './workflow/harness/prompt-staging';
import { harnessEngine } from './harness/policy-engine';
import { watchUserPolicies } from './harness/policy-loader';
import { registerJiraStatusSync } from './integrations/jira-status-sync';
import { sendArtifactsToPanel, buildArtifacts } from './canvas/artifact-transformer';
import { visualPlanStore } from './state/visual-plan-store';
import { visualPlanService } from './workflow/visual-plan-service';
import { registerTools, sharedToolContext } from './chat/agileagentcanvas-tools';
import {
    handleAddArtifact,
    loadElicitationMethods,
    loadBmmWorkflows,
    exportArtifacts,
    importArtifacts,
    syncToFiles,
    goToStep,
    selectArtifact
} from './commands/artifact-commands';
import { handleCommonWebviewMessage, handleCatalogueWebviewMessage } from './views/webview-message-handler';
import { initProductTourState } from './state/product-tour-state';
import { isBoardStateFile } from './views/board-state-files';
import { handleAgenticKanbanMessage } from './views/agentic-kanban-message-handler';
import { stopAllPlanAgents } from './workflow/visual-plan-runner';
import { cancelDraft } from './views/agent-team-messages';
import { createGraphifyStatusBar, refreshGraphifyStatusBar } from './views/graphify-status-bar';
import { createCodeburnStatusBar, refreshCodeburnStatusBar } from './views/codeburn-status-bar';
import {
    createNewProject,
    loadExistingProject,
    loadDemoData,
    loadSampleProject
} from './commands/project-commands';
import { executeWorkflowStep } from './commands/workflow-commands';
import { installToIde, autoInstallIfNeeded } from './commands/ide-installer';
import { openChat, setChatBridgeLogger } from './commands/chat-bridge';
import { JiraCommands } from './commands/jira-commands';
import { CodeburnCommands } from './commands/codeburn-commands';
import {
    bootstrapGraphify,
    updateGraph,
    rebuildGraph,
    installGraphifyHook,
    detectGraphify,
    clearGraphifyCache} from './integrations/graphify';
import { singleFlight } from './integrations/graphify/single-flight';
import { changeAffectsGraph } from './integrations/graphify/graph-watch-filter';
import { JiraSecrets } from './integrations/jira-secrets';
import { createLogger, setLoggerOutputSink } from './utils/logger';
import { autonomyLifecycle } from './workflow/autonomy-lifecycle';
import { autoScheduler } from './workflow/auto-scheduler';
import { initialiseCatalogueService } from './state/catalogue-service';
import { initialiseSkillRepoManager } from './state/skill-repo-manager';
import { USER_CATALOGUE_SETTING } from './state/constants';
import { IdeaStore } from './state/idea-store';
import { errMsg } from './utils/error';
import { focusCardWhenMounted } from './views/board-hosts';
import { webviewAssetUri } from './views/webview-asset-uri';
import { onLatestNextUpRows } from './validation/next-up-latest';

const logger = createLogger('extension');

let artifactStore: ArtifactStore;
let ideaStore: IdeaStore;
let workspaceResolver: WorkspaceResolver;
let fileWatcher: vscode.FileSystemWatcher | undefined;
let folderDeleteCheckTimer: ReturnType<typeof setTimeout> | undefined;
const openCanvasPanels: vscode.WebviewPanel[] = [];
/** A card to show in the thread view once a just-opened canvas panel is ready (dropped after a minute). */
let pendingPanelMessages: Record<string, unknown>[] = [];
let pendingPanelTimer: ReturnType<typeof setTimeout> | undefined;
const PENDING_PANEL_MS = 60_000;

/** Send `message` to the canvas panel about to open, once its app reports ready (dropped after a minute). */
function queueForNewPanel(message: Record<string, unknown>): void {
    pendingPanelMessages = [...pendingPanelMessages.filter(m => m.type !== message.type), message];
    if (pendingPanelTimer) clearTimeout(pendingPanelTimer);
    pendingPanelTimer = setTimeout(() => { pendingPanelMessages = []; }, PENDING_PANEL_MS);
}
const detailTabs = new Map<string, vscode.WebviewPanel>();

// Output channel for AgileAgentCanvas logs (visible in Output panel)
export const acOutput = vscode.window.createOutputChannel('Agile Agent Canvas');

/**
 * Singleton accessor for the workspace resolver.
 * Used by other modules (project-commands, artifact-store, etc.) that need
 * the active project folder without importing the instance directly.
 */
export function getWorkspaceResolver(): WorkspaceResolver {
    return workspaceResolver;
}

export function activate(context: vscode.ExtensionContext) {
    // Smoke-run hooks switch on only in a development or test extension host, never when installed.
    const modes = vscode.ExtensionMode as typeof vscode.ExtensionMode | undefined;
    allowSmokeHooks(!!modes && (context.extensionMode === modes.Development || context.extensionMode === modes.Test));
    /** Open the canvas for queued messages; if it fails to open, drop them so a later canvas doesn't receive them. */
    const openQueuedPanel = async () => {
        try {
            await openCanvasPanel(context, artifactStore);
        } catch (err) {
            pendingPanelMessages = [];
            throw err;
        }
    };
    setLoggerOutputSink((line) => acOutput.appendLine(line));
    logger.info('Agile Agent Canvas is now active!');
    acOutput.show(); // Show the output panel

    // Initialise SecretStorage for Jira API token (must happen before any Jira operation)
    JiraSecrets.init(context);

    // Wire chat-bridge logging into the shared output channel
    setChatBridgeLogger((msg) => logger.debug(msg));

    // No toast on every start: activation is routine (the output channel has it).
    logger.info('Agile Agent Canvas activated');

    // Initialize the artifact store (shared state)
    artifactStore = new ArtifactStore(context);

    // Initialize the lightweight Ideas scratchpad (separate from ArtifactStore)
    ideaStore = new IdeaStore();

    // Product tour 'seen' flag must outlive the webview (see product-tour-state.ts)
    initProductTourState(context.globalState);

    // ── Skill Catalogue & Repo Manager ──────────────────────────────────────
    const catalogueService = initialiseCatalogueService(context, context.extensionPath);
    catalogueService.startWatcher();
    initialiseSkillRepoManager(context);

    // Restart watcher when user catalogue path changes
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration(USER_CATALOGUE_SETTING)) {
                catalogueService.stopWatcher();
                catalogueService.startWatcher();
            }
        }),
        // Push catalogue changes to all open canvas panels
        catalogueService.onCatalogueChanged(() => {
            for (const panel of openCanvasPanels) {
                panel.webview.postMessage({ type: 'catalogueChanged' });
            }
        }),
        catalogueService,
    );

    // Initialize the shared tool context and register tools ONCE.
    // chat-participant.ts and workflow-executor.ts mutate sharedToolContext
    // fields (bmadPath, outputPath, store) in place instead of re-registering.
    sharedToolContext.store = artifactStore;
    const toolDisposables = registerTools(sharedToolContext);
    context.subscriptions.push(...toolDisposables);

    // Project validation: Problems panel, Validate Project command, pre-commit hook.
    // The resolver is created later in activation, so resolve the folder lazily.
    // Optional feature: a failure here must never stop activation.
    try {
        registerValidation(context, artifactStore, () => workspaceResolver?.getActiveOutputUri() ?? null);
    } catch (err) {
        logger.warn(`[activate] Project validation unavailable: ${errMsg(err)}`);
    }

    // Artifacts the chat's agent writes: reload the canvas when its turn ends.
    setAgentEditReloader(() => reloadArtifactsFromDisk(artifactStore));

    // The installed agent CLIs as chat models: VS Code sends no chat message,
    // not even to @agileagentcanvas, without a model (see cli-model-provider.ts).
    registerCliModels(context);
    registerAgentChanges(context);

    // Register the chat participant — pass extensionContext for bundled resources path + tool registration.
    // Guard so the extension still activates (canvas, tree views, commands) without the chat API.
    if (vscode.chat?.createChatParticipant) {
        const chatParticipant = new AgileAgentCanvasChatParticipant(artifactStore, context);
        context.subscriptions.push(
            vscode.chat.createChatParticipant('agileagentcanvas.chat', chatParticipant.handleChat.bind(chatParticipant))
        );
    } else {
        logger.warn('vscode.chat API not available — chat participant not registered. Install GitHub Copilot for full functionality.');
    }

    // Register tree views
    const artifactsTreeProvider = new ArtifactsTreeProvider(artifactStore);
    const wizardStepsProvider = new WizardStepsProvider(artifactStore);
    const agenticKanbanProvider = new AgenticKanbanViewProvider(context.extensionUri, artifactStore, context.workspaceState);
    /**
     * Show a card on the board: the canvas opens (or comes to the front) on Agents
     * with the card's page. A board not on screen yet gets it when it mounts.
     */
    const revealCard = (artifactId: string): void => {
        const message = { type: 'kanban:focusCard', artifactId };
        focusCardWhenMounted(artifactId);
        if (openCanvasPanels.length === 0) {
            queueForNewPanel(message);
            void openQueuedPanel().then(undefined, (err) => logger.warn(`Could not open the canvas for ${artifactId}: ${errMsg(err)}`));
            return;
        }
        openCanvasPanels[0].reveal();
        agenticKanbanProvider.broadcast(message);
    };
    // What waits on the user (stopped runs, approvals, paused stories, autopilots):
    // a status-bar count, and the board's Inbox kept in sync.
    registerNeedsYou(
        context,
        revealCard,
        (items) => agenticKanbanProvider.broadcast({ type: 'kanban:inbox', items }),
    );
    // The process's next steps, listed in the board's Inbox.
    context.subscriptions.push(onNextUpRows((rows) => {
        agenticKanbanProvider.broadcast({ type: 'kanban:nextUp', ...boardNextUp(rows) });
        // Card pages show the project's Definition of Done; it changes with the artifacts too.
        agenticKanbanProvider.broadcast({ type: 'kanban:definitionOfDone', items: dodItemsForBoard(artifactStore.getState()) });
    }));
    // Live "what is the agent doing" line on running cards.
    context.subscriptions.push(agentProgress.event((p) => agenticKanbanProvider.broadcast({ type: 'kanban:progress', ...p })));
    // Developer hub: project context, metrics, release notes, GitHub Issues sync, story CodeLens.
    registerDevHubCommands(context, artifactStore, revealCard);
    // One key for the next useful thing: what waits on you, the top Next Up item, or a new board/task.
    registerDoNext(context, artifactStore, revealCard);
    // An existing codebase becomes a first board without a PRD.
    registerRepoToBoard(context, artifactStore);
    // A card from one line of text (Ctrl+Alt+Q), and from code in the editor.
    registerQuickTask(context, artifactStore);
    registerEditorCapture(context, artifactStore);
    registerAutopilots(context, (id) => epicOf(artifactStore, id), artifactStore as unknown as CardSource);
    // Skills agents can be given (Agents dialog); bundled ones ship in resources/_aac/skills.
    setBundledSkillsRoot(path.join(context.extensionPath, 'resources', '_aac', 'skills'));
    // Agents' board requests (notes, questions, proposals, handoffs, the lead's plan).
    registerBoardProtocol(context, artifactStore);
    // The lead agent (chief of staff): plans lead-owned epics and hands stories out.
    registerLeadCoordinator(context, artifactStore);
    const agentSessionsProvider = new AgentSessionsViewProvider(context.extensionUri);
    // Push the provider itself so its timer + singleton listeners are
    // cleared on extension deactivation (otherwise the 30 s heartbeat can
    // keep firing after the sidebar view is torn down).
    context.subscriptions.push(agentSessionsProvider);

    context.subscriptions.push(
        vscode.window.createTreeView('agileagentcanvas.artifactsTree', {
            treeDataProvider: artifactsTreeProvider,
            showCollapseAll: true
        }),
        vscode.window.createTreeView('agileagentcanvas.wizardSteps', {
            treeDataProvider: wizardStepsProvider
        }),
        vscode.window.registerWebviewViewProvider(
            AgenticKanbanViewProvider.viewType,
            agenticKanbanProvider
        ),
        // The canvas lives in an editor tab (openCanvasPanel). AgileAgentCanvasViewProvider
        // (a sidebar canvas) is not registered: package.json contributes no view for it,
        // and a registered-but-unreachable provider made New Idea post into nothing.
        vscode.window.registerWebviewViewProvider(
            AgentSessionsViewProvider.viewType,
            agentSessionsProvider
        )
    );
    // ── ACP + Lane Transition initialization (Epic 2) ─────────────────────
    const workflowExecutor = getWorkflowExecutor();
    initializeAcpSessionManager(workflowExecutor);
    initializeLaneTransitionEngine(artifactStore, workflowExecutor);
    initializeKanbanOrchestrator(artifactStore, workflowExecutor, terminalExecutor);

    // ── Agent-to-Agent Message Bus initialization ──────────────────────
    // The agent message bus, registry, and handoff negotiation service are
    // initialized as singletons. Subscribe to system events for observability.
    agentMessageBus.subscribe('extension', 'system.#', async (msg) => {
      logger.debug(`[Bus] System event: ${msg.topic} from ${msg.from}`);
    });
    logger.info('Agent Bus, Registry, and Handoff Negotiation initialized');

    // ── Trace Recorder initialization (Epic 3) ───────────────────────────
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath || '';
    const outputFolder = vscode.workspace.getConfiguration('agileagentcanvas').get<string>('outputFolder', '.agileagentcanvas-context');
    const tracesOutputPath = workspaceRoot ? path.join(workspaceRoot, outputFolder) : outputFolder;
    initializeTraceRecorder(tracesOutputPath);
    registerTraceCommands(context);
    registerA2ACommands(context);
    registerHarnessCommands(context);
    // The extension keeps no API keys; remove any left from older versions.
    void retireApiKeys(context);
    try {
        const swept = sweepStalePromptFiles(tracesOutputPath);
        if (swept > 0) logger.info(`Removed ${swept} stale staged prompt file(s)`);
    } catch (err) {
        logger.warn(`Prompt sweep failed: ${errMsg(err)}`);
    }
    logger.info('Trace Recorder and A2A Commands initialized');

    // ── Harness Policy Engine initialization (Epic 4) ─────────────────────
    // Built-in policies are auto-registered at module level. Load user-defined
    // policies from the workspace's .agileagentcanvas-context/policies/ directory.
    // Board status changes of Jira-fetched stories go back to Jira (opt-in setting).
    registerJiraStatusSync(context, artifactStore);

    // Loaded once the project is read (and again on project switch or a policy file save).
    watchUserPolicies(context, artifactStore, harnessEngine, skipped => {
        // Nothing enforces these: say so instead of letting them pass silently.
        const list = skipped.map(s => `"${s.id}" (policies/${s.file}): ${s.reason}`).join('; ');
        logger.warn(`User harness policies that never run: ${list}`);
        void vscode.window.showWarningMessage(
            `${skipped.length} harness ${skipped.length === 1 ? 'policy never runs' : 'policies never run'}: ${list}. Give each a regex to enforce it.`);
    });
    logger.info('Harness Policy Engine initialized');

    // Register commands
    context.subscriptions.push(
        vscode.commands.registerCommand('agileagentcanvas.openCanvas', () => {
            return openCanvasPanel(context, artifactStore);
        }),
        vscode.commands.registerCommand('agileagentcanvas.newProject', () => {
            return createNewProject(artifactStore);
        }),
        vscode.commands.registerCommand('agileagentcanvas.loadProject', () => {
            return loadExistingProject(artifactStore);
        }),
        vscode.commands.registerCommand('agileagentcanvas.exportArtifacts', () => {
            return exportArtifacts(artifactStore);
        }),
        vscode.commands.registerCommand('agileagentcanvas.importArtifacts', () => {
            return importArtifacts(artifactStore);
        }),
        vscode.commands.registerCommand('agileagentcanvas.syncToFiles', () => {
            return syncToFiles(artifactStore);
        }),
        vscode.commands.registerCommand('agileagentcanvas.goToStep', (stepId: string) => {
            return goToStep(stepId, artifactStore);
        }),
        vscode.commands.registerCommand('agileagentcanvas.selectArtifact', (type: string, id: string) => {
            selectArtifact(type, id, artifactStore);
            // Reveal the artifact on all open canvas panels
            openCanvasPanels.forEach(panel => {
                panel.webview.postMessage({ type: 'revealArtifact', id });
            });
        }),
        // An artifact's form in its own tab (board fix actions open test cases this way).
        // Returns false when the canvas has no card for it (test cases live inside their story's card).
        vscode.commands.registerCommand(OPEN_ARTIFACT_DETAIL_COMMAND, (id: string): boolean => {
            if (typeof id !== 'string') return false;
            const cards = buildArtifacts(artifactStore, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanStore.list());
            if (!cards.some((a: { id?: string }) => a.id === id)) return false;
            openDetailTab(id, context, artifactStore);
            return true;
        }),
        vscode.commands.registerCommand(SHOW_THREAD_COMMAND, async (arg: unknown) => {
            let id = threadTargetOf(arg);
            if (!id) {
                // From the palette: pick a card (search by id or title) rather than type an id.
                const cards = buildArtifacts(artifactStore, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanStore.list());
                const picked = await vscode.window.showQuickPick(threadPickItems(cards), {
                    placeHolder: 'Show the thread of which card? (type an id or a title)', matchOnDescription: true,
                });
                id = picked?.id ?? null;
            }
            if (!id) return;
            if (openCanvasPanels.length === 0) {
                // Shown when the new panel's React app says it is ready.
                // A panel that never reports ready must not show this card in some later panel.
                queueForNewPanel({ type: 'showThread', id });
                await openQueuedPanel();
                return;
            }
            openCanvasPanels[0].reveal();
            for (const panel of openCanvasPanels) void panel.webview.postMessage({ type: 'showThread', id });
        }),
        vscode.commands.registerCommand('agileagentcanvas.loadDemoData', () => {
            return loadDemoData(artifactStore);
        }),
        // Workflow session commands (triggered by chat buttons)
        vscode.commands.registerCommand('agileagentcanvas.continueWorkflow', (_sessionId?: string) => {
            return openChat(`@agileagentcanvas /continue`);
        }),
        vscode.commands.registerCommand('agileagentcanvas.workflowStatus', (_sessionId?: string) => {
            return openChat(`@agileagentcanvas /status`);
        }),
        vscode.commands.registerCommand('agileagentcanvas.cancelWorkflow', (_sessionId?: string) => {
            const executor = getWorkflowExecutor();
            executor.cancelSession();
            vscode.window.showInformationMessage('Workflow session cancelled.');
        }),
        // Execute a specific workflow step with dependency checking
        vscode.commands.registerCommand('agileagentcanvas.executeWorkflowStep', async (
            artifactType: string,
            artifactId: string,
            stepId: string,
            chatCommand: string,
            dependsOn?: string[],
            completionStatus?: Record<string, string>
        ) => {
            await executeWorkflowStep(artifactType, artifactId, stepId, chatCommand, dependsOn, completionStatus, artifactStore);
        }),
        // Install BMAD framework to IDE (Cursor, Claude Code, Windsurf, Copilot, Antigravity)
        vscode.commands.registerCommand('agileagentcanvas.installToIde', () => {
            return installToIde(context.extensionPath);
        }),
        // Fetch from Jira — read epics and stories from a Jira Cloud project
        vscode.commands.registerCommand('agileagentcanvas.fetchFromJira', () => {
            const jiraCommands = new JiraCommands(artifactStore);
            return jiraCommands.handleFetchFromJira();
        }),
        // Release all stale concurrency locks (recover from killed terminals)
        vscode.commands.registerCommand('agileagentcanvas.releaseLocks', async () => {
          const locks = concurrencyQueue.listLocks();
          if (locks.length === 0) {
            vscode.window.showInformationMessage('No stale locks found.');
            return;
          }
          concurrencyQueue.releaseAll();
          vscode.window.showInformationMessage(
            `Released ${locks.length} stale concurrency lock(s): ${locks.map(l => l.artifactId).join(', ')}`
          );
        }),

        // ── codeburn commands ────────────────────────────────────────────────
        vscode.commands.registerCommand('agileagentcanvas.codeburn.menu', () => {
            const cb = new CodeburnCommands();
            return cb.handleMenu().finally(() => refreshCodeburnStatusBar());
        }),
        vscode.commands.registerCommand('agileagentcanvas.codeburn.bootstrap', async () => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? '';
            if (!root) { return vscode.window.showWarningMessage('No workspace open.'); }
            const { bootstrapCodeburn } = await import('./integrations/codeburn/codeburn-bootstrap.js');
            await bootstrapCodeburn(root);
            refreshCodeburnStatusBar();
        }),
        vscode.commands.registerCommand('agileagentcanvas.codeburn.dashboard', () => {
            const cb = new CodeburnCommands();
            return cb.openDashboard().finally(() => refreshCodeburnStatusBar());
        }),
        vscode.commands.registerCommand('agileagentcanvas.codeburn.report', () => {
            const cb = new CodeburnCommands();
            return cb.showReport().finally(() => refreshCodeburnStatusBar());
        }),
        vscode.commands.registerCommand('agileagentcanvas.codeburn.models', () => {
            const cb = new CodeburnCommands();
            return cb.showModels().finally(() => refreshCodeburnStatusBar());
        }),
        vscode.commands.registerCommand('agileagentcanvas.codeburn.optimize', () => {
            const cb = new CodeburnCommands();
            return cb.runOptimize().finally(() => refreshCodeburnStatusBar());
        }),
        vscode.commands.registerCommand('agileagentcanvas.codeburn.compare', () => {
            const cb = new CodeburnCommands();
            return cb.openCompare().finally(() => refreshCodeburnStatusBar());
        }),
        vscode.commands.registerCommand('agileagentcanvas.codeburn.export', () => {
            const cb = new CodeburnCommands();
            return cb.exportJson().finally(() => refreshCodeburnStatusBar());
        }),
        // Set Jira API token securely in OS keychain
        vscode.commands.registerCommand('agileagentcanvas.setJiraToken', async () => {
            const token = await vscode.window.showInputBox({
                prompt: 'Enter your Atlassian API token',
                placeHolder: 'Paste your API token here…',
                password: true,
                ignoreFocusOut: true,
                validateInput: (v) => v.trim() ? undefined : 'Token cannot be empty'
            });
            if (!token) { return; }
            await JiraSecrets.setToken(token.trim());
            vscode.window.showInformationMessage('Jira API token saved securely to OS keychain.');
        }),
        // Clear the stored Jira API token from OS keychain
        vscode.commands.registerCommand('agileagentcanvas.clearJiraToken', async () => {
            const confirm = await vscode.window.showWarningMessage(
                'Remove the stored Jira API token from the OS keychain?',
                { modal: true },
                'Remove'
            );
            if (confirm === 'Remove') {
                await JiraSecrets.clearToken();
                vscode.window.showInformationMessage('Jira API token removed from OS keychain.');
            }
        }),
        // ── graphify commands ─────────────────────────────────────────────────
        vscode.commands.registerCommand('agileagentcanvas.graphify.bootstrap', () => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? '';
            if (!root) { return vscode.window.showWarningMessage('No workspace open.'); }
            return bootstrapGraphify(root, context.extensionPath).finally(() => refreshGraphifyStatusBar(root));
        }),
        vscode.commands.registerCommand('agileagentcanvas.graphify.update', () => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? '';
            if (!root) { return vscode.window.showWarningMessage('No workspace open.'); }
            return updateGraph(root).finally(() => refreshGraphifyStatusBar(root));
        }),
        vscode.commands.registerCommand('agileagentcanvas.graphify.rebuild', () => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? '';
            if (!root) { return vscode.window.showWarningMessage('No workspace open.'); }
            return rebuildGraph(root).finally(() => refreshGraphifyStatusBar(root));
        }),
        vscode.commands.registerCommand('agileagentcanvas.graphify.openReport', async () => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? '';
            if (!root) { return; }
            const status = detectGraphify(root);

            if (status.htmlReportPath) {
                // Open in the system browser — graph.html is a D3 visualization that loads
                // graph.json via fetch(); a webview panel can't serve local file requests.
                await vscode.env.openExternal(vscode.Uri.file(status.htmlReportPath));
                return;
            }

            // Fallback: open GRAPH_REPORT.md in VS Code markdown preview
            const reportUri = vscode.Uri.file(path.join(root, 'graphify-out', 'GRAPH_REPORT.md'));
            try {
                await vscode.commands.executeCommand('markdown.showPreviewToSide', reportUri);
            } catch {
                // Markdown extension not available — open as text
                await vscode.window.showTextDocument(reportUri);
            }
        }),
        vscode.commands.registerCommand('agileagentcanvas.graphify.installHook', () => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? '';
            return root ? installGraphifyHook(root) : vscode.window.showWarningMessage('No workspace open.');
        }),
        vscode.commands.registerCommand('agileagentcanvas.graphify.index', async () => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? '';
            if (!root) { return vscode.window.showWarningMessage('No workspace open.'); }
            // Re-clustering needs a graph: say what to do instead of passing on the CLI's error.
            if (!detectGraphify(root).graphPresent) {
                return vscode.window.showWarningMessage('No graphify graph found. Run "Bootstrap graphify" first.', 'Bootstrap graphify')
                    .then(choice => (choice ? vscode.commands.executeCommand('agileagentcanvas.graphify.bootstrap') : undefined));
            }
            const { runGraphify } = await import('./integrations/graphify/graphify-runner.js');
            const { GFY } = await import('./integrations/graphify/graphify-commands.js');
            // `index` was removed in graphify 0.7.16; `cluster-only` regenerates clustering + report
            const result = await runGraphify(GFY.clusterOnly(), { cwd: root });
            clearGraphifyCache(root);
            refreshGraphifyStatusBar(root);
            if (!result.success) {
                vscode.window.showWarningMessage(`graphify cluster-only failed: ${result.stderr}`);
            }
        }),
        vscode.commands.registerCommand('agileagentcanvas.graphify.openStatus', async () => {
            if (openCanvasPanels.length === 0) {
                // Canvas not open — open it first, then trigger the modal
                await openCanvasPanel(context, artifactStore);
                setTimeout(() => {
                    for (const panel of openCanvasPanels) {
                        panel.webview.postMessage({ type: 'showGraphifyModal' });
                    }
                }, 800);
            } else {
                for (const panel of openCanvasPanels) {
                    panel.webview.postMessage({ type: 'showGraphifyModal' });
                }
            }
        }),
        // Open the IDE chat panel (IDE-agnostic, optionally with a pre-filled query)
        vscode.commands.registerCommand('agileagentcanvas.openChatPanel', (query?: string) => {
            return openChat(query);
        }),
        vscode.commands.registerCommand('agileagentcanvas.generateVisualPlan', () => {
            return openChat('@agileagentcanvas /visual-plan');
        }),
        vscode.commands.registerCommand('agileagentcanvas.openVisualPlan', (planId?: string) => {
            return openVisualPlanPanel(context, artifactStore, typeof planId === 'string' ? planId : undefined);
        }),
        // Ask Agent — open the Ask modal on the canvas (triggered by Ctrl+Shift+A)
        vscode.commands.registerCommand('agileagentcanvas.askAgent', () => {
            // Post to all open canvas panels; the webview will open the Ask modal
            openCanvasPanels.forEach(panel => {
                panel.webview.postMessage({ type: 'openAskModal' });
            });
            // If no canvas is open, open one first then trigger the modal
            if (openCanvasPanels.length === 0) {
                openCanvasPanel(context, artifactStore).then(() => {
                    // Give the panel a moment to initialize before sending the message
                    setTimeout(() => {
                        openCanvasPanels.forEach(panel => {
                            panel.webview.postMessage({ type: 'openAskModal' });
                        });
                    }, 500);
                });
            }
        }),
        // New Idea — open the Ideas drawer and focus the quick-capture input
        // (triggered by Ctrl+Alt+I). Mirrors askAgent's broadcast pattern.
        vscode.commands.registerCommand('agileagentcanvas.newIdea', async () => {
            const post = () => {
                openCanvasPanels.forEach(panel => {
                    panel.webview.postMessage({ type: 'openIdeasDrawer', focus: 'capture' });
                });
            };
            if (openCanvasPanels.length === 0) {
                // Sent when the new panel's app is ready, not after a guessed delay.
                queueForNewPanel({ type: 'openIdeasDrawer', focus: 'capture' });
                await openQueuedPanel();
            } else {
                post();
            }
        }),
        // Migration commands — extract inline stories to files
        vscode.commands.registerCommand('agileagentcanvas.migrateToRefArch', async () => {
            const confirm = await vscode.window.showWarningMessage(
                'This will extract inline stories from epics.json to standalone files and replace them with refs. A backup will be created. Continue?',
                { modal: true },
                'Migrate'
            );
            if (confirm !== 'Migrate') return;
            const result = await artifactStore.migrateToReferenceArchitecture();
            if (result.success) {
                vscode.window.showInformationMessage(result.summary, { modal: true });
            } else {
                vscode.window.showErrorMessage(result.summary);
            }
        }),
        vscode.commands.registerCommand('agileagentcanvas.restorePreMigration', async () => {
            const confirm = await vscode.window.showWarningMessage(
                'This will restore epics.json from the pre-migration backup. Continue?',
                { modal: true },
                'Restore'
            );
            if (confirm !== 'Restore') return;
            const result = await artifactStore.restorePreMigrationBackup();
            if (result.success) {
                vscode.window.showInformationMessage(result.summary);
            } else {
                vscode.window.showErrorMessage(result.summary);
            }
        }),
        vscode.commands.registerCommand('agileagentcanvas.cleanupStaleMarkdown', async () => {
            const outputUri = workspaceResolver.getActiveOutputUri();
            if (!outputUri) {
                vscode.window.showWarningMessage('No active project to clean up.');
                return;
            }
            const result = await cleanupStaleMarkdownFiles(outputUri);
            if (result.count > 0) {
                vscode.window.showInformationMessage(`Renamed ${result.count} stale markdown file(s) to .md.bak.`);
            } else {
                vscode.window.showInformationMessage('No stale markdown files found.');
            }
        })
    );

    // Listen for artifact changes and update views
    artifactStore.onDidChangeArtifacts(() => {
        artifactsTreeProvider.refresh();
        wizardStepsProvider.refresh();
        // Issue #21: re-seed the scheduler with the fresh story universe so a
        // card drag into ready-for-dev is picked up by the next tick (and a
        // drag out of ready-for-dev removes it from consideration).
        const fresh = buildArtifacts(artifactStore, workspaceRoot, visualPlanStore.list())
            .filter((a: any) => a.type === 'story')
            .map((a: any) => ({ id: a.id, status: a.status, priority: a.priority }));
        autoScheduler.setStories(fresh as Array<{ id: string; status: string; priority?: string }>);
    });

    // Visual plans live in a separate store (visualPlanStore), so an
    // artifactStore change does NOT fire when a plan is generated, approved, or
    // has changes requested. Refresh every open canvas panel on plan changes so
    // a newly generated ◆ Plan card (and its dashed ghost cards) appears without
    // requiring a VS Code reload. Mirrors the artifactStore subscriber above.
    visualPlanStore.onDidChange(() => {
        for (const panel of openCanvasPanels) {
            try { sendArtifactsToPanel(panel, artifactStore); } catch { /* panel disposed */ }
        }
    });

    // Next Up recomputes on a timer after each change; re-send so the
    // canvas's Next up chips match it.
    const stopNextUpRefresh = onLatestNextUpRows(() => {
        for (const panel of openCanvasPanels) {
            try { sendArtifactsToPanel(panel, artifactStore); } catch { /* panel disposed */ }
        }
    });
    context.subscriptions.push({ dispose: stopNextUpRefresh });

    // Watch the plans/ dir so plan files written by an EXTERNAL terminal agent
    // (the dropdown "Plan" path for Claude Code / OMP / …) are ingested and
    // rendered as cards live, without a reload.
    context.subscriptions.push(visualPlanStore.watchPlansDir());

    // Reusable broadcast to all live canvas panels + the Agentic Kanban view.
    const broadcastToWebviews = (message: unknown): void => {
        for (const panel of openCanvasPanels) {
            try { panel.webview.postMessage(message); } catch { /* panel disposed */ }
        }
        try { agenticKanbanProvider.broadcast(message); } catch { /* view not visible */ }
    };

    // Wire Visual Plan generation UNCONDITIONALLY — independent of the autonomy
    // stack, which only starts once an output folder exists. This makes the
    // "Plan" buttons work even in a brand-new project with no
    // .agileagentcanvas-context folder yet. Idempotent: start() calling it
    // again is a no-op.
    autonomyLifecycle.ensureVisualPlanWiring(artifactStore, context.extensionPath, broadcastToWebviews);

    // ── Workspace resolver: centralized active-project management ───────
    workspaceResolver = new WorkspaceResolver(context);
    context.subscriptions.push(workspaceResolver);

    // Initialize resolver (checks workspaceState, scans folders, shows picker if needed)
    // then auto-load artifacts from the resolved folder.
    workspaceResolver.initialize().then(async () => {
        const outputUri = workspaceResolver.getActiveOutputUri();
        // Seed the Ideas store with whatever project is active at activation.
        if (outputUri) {
            await ideaStore.setFolder(outputUri);
        }
        if (outputUri) {
            try {
                await vscode.workspace.fs.stat(outputUri);
                await artifactStore.loadFromFolder(outputUri);
                logger.info(`Auto-loaded project from: ${outputUri.fsPath}`);

                // ── Restore interrupted execution state from traces ──────
                // Now that artifacts are loaded, scan traces and push agent
                // state to the kanban so the user can see which artifacts
                // were mid-execution and resume or abandon them.
                // Then say in one line what happened while the project was closed
                // (the restored runs are announced there, not as separate toasts).
                restoreInterruptedSessions(agenticKanbanProvider)
                  .catch(err => {
                    logger.warn(`Failed to restore interrupted sessions: ${err instanceof Error ? err.message : String(err)}`);
                    return 0;
                  })
                  .then(restored => showWelcomeBack(restored, needsYouList))
                  .catch(err => logger.warn(`Welcome-back summary failed: ${err instanceof Error ? err.message : String(err)}`));

                // ── Start the Autonomy lifecycle (#21) ─────────────────
                // After artifacts are loaded we know the story universe, so
                // we can seed the scheduler and start the autonomy stack.
                const stories = buildArtifacts(artifactStore, workspaceRoot)
                    .filter((a: any) => a.type === 'story')
                    .map((a: any) => ({ id: a.id, status: a.status, priority: a.priority }));

                autonomyLifecycle.configure(
                    {
                        broadcast: broadcastToWebviews,
                        outputFolder: tracesOutputPath,
                        extensionPath: context.extensionPath,
                    },
                    artifactStore
                );
                // Seed the scheduler with current stories
                autoScheduler.setStories(stories as Array<{ id: string; status: string; priority?: string }>);
                autonomyLifecycle.refreshSchedulerStories(stories);
                autonomyLifecycle.start();
                logger.info('Autonomy lifecycle started');

            } catch {
                logger.info(`Output folder not found (new project?): ${outputUri.fsPath}`);
                // A code folder with no board yet: offer to draft one from the repo.
                void offerRepoToBoard(context).catch(err => logger.warn(`Repo-to-board offer failed: ${err instanceof Error ? err.message : String(err)}`));
            }

            // Set context key so the Agentic Kanban view shows in the sidebar.
            // This must fire even when the output folder doesn't exist yet
            // (e.g., fresh install before first project creation).
            vscode.commands.executeCommand('setContext', 'agileagentcanvas.hasProject', true);

            // One-time migration: rename stale markdown companions from pre-dual era.
            // Only runs when the output folder actually exists on disk.
            const MIGRATION_KEY = 'staleMarkdownMigrationV1';
            if (!context.globalState.get(MIGRATION_KEY)) {
                const result = await cleanupStaleMarkdownFiles(outputUri);
                if (result.count > 0) {
                    logger.info(`[Migration] Renamed ${result.count} stale markdown file(s) to .md.bak`);
                }
                await context.globalState.update(MIGRATION_KEY, true);
            }
        }

        // Artifact files changed outside VS Code: reload by itself when nothing is unsaved.
        // Reload only when nothing is in flight: autoSync on (edits are saved as they
        // happen), no save or load running, and no change in memory in the last moments
        // (an edit being made right now).
        const QUIET_BEFORE_RELOAD_MS = 2000;
        const autoReloadOn = () => {
            const config = vscode.workspace.getConfiguration('agileagentcanvas');
            return config.get<boolean>('autoReloadExternalChanges', true) && config.get<boolean>('autoSync', true);
        };
        const canAutoReload = () => autoReloadOn()
                && !artifactStore.isSyncing()
                && !artifactStore.isLoading()
                && Date.now() - artifactStore.lastChangeAt() > QUIET_BEFORE_RELOAD_MS;
        /** Why canAutoReload() said no, for the output log. */
        const autoReloadBlocker = () => {
            const config = vscode.workspace.getConfiguration('agileagentcanvas');
            if (!config.get<boolean>('autoReloadExternalChanges', true)) return 'auto-reload off';
            if (!config.get<boolean>('autoSync', true)) return 'autoSync off';
            if (artifactStore.isSyncing()) return 'a save is in flight';
            if (artifactStore.isLoading()) return 'a load is in flight';
            return `changed in memory ${Date.now() - artifactStore.lastChangeAt()} ms ago`;
        };
        const showReloadBadge = (filePath: string) => openCanvasPanels.forEach(panel => {
            panel.webview.postMessage({ type: 'externalArtifactsChanged', filePath });
        });
        let lastExternalFile = '';
        const externalReloader = new ExternalReloader({
            reload: () => reloadArtifactsFromDisk(artifactStore),
            canReload: canAutoReload,
            // Could not reload after all (an edit came in): never drop the change silently.
            onSkipped: () => {
                acOutput.appendLine(`[FileWatcher] Could not reload automatically (${autoReloadBlocker()}); showing the reload badge`);
                showReloadBadge(lastExternalFile);
            },
            onError: (err) => logger.warn(`[FileWatcher] Automatic reload failed: ${errMsg(err)}`),
        });
        context.subscriptions.push(externalReloader);

        // Set up the file watcher AFTER the resolver has determined the active folder
        setupFileWatcher(artifactStore, context, (filePath) => {
            // Our own save (the file is as our last write left it), or — when that can't be
            // told (a delete) — anything while a save is in flight.
            const origin = changeOrigin(filePath);
            if (origin === 'own' || (origin === 'unknown' && artifactStore.isSyncing())) {
                logger.debug(`[FileWatcher] Suppressed self-write notification: ${filePath}`);
                return;
            }
            // The board's own state (sessions, queues, run output) is not an artifact change.
            if (isBoardStateFile(filePath)) return;
            // Reloading by itself (or the echo of our own reload): no badge.
            // Otherwise the badge asks the user to reload.
            if (autoReloadOn()) {
                lastExternalFile = filePath;
                const result = externalReloader.notify();
                acOutput.appendLine(`[FileWatcher] Outside change, ${result === 'scheduled' ? 'reloading shortly' : 'reload already running'}: ${filePath}`);
                return;
            }
            acOutput.appendLine(`[FileWatcher] Outside change, reload badge (automatic reload is off): ${filePath}`);
            showReloadBadge(filePath);
        });

        // Send detected project count to all open canvas panels (for switch button visibility)
        const detected = workspaceResolver.getDetectedProjects();
        openCanvasPanels.forEach(panel => {
            panel.webview.postMessage({ type: 'detectedProjectCount', count: detected.length });
        });
    });

    // React to project switches — reload store & re-point file watcher
    workspaceResolver.onDidChangeActiveProject(async (project) => {
        logger.info(`[WorkspaceResolver] Project switched: ${project?.outputUri.fsPath ?? 'none'}`);
        artifactStore.clearProject();

        if (project) {
            try {
                await vscode.workspace.fs.stat(project.outputUri);
                await artifactStore.loadFromFolder(project.outputUri);
            } catch {
                logger.info(`[WorkspaceResolver] New project folder doesn't exist yet: ${project.outputUri.fsPath}`);
            }

            // Point the Ideas store at the same project folder — single source of truth
            // for "where files live today" across artifacts and ideas.
            await ideaStore.setFolder(project.outputUri);

            // Set context key on project switch
            vscode.commands.executeCommand('setContext', 'agileagentcanvas.hasProject', true);
        } else {
            // No active project — hide the Agentic Kanban view
            vscode.commands.executeCommand('setContext', 'agileagentcanvas.hasProject', false);
        }

        // Re-point file watcher
        resetFileWatcher(artifactStore, context, (filePath) => {
            if (artifactStore.isSyncing()) {
                logger.debug(`[FileWatcher] Suppressed self-write notification: ${filePath}`);
                return;
            }
            // The board's own state (sessions, queues, run output) is not an artifact change.
            if (isBoardStateFile(filePath)) return;
            openCanvasPanels.forEach(panel => {
                panel.webview.postMessage({ type: 'externalArtifactsChanged', filePath });
            });
        });

        // Update canvas with new project count
        const detected = workspaceResolver.getDetectedProjects();
        openCanvasPanels.forEach(panel => {
            panel.webview.postMessage({ type: 'detectedProjectCount', count: detected.length });
        });
    });

    // Listen for workspace folder additions/removals
    context.subscriptions.push(
        vscode.workspace.onDidChangeWorkspaceFolders(async (e) => {
            await workspaceResolver.onWorkspaceFoldersChanged(e);
        })
    );

    // Register the switch-project command
    context.subscriptions.push(
        vscode.commands.registerCommand('agileagentcanvas.switchProject', async () => {
            const switched = await workspaceResolver.promptSwitchProject();
            if (switched) {
                vscode.window.showInformationMessage(
                    `Switched to: ${workspaceResolver.getActiveProject()?.label ?? 'unknown'}`
                );
            }
        })
    );

    // Install the agent framework for the detected IDE only once the workspace has a project
    // (autoInstallIfNeeded checks): now, or when the first project is created or loaded.
    autoInstallIfNeeded(context.extensionPath);
    let installTimer: ReturnType<typeof setTimeout> | undefined;
    const installOnFirstProject = artifactStore.onDidChangeArtifacts(() => {
        // After the change is saved (a new project's folder appears on its first save).
        if (installTimer) clearTimeout(installTimer);
        installTimer = setTimeout(() => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            const outputFolder = vscode.workspace.getConfiguration('agileagentcanvas').get<string>('outputFolder', '.agileagentcanvas-context');
            if (!root || !fs.existsSync(path.join(root, outputFolder))) return;
            installOnFirstProject.dispose();
            void autoInstallIfNeeded(context.extensionPath);
        }, 2000);
    });
    context.subscriptions.push(installOnFirstProject, { dispose: () => { if (installTimer) clearTimeout(installTimer); } });

    // Listen for codeburn.path changes and invalidate the detector cache
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('agileagentcanvas.codeburn.path')) {
                // eslint-disable-next-line @typescript-eslint/no-var-requires -- intentional lazy load: avoids a load-order cycle and keeps it off the activation path
                const { clearCodeburnCache } = require('./integrations/codeburn/codeburn-detector.js');
                const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
                if (root) { clearCodeburnCache(root); }
                refreshCodeburnStatusBar();
            }
            if (e.affectsConfiguration('agileagentcanvas.codeburn.enabled')) {
                refreshCodeburnStatusBar();
            }
        })
    );
    // ── graphify: optional auto-bootstrap prompt ───────────────────────────────
    createGraphifyStatusBar(context);

    // ── codeburn: status bar (Menu Bar equivalent) ──────────────────────────────
    createCodeburnStatusBar(context);

    const autoBootstrap = vscode.workspace
        .getConfiguration('agileagentcanvas')
        .get<boolean>('graphify.autoBootstrapOnNewProject', false);

    if (autoBootstrap && vscode.workspace.isTrusted) {
        const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
        if (root) {
            const status = detectGraphify(root);
            // "Not now" is remembered for this workspace: asking at every start is noise.
            const DECLINED_KEY = 'graphify.bootstrapDeclined';
            // Only where there are artifacts, as the prompt says (not in an empty folder).
            const outputFolder = vscode.workspace.getConfiguration('agileagentcanvas').get<string>('outputFolder', '.agileagentcanvas-context');
            const hasArtifacts = (() => { try { return fs.readdirSync(path.join(root, outputFolder)).some((f: string) => f.endsWith('.json') || !f.includes('.')); } catch { return false; } })();
            if (hasArtifacts && status.recommendation === 'bootstrap' && !context.workspaceState.get<boolean>(DECLINED_KEY)) {
                // Fire-and-forget toast — user can dismiss
                vscode.window.showInformationMessage(
                    'Agile Agent Canvas: This workspace has BMAD artifacts but no graphify knowledge graph. ' +
                    'Bootstrap graphify for graph-aware AI assistance?',
                    'Bootstrap',
                    'Not now'
                ).then(choice => {
                    if (choice === 'Bootstrap') {
                        // User already confirmed via toast — skip the redundant modal inside bootstrap
                        bootstrapGraphify(root, context.extensionPath, { silent: true });
                    } else if (choice === 'Not now') {
                        void context.workspaceState.update(DECLINED_KEY, true);
                    }
                });
            }
        }
    }

    // ── graphify: auto-update on save (opt-in) ────────────────────────────────
    const autoUpdate = vscode.workspace
        .getConfiguration('agileagentcanvas')
        .get<boolean>('graphify.autoUpdateOnSave', false);

    if (autoUpdate) {
        const rootFolder = vscode.workspace.workspaceFolders?.[0];
        if (rootFolder) {
            let autoUpdateTimer: ReturnType<typeof setTimeout> | undefined;
            // Scope the watcher to the workspace folder to avoid firing on extension host files
            const graphifyWatcher = vscode.workspace.createFileSystemWatcher(
                new vscode.RelativePattern(rootFolder, '**/*.{ts,js,py,go,rs,java,cs,rb,md}'),
                false, false, true  // only create/change events, not delete
            );
            const outputFolderName = vscode.workspace.getConfiguration('agileagentcanvas').get<string>('outputFolder', '.agileagentcanvas-context');
            // One update at a time: saves during a slow update queue one more run,
            // instead of stacking parallel updates (and their notifications).
            const autoUpdateGraph = singleFlight(async () => {
                const root = rootFolder.uri.fsPath;
                if (!detectGraphify(root).graphPresent) return;
                clearGraphifyCache(root);
                await updateGraph(root, { quiet: true });
            });
            // graphify's own output, board artifacts, agent worktrees and backups
            // never reach the graph, so they don't start an update.
            const onSourceChange = (uri: vscode.Uri) => {
                if (!changeAffectsGraph(uri.fsPath, outputFolderName)) { return; }
                if (autoUpdateTimer) { clearTimeout(autoUpdateTimer); }
                autoUpdateTimer = setTimeout(() => { void autoUpdateGraph(); }, 5000);
            };
            graphifyWatcher.onDidChange(onSourceChange);
            graphifyWatcher.onDidCreate(onSourceChange);
            context.subscriptions.push(graphifyWatcher);
        }
    }

    // Real-VS-Code smoke runs only (a development/test host that scripts/smoke
    // started, see smoke-hooks.ts): hand the board a message as its webview
    // would, and return what the board sends back.
    if (smokeHooksOn()) {
        return {
            smokeBoardMessage: async (message: { type: string; [key: string]: unknown }): Promise<unknown[]> => {
                const sent: unknown[] = [];
                const webview = { postMessage: async (m: unknown) => { sent.push(m); return true; } } as unknown as vscode.Webview;
                await handleAgenticKanbanMessage(message, artifactStore, context.extensionUri, webview);
                return sent;
            },
            /** Raise an approval checkpoint as a run would; resolves with the user's answer. */
            smokeRequestApproval: async (artifactId: string): Promise<boolean> => {
                const { kanbanOrchestrator } = await import('./workflow/kanban-orchestrator.js');
                const orchestrator = kanbanOrchestrator as unknown as { requestApproval(id: string, workflowId: string, failures: unknown[]): Promise<boolean> };
                return orchestrator.requestApproval(artifactId, 'dev-story', [{ policyId: 'smoke', failures: ['Smoke approval'], severity: 'warning' }]);
            },
        };
    }
    return undefined;
}

async function openCanvasPanel(context: vscode.ExtensionContext, store: ArtifactStore) {
    const panel = vscode.window.createWebviewPanel(
        'agileagentcanvasCanvas',
        'Agile Agent Canvas',
        vscode.ViewColumn.One,
        {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [
                vscode.Uri.joinPath(context.extensionUri, 'webview-ui', 'build')
            ]
        }
    );

    panel.webview.html = getCanvasWebviewContent(panel.webview, context.extensionUri);

    openCanvasPanels.push(panel);
    panel.onDidDispose(() => {
        const index = openCanvasPanels.indexOf(panel);
        if (index >= 0) {
            openCanvasPanels.splice(index, 1);
        }
    });

    // Set up message passing between webview and extension
    panel.webview.onDidReceiveMessage(
        async (message) => {
            logger.debug('Extension received message from webview:', message.type);

            // Shared handlers (catalogue, common, agentic-kanban)
            if (await handleCatalogueWebviewMessage(message, panel.webview)) {
                return;
            }
            if (await handleCommonWebviewMessage(message, store, context.extensionUri, '[Panel]', panel.webview)) {
                return;
            }
            if (await handleAgenticKanbanMessage(message, store, context.extensionUri, panel.webview)) {
                return;
            }

            // Host-specific cases that need panel or context references
            switch (message.type) {
                case 'ready':
                    // React app is ready, send artifacts
                    logger.debug('Webview ready, sending artifacts...');
                    sendArtifactsToPanel(panel, store);
                    for (const pending of pendingPanelMessages) void panel.webview.postMessage(pending);
                    pendingPanelMessages = [];
                    // Send elicitation methods (bundled with extension)
                    {
                        const methods = loadElicitationMethods(context.extensionUri);
                        logger.debug(`[Panel] Sending ${methods.length} elicitation methods to webview`);
                        panel.webview.postMessage({ type: 'elicitationMethods', methods });
                    }
                    // Send BMM workflows (bundled with extension under resources/)
                    {
                        const workflows = loadBmmWorkflows(context.extensionUri.fsPath + '/resources');
                        logger.debug(`[Panel] Sending ${workflows.length} BMM workflows to webview`);
                        panel.webview.postMessage({ type: 'bmmWorkflows', workflows });
                    }
                    // Send current output format setting to webview
                    {
                        const outputFormat = vscode.workspace.getConfiguration('agileagentcanvas').get<string>('outputFormat', 'dual');
                        panel.webview.postMessage({ type: 'outputFormat', format: outputFormat });
                    }
                    // Send any load-time schema validation issues to webview
                    {
                        const issues = store.getLoadValidationIssues();
                        if (issues.length > 0) {
                            logger.warn(`[Panel] Sending ${issues.length} schema issue(s) to webview`);
                            panel.webview.postMessage({ type: 'schemaIssues', issues });
                        }
                    }
                    // Send initial ideas list (active + archived)
                    panel.webview.postMessage({
                        type: 'ideasList',
                        ideas: ideaStore.list(),
                        archived: ideaStore.listArchived(),
                        projectReady: ideaStore.hasFolder(),
                    });
                    break;
                case 'addArtifact':
                    // Handle adding new artifacts - create, select, and open in edit mode
                    await handleAddArtifact(message.artifactType, panel, store, message.parentId);
                    break;
                case 'selectArtifact':
                    // Handle artifact selection - update the store to trigger workflow panel refresh
                    if (message.id) {
                        // Determine type by looking up the artifact in the store (covers all types)
                        const found = store.findArtifactById(message.id);
                        const type = found?.type ?? 'epic';
                        selectArtifact(type, message.id, store);
                    } else {
                        store.clearSelection();
                    }
                    break;

                // ── Ideas drawer messages — parallel to canvas-view-provider's switch.
                // Shared singleton `ideaStore` ensures both code paths see the same data,
                // and IdeaStore fires onDidChange which fans out to all open panels.
                case 'createIdea': {
                    if (!ideaStore.hasFolder()) {
                        panel.webview.postMessage({
                            type: 'ideaError',
                            error: 'No active project folder. Open or create a project first — ideas save to <project>/ideas/.',
                        });
                        break;
                    }
                    await ideaStore.create({
                        title: String(message.title ?? 'Untitled idea'),
                        body:  String(message.body  ?? ''),
                        color: (message.color ?? 'yellow') as any,
                    });
                    // Fire to ALL open panels so multi-panel setups stay in sync.
                    openCanvasPanels.forEach(p => p.webview.postMessage({
                        type: 'ideasList',
                        ideas: ideaStore.list(),
                        archived: ideaStore.listArchived(),
                        projectReady: ideaStore.hasFolder(),
                    }));
                    break;
                }
                case 'updateIdea':
                case 'archiveIdea':
                case 'restoreIdea':
                case 'deleteIdea': {
                    if (!ideaStore.hasFolder()) {
                        panel.webview.postMessage({ type: 'ideaError', error: 'No active project folder.' });
                        break;
                    }
                    const map = {
                        updateIdea:  (id: string) => ideaStore.update(id, { title: message.title, body: message.body, color: message.color }),
                        archiveIdea: (id: string) => ideaStore.archive(id),
                        restoreIdea: (id: string) => ideaStore.restore(id),
                        deleteIdea:  (id: string) => ideaStore.delete(id),
                    } as const;
                    await map[message.type as 'updateIdea'](String(message.id));
                    openCanvasPanels.forEach(p => p.webview.postMessage({
                        type: 'ideasList',
                        ideas: ideaStore.list(),
                        archived: ideaStore.listArchived(),
                        projectReady: ideaStore.hasFolder(),
                    }));
                    break;
                }
                case 'reloadArtifacts':
                    await reloadArtifactsFromDisk(store);
                    break;
                case 'loadSampleProject':
                    await loadSampleProject(store, context.extensionUri);
                    break;
                case 'repoToBoard':
                    await vscode.commands.executeCommand('agileagentcanvas.repoToBoard');
                    break;
                case 'openDetailTab':
                    if (message.artifactId) {
                        openDetailTab(message.artifactId, context, store);
                    }
                    break;
                case 'switchProject':
                    {
                        const switched = await workspaceResolver.promptSwitchProject();
                        if (switched) {
                            vscode.window.showInformationMessage(
                                `Switched to: ${workspaceResolver.getActiveProject()?.label ?? 'unknown'}`
                            );
                        }
                    }
                    break;
            }
        },
        undefined,
        context.subscriptions
    );

    // Update webview when artifacts change; dispose listener when panel closes
    const artifactSubscription = store.onDidChangeArtifacts(() => {
        sendArtifactsToPanel(panel, store);
    });
    panel.onDidDispose(() => {
        artifactSubscription.dispose();
    }, null, context.subscriptions);

    // Also send artifacts after a short delay (in case 'ready' message is missed)
    const sendTimeout = setTimeout(() => {
        sendArtifactsToPanel(panel, store);
    }, 500);
    panel.onDidDispose(() => {
        clearTimeout(sendTimeout);
    }, null, context.subscriptions);
}

/** The plan's own tab: `planId` (or the first plan) and, live, every change to it. */
async function openVisualPlanPanel(context: vscode.ExtensionContext, store: ArtifactStore, planId?: string): Promise<void> {
    const panel = vscode.window.createWebviewPanel(
        'agileagentcanvasVisualPlan',
        'Visual Plan',
        vscode.ViewColumn.Beside,
        {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [
                vscode.Uri.joinPath(context.extensionUri, 'webview-ui', 'build')
            ]
        }
    );

    panel.webview.html = getVisualPlanHtml(panel.webview, context.extensionUri);

    panel.webview.onDidReceiveMessage(async (message) => {
        logger.debug(`[VisualPlanPanel] Received: ${message.type}`);
        if (await handleAgenticKanbanMessage(message, store, context.extensionUri, panel.webview)) return;
        if (await handleCommonWebviewMessage(message, store, context.extensionUri, '[VisualPlanPanel]', panel.webview)) return;
    }, undefined, context.subscriptions);

    // The plan asked for, first; the list only when none was named or it is gone.
    const focused = planId ? visualPlanService.get(planId) : undefined;
    panel.webview.postMessage(focused
        ? { type: 'visualPlan:ready', plan: focused }
        : { type: 'visualPlan:list:result', plans: visualPlanService.list() });

    // Plans an agent writes, settles or retries reach the tab without reopening it.
    const planChanges = visualPlanStore.onDidChange((plans) => {
        try { panel.webview.postMessage({ type: 'visualPlan:changed', plans }); } catch { /* disposed */ }
    });
    panel.onDidDispose(() => planChanges.dispose(), null, context.subscriptions);

    // Subscribe to plan events so the pop-out stays in sync with new plans
    const onReady = (plan: any) => {
        try { panel.webview.postMessage({ type: 'visualPlan:ready', plan }); } catch { /* disposed */ }
    };
    const onError = (_plan: any, error: string) => {
        try { panel.webview.postMessage({ type: 'visualPlan:error', error }); } catch { /* disposed */ }
    };
    visualPlanService.on('ready', onReady);
    visualPlanService.on('failed', onError);
    panel.onDidDispose(() => {
        visualPlanService.off('ready', onReady);
        visualPlanService.off('failed', onError);
    }, null, context.subscriptions);
}

function getVisualPlanHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
    const buildPath = vscode.Uri.joinPath(extensionUri, 'webview-ui', 'build');
    const scriptUri = webviewAssetUri(webview, vscode.Uri.joinPath(buildPath, 'assets', 'index.js'));
    const styleUri = webviewAssetUri(webview, vscode.Uri.joinPath(buildPath, 'assets', 'index.css'));

    const csp = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data:;`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <link rel="stylesheet" href="${styleUri}">
    <title>Visual Plan</title>
</head>
<body>
    <script>console.log('[webview:inline:visualplan] readyState='+document.readyState);window.onerror=function(m,s,l,c,e){console.error('[webview:onerror]',m,'at',s+':'+l+':'+c,e&&e.stack);var el=document.getElementById('root');if(el)el.innerHTML+='<div style="padding:8px;margin:4px;background:#400;color:#faa;font-size:11px;font-family:monospace;white-space:pre-wrap">EARLY ERROR: '+m+'<br>'+s+':'+l+'</div>';return false;};</script>
    <script>window.__AC_MODE__ = 'visual-plan';</script>
    <div id="root"></div>
    <script src="${scriptUri}"></script>
</body>
</html>`;
}

function openDetailTab(artifactId: string, context: vscode.ExtensionContext, store: ArtifactStore): void {
    // If tab already open for this artifact, just reveal it
    const existing = detailTabs.get(artifactId);
    if (existing) {
        existing.reveal(vscode.ViewColumn.Beside);
        return;
    }

    // Look up artifact title for the tab label
    const artifacts = buildArtifacts(store, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanStore.list());
    const artifact = artifacts.find((a: any) => a.id === artifactId);
    const title = artifact ? `Detail: ${artifact.title || artifactId}` : `Detail: ${artifactId}`;

    const panel = vscode.window.createWebviewPanel(
        'agileagentcanvas.detailTab',
        title,
        vscode.ViewColumn.Beside,
        {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(context.extensionUri, 'webview-ui', 'build')
            ],
            retainContextWhenHidden: true
        }
    );

    panel.webview.html = getDetailTabHtml(panel.webview, context.extensionUri, artifactId);

    // Handle messages from the detail tab — delegate common cases to shared handler
    panel.webview.onDidReceiveMessage(async (message) => {
        acOutput.appendLine(`[DetailTab:${artifactId}] Received message: ${message.type}`);

        // Shared handler covers updateArtifact, deleteArtifact, refineWithAI,
        // breakDown, enhanceWithAI, elicitWithMethod, startDevelopment, launchWorkflow.
        if (await handleCatalogueWebviewMessage(message, panel.webview)) {
            return;
        }
        if (await handleCommonWebviewMessage(message, store, context.extensionUri, `[DetailTab:${artifactId}]`, panel.webview)) {
            return;
        }

        // Detail-tab-specific cases
        switch (message.type) {
            case 'ready':
                {
                    const allArtifacts = buildArtifacts(store, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanStore.list());
                    const art = allArtifacts.find((a: any) => a.id === artifactId);
                    if (art) {
                        panel.webview.postMessage({
                            type: 'loadArtifact',
                            artifact: art,
                            allArtifacts
                        });
                    }
                }
                break;
            case 'closeDetailTab':
                panel.dispose();
                break;
        }
    }, undefined, context.subscriptions);

    // Update detail tab when artifacts change
    const sub = store.onDidChangeArtifacts(() => {
        try {
            const allArtifacts = buildArtifacts(store, vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath, visualPlanStore.list());
            const art = allArtifacts.find((a: any) => a.id === artifactId);
            if (art) {
                panel.webview.postMessage({
                    type: 'loadArtifact',
                    artifact: art,
                    allArtifacts
                });
            }
        } catch { /* panel disposed */ }
    });

    // Clean up when panel is closed
    panel.onDidDispose(() => {
        detailTabs.delete(artifactId);
        sub.dispose();
        acOutput.appendLine(`[DetailTab:${artifactId}] Panel disposed`);
    }, null, context.subscriptions);

    detailTabs.set(artifactId, panel);
    acOutput.appendLine(`[Extension] Opened detail tab for: ${artifactId}`);
}

function getDetailTabHtml(webview: vscode.Webview, extensionUri: vscode.Uri, artifactId: string): string {
    const buildPath = vscode.Uri.joinPath(extensionUri, 'webview-ui', 'build');
    const scriptUri = webviewAssetUri(webview, vscode.Uri.joinPath(buildPath, 'assets', 'index.js'));
    const styleUri = webviewAssetUri(webview, vscode.Uri.joinPath(buildPath, 'assets', 'index.css'));


    const cspDetail = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data:; worker-src ${webview.cspSource}; connect-src ${webview.cspSource};`;
    acOutput.appendLine(`[DetailTab] CSP: ${cspDetail}`);

    const safeId = artifactId.replace(/['"\\<>]/g, '');
    return `<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="Content-Security-Policy" content="${cspDetail}">
        <link rel="stylesheet" href="${styleUri}">
        <title>AgileAgentCanvas Detail</title>
    </head>
    <body>
        <script>console.log('[webview:inline:detail] readyState='+document.readyState);window.onerror=function(m,s,l,c,e){console.error('[webview:onerror]',m,'at',s+':'+l+':'+c,e&&e.stack);var el=document.getElementById('root');if(el)el.innerHTML+='<div style="padding:8px;margin:4px;background:#400;color:#faa;font-size:11px;font-family:monospace;white-space:pre-wrap">EARLY ERROR: '+m+'<br>'+s+':'+l+'</div>';return false;};</script>
        <script>window.__AC_MODE__ = 'detail'; window.__AC_DETAIL_ID__ = '${safeId}';</script>
        <div id="root"></div>
        <script src="${scriptUri}"></script>
    </body>
    </html>`;
}

async function reloadArtifactsFromDisk(store: ArtifactStore): Promise<void> {
    const outputUri = workspaceResolver?.getActiveOutputUri();
    if (!outputUri) return;

    acOutput.appendLine('[Reload] Reloading artifacts from disk...');
    await store.loadFromFolder(outputUri);
    acOutput.appendLine('[Reload] Reload complete');
}

function getCanvasWebviewContent(webview: vscode.Webview, extensionUri: vscode.Uri): string {
    const scriptUri = webviewAssetUri(webview, vscode.Uri.joinPath(extensionUri, 'webview-ui', 'build', 'assets', 'index.js'));
    const styleUri = webviewAssetUri(webview, vscode.Uri.joinPath(extensionUri, 'webview-ui', 'build', 'assets', 'index.css'));


    const cspPanel = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-inline'; worker-src ${webview.cspSource}; connect-src ${webview.cspSource};`;
    acOutput.appendLine(`[Panel] CSP: ${cspPanel}`);

    return `<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="Content-Security-Policy" content="${cspPanel}">
        <link href="${styleUri}" rel="stylesheet">
        <title>AgileAgentCanvas</title>
    </head>
    <body>
        <div id="root"></div>
        <script>console.log('[webview:inline:panel] readyState='+document.readyState+', URL='+document.URL);window.onerror=function(m,s,l,c,e){console.error('[webview:onerror]',m,'at',s+':'+l+':'+c,e&&e.stack);var el=document.getElementById('root');if(el)el.innerHTML+='<div style="padding:8px;margin:4px;background:#400;color:#faa;font-size:11px;font-family:monospace;white-space:pre-wrap">EARLY ERROR: '+m+'<br>'+s+':'+l+'</div>';return false;};</script>
        <script src="${scriptUri}"></script>
    </body>
    </html>`;
}

function setupFileWatcher(
    store: ArtifactStore,
    context: vscode.ExtensionContext,
    notifyExternalChange: (filePath: string) => void
): void {
    const outputUri = workspaceResolver?.getActiveOutputUri();
    const wsFolder = workspaceResolver?.getActiveWorkspaceFolder();
    if (!outputUri || !wsFolder) return;

    // Extract the folder name from the output URI (last segment)
    const outputFolderName = outputUri.fsPath.replace(/\\/g, '/').split('/').pop() || '.agileagentcanvas-context';
    const pattern = new vscode.RelativePattern(
        wsFolder,
        `${outputFolderName}/**/*.{json,md,yaml,yml}`
    );

    fileWatcher = vscode.workspace.createFileSystemWatcher(pattern);

    /**
     * Debounced check: after a file-delete event, verify the context folder
     * still exists. When the entire folder is removed, VS Code fires an
     * onDidDelete for every file inside it; the debounce collapses those
     * into a single stat() call 300 ms after the last event.
     */
    const scheduleFolderExistenceCheck = () => {
        if (folderDeleteCheckTimer) {
            clearTimeout(folderDeleteCheckTimer);
        }
        folderDeleteCheckTimer = setTimeout(async () => {
            folderDeleteCheckTimer = undefined;
            try {
                await vscode.workspace.fs.stat(outputUri);
                // Folder still exists — individual file(s) were deleted, nothing more to do
            } catch {
                // Folder is gone — clear project state so canvas & panels go blank
                acOutput.appendLine(
                    `[FileWatcher] Context folder deleted: ${outputUri.fsPath} — clearing project`
                );
                store.clearProject();

                // Dispose the now-useless watcher
                if (fileWatcher) {
                    fileWatcher.dispose();
                    fileWatcher = undefined;
                }
            }
        }, 300);
    };

    fileWatcher.onDidChange(async (uri) => {
        if (uri.fsPath.endsWith('.json')) {
            acOutput.appendLine(`[FileWatcher] JSON file changed: ${uri.fsPath}`);
            // The chat's agent writing artifacts: the canvas reloads when its turn ends.
            if (!isAgentEditing()) notifyExternalChange(uri.fsPath);
        }
    });

    fileWatcher.onDidCreate(async (uri) => {
        if (uri.fsPath.endsWith('.json')) {
            acOutput.appendLine(`[FileWatcher] JSON file created: ${uri.fsPath}`);
            if (!isAgentEditing()) notifyExternalChange(uri.fsPath);
        }
    });

    fileWatcher.onDidDelete(async (uri) => {
        if (uri.fsPath.endsWith('.json')) {
            acOutput.appendLine(`[FileWatcher] JSON file deleted: ${uri.fsPath}`);
            if (!isAgentEditing()) notifyExternalChange(uri.fsPath);
        }
        // Whether .json or .md, schedule a folder-existence check.
        // If the whole folder was removed, this clears the project.
        scheduleFolderExistenceCheck();
    });

    context.subscriptions.push(fileWatcher);
}

/**
 * Dispose the existing file watcher and create a new one pointing at
 * the resolver's current active project folder.
 */
function resetFileWatcher(
    store: ArtifactStore,
    context: vscode.ExtensionContext,
    notifyExternalChange: (filePath: string) => void
): void {
    if (folderDeleteCheckTimer) {
        clearTimeout(folderDeleteCheckTimer);
        folderDeleteCheckTimer = undefined;
    }
    if (fileWatcher) {
        fileWatcher.dispose();
        fileWatcher = undefined;
    }
    setupFileWatcher(store, context, notifyExternalChange);
}

/**
 * Rename stale markdown companion files (.md) to .md.bak under the output folder.
 * Prevents the LLM from reading derived views as authoritative sources.
 */
async function cleanupStaleMarkdownFiles(folderUri: vscode.Uri): Promise<{ count: number }> {
    let count = 0;
    const walk = async (dir: vscode.Uri): Promise<void> => {
        let entries: [string, vscode.FileType][];
        try {
            entries = await vscode.workspace.fs.readDirectory(dir);
        } catch {
            return;
        }
        for (const [name, type] of entries) {
            const entryUri = vscode.Uri.joinPath(dir, name);
            if ((type & vscode.FileType.Directory) !== 0) {
                await walk(entryUri);
            } else if (name.endsWith('.md') && !name.endsWith('.md.bak')) {
                const bakUri = vscode.Uri.joinPath(dir, name + '.bak');
                try {
                    await vscode.workspace.fs.rename(entryUri, bakUri, { overwrite: true });
                    count++;
                    logger.info(`[Cleanup] Renamed ${name} → ${name}.bak`);
                } catch (e) {
                    logger.debug(`[Cleanup] Failed to rename ${name}: ${e}`);
                }
            }
        }
    };
    await walk(folderUri);
    return { count };
}

/** Put runs VS Code closed on back on their cards; returns how many were restored. */
async function restoreInterruptedSessions(kanbanProvider: AgenticKanbanViewProvider): Promise<number> {
  const traceRecorder = getTraceRecorder();
  const interrupted = await traceRecorder.scanInterruptedSessions();

  if (interrupted.length === 0) {
    logger.debug('[Restore] No interrupted sessions found');
    return 0;
  }

  logger.info(`[Restore] Found ${interrupted.length} interrupted session(s) — restoring agent state`);

  let restored = 0;
  for (const session of interrupted) {
    if (!session.artifactId) {
      logger.debug(`[Restore] Skipping session ${session.sessionId} — no artifact ID`);
      continue;
    }

    // Re-acquire the concurrency lock so the artifact can't be
    // picked up by another agent until the user resumes or abandons.
    const lockAcquired = concurrencyQueue.tryAcquire(
      session.artifactId,
      `resumed-${session.agentRole}`,
      session.sessionId
    );

    if (!lockAcquired) {
      // Another session already has this artifact locked — skip
      logger.debug(`[Restore] Skipping ${session.artifactId} — already locked`);
      continue;
    }

    kanbanProvider.sendAgentState(
      session.artifactId,
      {
        status: 'interrupted',
        agentRole: session.agentRole,
        sessionId: session.sessionId,
        startedAt: session.startedAt,
        workflowId: session.workflowId,
      },
      {
        locked: true,
        agentName: session.agentRole,
        since: session.startedAt,
      }
    );

    // Also list it under "needs you", so the status bar and Inbox show it.
    notifyNeedsYou(session.artifactId, 'stopped', 'Interrupted when VS Code closed', { quiet: true });
    restored++;
    logger.info(`[Restore] Restored agent state for ${session.artifactId} (${session.workflowId})`);
  }
  return restored;
}

export function deactivate() {
    // Agent CLIs writing a plan or drafting an agent would outlive VS Code on
    // Windows; stop them now (synchronously), like the window's other work.
    stopAllPlanAgents();
    cancelDraft();

    // Stop the Autonomy lifecycle (issue #21) so the health monitor, auto-
    // recovery listener, and scheduler webview controls all wind down.
    autonomyLifecycle.stop();

    // Cancel A2A polling before store dispose — poll callbacks access the store
    if (laneTransitionEngine) {
        laneTransitionEngine.cancelAllA2APolling();
    }
    if (folderDeleteCheckTimer) {
        clearTimeout(folderDeleteCheckTimer);
        folderDeleteCheckTimer = undefined;
    }
    if (fileWatcher) {
        fileWatcher.dispose();
    }
    if (artifactStore) {
        artifactStore.dispose();
    }
}

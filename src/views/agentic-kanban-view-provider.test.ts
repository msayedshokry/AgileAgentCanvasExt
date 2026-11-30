/**
 * Regression test — Bug: clicking any card action in the Agentic Kanban view
 * did nothing. Root cause: `AgenticKanbanViewProvider.onDidReceiveMessage`
 * only delegated to `handleAgenticKanbanMessage` and fell through to a default
 * local switch that handles only `agenticKanbanReady` — every other card
 * action (`startDevelopment`, `startDocumentation`, `refineWithAI`,
 * `breakDown`, `updateArtifact`, `deleteArtifact`, jira actions, …) was
 * silently dropped.
 *
 * The fix delegates to `handleCommonWebviewMessage` between the agentic
 * handler and the view-specific switch — mirroring what the main canvas
 * webview panel does.
 *
 * Note: `vi.mock(...)` factories are hoisted to the top of the file by
 * Vitest, BEFORE any module-level declarations run. So all mock factories
 * here must be self-contained — they CANNOT reference variables declared
 * later in the file. Use literal values directly inside the factory.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock vscode BEFORE importing the module under test (vi.mock is hoisted).
vi.mock('vscode', () => ({
    Uri: {
        joinPath: (..._parts: unknown[]) => ({ fsPath: '/mock/uri', path: '/mock/uri' }),
        file: (p: string) => ({ fsPath: p, path: p }),
    },
    workspace: {
        workspaceFolders: undefined,
        getConfiguration: () => ({
            get: (_k: string, d?: unknown) => d,
            update: () => Promise.resolve(),
        }),
    },
    window: {
        createTerminal: () => ({
            show: () => undefined,
            sendText: () => undefined,
            dispose: () => undefined,
        }),
        onDidCloseTerminal: () => ({ dispose: () => undefined }),
        showInputBox: () => Promise.resolve(undefined),
        showInformationMessage: () => Promise.resolve(undefined),
        showErrorMessage: () => Promise.resolve(undefined),
        showWarningMessage: () => Promise.resolve(undefined),
        withProgress: (_o: unknown, task: () => Promise<unknown>) => task(),
    },
    env: {
        appName: 'Visual Studio Code',
        clipboard: { writeText: () => Promise.resolve() },
    },
    commands: {
        executeCommand: () => Promise.resolve(undefined),
        getCommands: () => Promise.resolve([] as string[]),
    },
    EventEmitter: class {
        private listeners: Array<(arg: unknown) => void> = [];
        event = (listener: (arg: unknown) => void) => {
            this.listeners.push(listener);
            return { dispose: () => undefined };
        };
        fire = (arg: unknown) => {
            for (const l of this.listeners) l(arg);
        };
        dispose = () => undefined;
    },
    ProgressLocation: { Notification: 15 },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    RelativePattern: class {},
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
}));

// Mock the two delegated handlers so we can spy on them WITHOUT pulling in
// the full transitive dependency graph (ArtifactStore, schema-validator, …).
const handleAgenticKanbanMessageMock = vi.fn().mockResolvedValue(false);
const handleCommonWebviewMessageMock = vi.fn().mockResolvedValue(false);

vi.mock('./agentic-kanban-message-handler', () => ({
    handleAgenticKanbanMessage: (...a: unknown[]) =>
        handleAgenticKanbanMessageMock(...a),
    disposeAllTerminalStreams: () => undefined,
}));

vi.mock('./webview-message-handler', () => ({
    handleCommonWebviewMessage: (...a: unknown[]) =>
        handleCommonWebviewMessageMock(...a),
}));

// Mock the artifact store / orchestrator deps — all factories are self-
// contained (no outer-scope references) to satisfy vi.mock hoisting.
vi.mock('../state/artifact-store', () => ({
    ArtifactStore: class {
        onDidChangeArtifacts = () => ({ dispose: () => undefined });
        getState = () => ({ epics: [] });
        findArtifactById = () => undefined;
    },
}));

vi.mock('../canvas/artifact-transformer', () => ({
    buildArtifacts: () => ({ all: [], getEpics: () => [] }),
}));

vi.mock('../chat/active-session', () => ({
    getActiveChatSession: () => undefined,
}));

vi.mock('../workflow/kanban-orchestrator', () => ({
    kanbanProgress: { event: () => ({ dispose: () => undefined }) },
}));

vi.mock('../workflow/kanban-settings', () => ({
    setKanbanAutoAdvance: () => Promise.resolve(),
    isKanbanAutoAdvanceEnabled: () => false,
    getKanbanWipLimits: () => ({ inProgress: 3, inReview: 2, done: 999 }),
}));

// Now import the module under test (after mocks are established).
import * as vscode from 'vscode';
import { AgenticKanbanViewProvider } from './agentic-kanban-view-provider';
import { addBoardHost, boardMounted, clearBoardHosts } from './board-hosts';
import { harnessEngine, type HarnessEvaluatedEvent } from '../harness/policy-engine';
import { cardGateState } from './card-gate-state';

interface MockMessageHandler {
    dispose(): void;
}

function makeFakeWebviewView() {
    const postMessageMock = vi.fn().mockResolvedValue(true);
    let messageHandler: ((m: unknown) => Promise<unknown>) | undefined;

    const webview = {
        options: {},
        html: '',
        postMessage: postMessageMock,
        onDidReceiveMessage: vi.fn(
            (fn: (m: unknown) => Promise<unknown>): MockMessageHandler => {
                messageHandler = fn;
                return { dispose: () => undefined };
            },
        ),
        asWebviewUri: (uri: unknown) => uri,
        cspSource: 'vscode-resource://mock',
    };

    return {
        webview,
        visible: true,
        onDidChangeVisibility: (_cb: () => void): { dispose: () => void } => ({
            dispose: () => undefined,
        }),
        onDidDispose: (_cb: () => void): { dispose: () => void } => ({
            dispose: () => undefined,
        }),
        _send(msg: unknown) {
            if (!messageHandler) throw new Error('message handler not registered');
            return messageHandler(msg);
        },
    };
}

describe('AgenticKanbanViewProvider — message dispatch (regression: all card actions)', () => {
    let provider: AgenticKanbanViewProvider;

    beforeEach(() => {
        handleAgenticKanbanMessageMock.mockReset().mockResolvedValue(false);
        handleCommonWebviewMessageMock.mockReset().mockResolvedValue(false);
        // The provider constructor calls `store.onDidChangeArtifacts(…)` and
        // listens for kanbanProgress events. Pass a minimal stub that has
        // just the methods exercised in this test — keeps the runtime
        // surface tight and makes undefined calls fail the test loudly.
        const fakeStore = {
            onDidChangeArtifacts: () => ({ dispose: () => undefined }),
        };
        provider = new AgenticKanbanViewProvider(
            vscode.Uri.file('/mock/uri'),
            fakeStore as never,
        );
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    it('delegates card action (startDevelopment) → handleCommonWebviewMessage', async () => {
        // Arrange: agentic handler says "not mine", common handler says "yes"
        handleAgenticKanbanMessageMock.mockResolvedValueOnce(false);
        handleCommonWebviewMessageMock.mockResolvedValueOnce(true);

        const fakeView = makeFakeWebviewView();
        (provider as unknown as {
            resolveWebviewView: (
                wv: unknown,
                ctx: unknown,
                token: unknown,
            ) => void;
        }).resolveWebviewView(fakeView, {}, {});

        await fakeView._send({ type: 'startDevelopment', artifact: { id: 'E1' } });

        // Assert — both handlers were consulted (kanban first, common second)
        expect(handleAgenticKanbanMessageMock).toHaveBeenCalledTimes(1);
        expect(handleCommonWebviewMessageMock).toHaveBeenCalledTimes(1);
        const forwarded = handleCommonWebviewMessageMock.mock.calls[0][0] as {
            type: string;
        };
        expect(forwarded.type).toBe('startDevelopment');
    });

    it('handles refineWithAI by delegating to handleCommonWebviewMessage', async () => {
        handleAgenticKanbanMessageMock.mockResolvedValueOnce(false);
        handleCommonWebviewMessageMock.mockResolvedValueOnce(true);

        const fakeView = makeFakeWebviewView();
        (provider as unknown as {
            resolveWebviewView: (
                wv: unknown,
                ctx: unknown,
                token: unknown,
            ) => void;
        }).resolveWebviewView(fakeView, {}, {});

        await fakeView._send({ type: 'refineWithAI', artifact: { id: 'E1' } });

        expect(handleCommonWebviewMessageMock).toHaveBeenCalledTimes(1);
        expect(
            (handleCommonWebviewMessageMock.mock.calls[0][0] as { type: string })
                .type,
        ).toBe('refineWithAI');
    });

    it('tolerates unknown card message (does not crash the provider)', async () => {
        // Both handlers decline → message must not crash the provider
        handleAgenticKanbanMessageMock.mockResolvedValueOnce(false);
        handleCommonWebviewMessageMock.mockResolvedValueOnce(false);

        const fakeView = makeFakeWebviewView();
        (provider as unknown as {
            resolveWebviewView: (
                wv: unknown,
                ctx: unknown,
                token: unknown,
            ) => void;
        }).resolveWebviewView(fakeView, {}, {});

        await expect(
            fakeView._send({ type: 'someUnknownCardAction' }),
        ).resolves.toBeUndefined();

        expect(handleAgenticKanbanMessageMock).toHaveBeenCalledTimes(1);
        expect(handleCommonWebviewMessageMock).toHaveBeenCalledTimes(1);
    });

    it('agentic-kanban case (visualPlan:generate) still early-returns at the kanban handler', async () => {
        // Visual-plan is owned by the kanban handler — common handler should
        // NOT be consulted in this case (kanban returns true → early return).
        handleAgenticKanbanMessageMock.mockResolvedValueOnce(true);
        handleCommonWebviewMessageMock.mockResolvedValueOnce(false);

        const fakeView = makeFakeWebviewView();
        (provider as unknown as {
            resolveWebviewView: (
                wv: unknown,
                ctx: unknown,
                token: unknown,
            ) => void;
        }).resolveWebviewView(fakeView, {}, {});

        await fakeView._send({ type: 'visualPlan:generate', goal: 'test' });

        expect(handleAgenticKanbanMessageMock).toHaveBeenCalledTimes(1);
        expect(handleCommonWebviewMessageMock).not.toHaveBeenCalled();
    });

    it('handleCommonWebviewMessage is invoked with the kanban-specific log prefix', async () => {
        handleAgenticKanbanMessageMock.mockResolvedValueOnce(false);
        handleCommonWebviewMessageMock.mockResolvedValueOnce(true);

        const fakeView = makeFakeWebviewView();
        (provider as unknown as {
            resolveWebviewView: (
                wv: unknown,
                ctx: unknown,
                token: unknown,
            ) => void;
        }).resolveWebviewView(fakeView, {}, {});

        await fakeView._send({ type: 'breakDown', artifact: { id: 'S1' } });

        const callArgs = handleCommonWebviewMessageMock.mock.calls[0];
        // Signature: (message, store, extensionUri, logPrefix, webview)
        expect(callArgs[0]).toEqual({ type: 'breakDown', artifact: { id: 'S1' } });
        expect(callArgs[3]).toBe('[AgenticKanban]');
    });

});

describe('AgenticKanbanViewProvider — harness results reach the board', () => {
    function newProvider(): AgenticKanbanViewProvider {
        const fakeStore = { onDidChangeArtifacts: () => ({ dispose: () => undefined }) };
        return new AgenticKanbanViewProvider(vscode.Uri.file('/mock/uri'), fakeStore as never);
    }

    function evaluatedFor(artifactId: string, passed: boolean): HarnessEvaluatedEvent {
        return {
            artifactId,
            artifactType: 'story',
            phase: 'pre-flight',
            results: [{
                policyId: 'required-fields',
                passed,
                failures: passed ? [] : ['Missing acceptance criteria'],
                fixed: false,
                severity: 'blocking',
                timestamp: '2026-11-24T00:00:00.000Z',
            }],
        };
    }

    function harnessMessages(view: ReturnType<typeof makeFakeWebviewView>, artifactId: string): unknown[] {
        return view.webview.postMessage.mock.calls
            .map(([m]) => m as { type: string; artifactId?: string })
            .filter(m => m.type === 'harnessResults' && m.artifactId === artifactId);
    }

    it('posts the card results when the harness engine evaluates an artifact', () => {
        const provider = newProvider();
        const view = makeFakeWebviewView();
        provider.resolveWebviewView(view as never, {} as never, {} as never);

        harnessEngine.emit('evaluated', evaluatedFor('HR-LIVE', false));

        expect(harnessMessages(view, 'HR-LIVE')).toEqual([{
            type: 'harnessResults',
            artifactId: 'HR-LIVE',
            harnessResults: [{ policyId: 'required-fields', passed: false, severity: 'blocking', failures: ['Missing acceptance criteria'] }],
        }]);
    });

    it('replays results recorded before the board opened', async () => {
        const provider = newProvider();
        harnessEngine.emit('evaluated', evaluatedFor('HR-EARLY', false));

        const view = makeFakeWebviewView();
        provider.resolveWebviewView(view as never, {} as never, {} as never);
        await view._send({ type: 'agenticKanbanReady' });

        expect(harnessMessages(view, 'HR-EARLY')).toHaveLength(1);
    });
});

describe('AgenticKanbanViewProvider — broadcasts reach the board inside the Canvas', () => {
    function newProvider(): AgenticKanbanViewProvider {
        const fakeStore = { onDidChangeArtifacts: () => ({ dispose: () => undefined }) };
        return new AgenticKanbanViewProvider(vscode.Uri.file('/mock/uri'), fakeStore as never);
    }
    afterEach(() => clearBoardHosts());

    it('posts to every extra board host even when the side view is closed', () => {
        // The Canvas panel embeds the board; without this its Inbox and progress never update.
        const provider = newProvider();
        const canvas = { postMessage: vi.fn(() => Promise.resolve(true)) };
        addBoardHost(canvas as never);

        provider.broadcast({ type: 'kanban:inbox', items: [] });

        expect(canvas.postMessage).toHaveBeenCalledWith({ type: 'kanban:inbox', items: [] });
    });

    it('still posts to the side view, and one failing host does not stop the others', () => {
        const provider = newProvider();
        const view = makeFakeWebviewView();
        provider.resolveWebviewView(view as never, {} as never, {} as never);
        const broken = { postMessage: vi.fn(() => { throw new Error('disposed'); }) };
        const canvas = { postMessage: vi.fn(() => Promise.resolve(true)) };
        addBoardHost(broken as never);
        addBoardHost(canvas as never);

        provider.broadcast({ type: 'kanban:progress', artifactId: 'S-1', line: 'running tests' });

        expect(view.webview.postMessage).toHaveBeenCalledWith({ type: 'kanban:progress', artifactId: 'S-1', line: 'running tests' });
        expect(canvas.postMessage).toHaveBeenCalledTimes(1);
    });
});

describe('AgenticKanbanViewProvider — Done-gate refusals stay on the card', () => {
    const failure = { kind: 'done-blocked' as const, title: 'Done is blocked', detail: 'Requirement FR-2 has no test case', actions: ['draft-tests' as const] };
    function newProvider(): AgenticKanbanViewProvider {
        const fakeStore = { onDidChangeArtifacts: () => ({ dispose: () => undefined }) };
        return new AgenticKanbanViewProvider(vscode.Uri.file('/mock/uri'), fakeStore as never);
    }
    function statesFor(view: ReturnType<typeof makeFakeWebviewView>, artifactId: string): unknown[] {
        return view.webview.postMessage.mock.calls
            .map(([m]) => m as { type: string; artifactId?: string; agentState?: unknown })
            .filter(m => m.type === 'agentStateUpdated' && m.artifactId === artifactId)
            .map(m => m.agentState);
    }

    it('replays a refusal when the board reopens, and clears it once the card moves', async () => {
        const provider = newProvider();
        cardGateState.fire({ artifactId: 'GATE-1', failure });

        const view = makeFakeWebviewView();
        provider.resolveWebviewView(view as never, {} as never, {} as never);
        await view._send({ type: 'agenticKanbanReady' });
        expect(statesFor(view, 'GATE-1')).toContainEqual({ status: 'interrupted', failure });

        cardGateState.fire({ artifactId: 'GATE-1' });
        expect(statesFor(view, 'GATE-1').at(-1)).toEqual({ status: 'idle' });
    });

    it('keeps a refusal across a restart, unless the card is done by then', async () => {
        const saved = new Map<string, unknown>();
        const memory = { get: (k: string) => saved.get(k), update: async (k: string, v: unknown) => { saved.set(k, v); } };
        const statusOf: Record<string, string> = { 'GATE-3': 'review', 'GATE-4': 'review' };
        const store = { onDidChangeArtifacts: () => ({ dispose: () => undefined }), findArtifactById: (id: string) => ({ artifact: { status: statusOf[id] } }) };
        new AgenticKanbanViewProvider(vscode.Uri.file('/mock/uri'), store as never, memory as never);
        cardGateState.fire({ artifactId: 'GATE-3', failure });
        cardGateState.fire({ artifactId: 'GATE-4', failure });
        statusOf['GATE-4'] = 'done';

        const restarted = new AgenticKanbanViewProvider(vscode.Uri.file('/mock/uri'), store as never, memory as never);
        const view = makeFakeWebviewView();
        restarted.resolveWebviewView(view as never, {} as never, {} as never);
        await view._send({ type: 'agenticKanbanReady' });

        expect(statesFor(view, 'GATE-3')).toContainEqual({ status: 'interrupted', failure });
        expect(statesFor(view, 'GATE-4')).toEqual([]);

        cardGateState.fire({ artifactId: 'GATE-3' });
        expect(saved.get('agileagentcanvas.doneGateRefusals')).not.toHaveProperty('GATE-3');
    });

    it('replays card states to a board when it mounts, even in a webview that joined earlier', () => {
        const provider = newProvider();
        const canvas = { postMessage: vi.fn(() => Promise.resolve(true)) };
        addBoardHost(canvas as never); // the Canvas joined while showing Plan
        cardGateState.fire({ artifactId: 'GATE-5', failure });
        canvas.postMessage.mockClear();

        boardMounted(canvas as never); // then the user opened Agents

        expect(canvas.postMessage).toHaveBeenCalledWith({ type: 'agentStateUpdated', artifactId: 'GATE-5', agentState: { status: 'interrupted', failure }, lockInfo: undefined });
        void provider;
        clearBoardHosts();
    });

    it('clears a refusal once the gate would pass, and updates it while it would not', async () => {
        const tested = { testCases: [{ id: 'TC-1', title: 'T', status: 'ready', description: 'checks it', relatedRequirements: ['FR-1'] }] };
        let state: Record<string, unknown> = {
            projectName: 'T', currentStep: 'vision',
            requirements: { functional: [{ id: 'FR-1', title: 'Order' }], nonFunctional: [], additional: [] },
            epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'],
                stories: [{ id: 'GATE-6', title: 'S', status: 'review', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'] }] }],
            testCases: [],
        };
        const store = { onDidChangeArtifacts: () => ({ dispose: () => undefined }), getState: () => state, findArtifactById: () => undefined };
        const provider = new AgenticKanbanViewProvider(vscode.Uri.file('/mock/uri'), store as never);
        const view = makeFakeWebviewView();
        provider.resolveWebviewView(view as never, {} as never, {} as never);
        const stale = { ...failure, detail: 'story-done-validation: Requirement FR-9 ("Gone") has no test case verifying it' };
        cardGateState.fire({ artifactId: 'GATE-6', failure: stale });

        await provider.recheckRefusals();
        expect(statesFor(view, 'GATE-6').at(-1)).toMatchObject({ status: 'interrupted', failure: { detail: 'story-done-validation: Requirement FR-1 ("Order") has no test case verifying it' } });

        state = { ...state, ...tested };
        await provider.recheckRefusals();
        expect(statesFor(view, 'GATE-6').at(-1)).toEqual({ status: 'idle' });
    });

    it('drops a refusal when the card leaves the lane it was refused from, and forgets it when a run replaces it', async () => {
        const saved = new Map<string, unknown>();
        const memory = { get: (k: string) => saved.get(k), update: async (k: string, v: unknown) => { saved.set(k, v); } };
        const statusOf: Record<string, string> = { 'GATE-7': 'review', 'GATE-8': 'review' };
        const store = {
            onDidChangeArtifacts: () => ({ dispose: () => undefined }),
            getState: () => ({ epics: [] }),
            findArtifactById: (id: string) => ({ artifact: { status: statusOf[id] } }),
        };
        const provider = new AgenticKanbanViewProvider(vscode.Uri.file('/mock/uri'), store as never, memory as never);
        const view = makeFakeWebviewView();
        provider.resolveWebviewView(view as never, {} as never, {} as never);
        cardGateState.fire({ artifactId: 'GATE-7', failure });
        cardGateState.fire({ artifactId: 'GATE-8', failure });

        statusOf['GATE-7'] = 'ready-for-dev'; // Move back
        await provider.recheckRefusals();
        expect(statesFor(view, 'GATE-7').at(-1)).toEqual({ status: 'idle' });

        provider.sendAgentState('GATE-8', { status: 'running' }); // Retry started a run
        expect(saved.get('agileagentcanvas.doneGateRefusals')).toEqual({});
    });

    it('leaves other agent states alone when a card moves', () => {
        const provider = newProvider();
        const view = makeFakeWebviewView();
        provider.resolveWebviewView(view as never, {} as never, {} as never);
        provider.sendAgentState('GATE-2', { status: 'running' });

        cardGateState.fire({ artifactId: 'GATE-2' });

        expect(statesFor(view, 'GATE-2')).toEqual([{ status: 'running' }]);
    });
});

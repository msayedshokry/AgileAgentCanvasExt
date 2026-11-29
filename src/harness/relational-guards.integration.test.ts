// ─── Integration: relational guards on the real store + lane engine ─────────
// Loads a temp copy of resources/sample-project from disk into the real
// ArtifactStore, then drives the real LaneTransitionEngine. Only the VS Code
// API is stubbed (workspace.fs is backed by the real filesystem).

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const settings = vi.hoisted((): Record<string, unknown> => ({
  'harness.relationalGuards': true,
  autoSync: false,
}));

vi.mock('vscode', () => {
  const noop = { dispose: () => {} };
  const uri = (p: string) => ({ fsPath: p, path: p.replace(/\\/g, '/'), scheme: 'file', toString: () => `file://${p}` });
  const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 };
  return {
    FileType,
    Uri: {
      file: uri,
      joinPath: (base: { fsPath: string }, ...parts: string[]) => uri(path.join(base.fsPath, ...parts)),
    },
    workspace: {
      getConfiguration: () => ({
        get: (key: string, def?: unknown) => (key in settings ? settings[key] : def),
        update: async () => {},
        has: () => true,
      }),
      workspaceFolders: undefined,
      onDidChangeConfiguration: () => noop,
      onDidChangeWorkspaceFolders: () => noop,
      createFileSystemWatcher: () => ({ onDidCreate: () => {}, onDidChange: () => {}, onDidDelete: () => {}, dispose: () => {} }),
      fs: {
        readFile: async (u: { fsPath: string }) => new Uint8Array(fs.readFileSync(u.fsPath)),
        writeFile: async (u: { fsPath: string }, data: Uint8Array) => {
          fs.mkdirSync(path.dirname(u.fsPath), { recursive: true });
          fs.writeFileSync(u.fsPath, data);
        },
        createDirectory: async (u: { fsPath: string }) => { fs.mkdirSync(u.fsPath, { recursive: true }); },
        delete: async (u: { fsPath: string }) => { fs.rmSync(u.fsPath, { recursive: true, force: true }); },
        readDirectory: async (u: { fsPath: string }) =>
          fs.readdirSync(u.fsPath, { withFileTypes: true }).map(d => [d.name, d.isDirectory() ? FileType.Directory : FileType.File]),
        stat: async (u: { fsPath: string }) => {
          const s = fs.statSync(u.fsPath);
          return { type: s.isDirectory() ? FileType.Directory : FileType.File, ctime: 0, mtime: s.mtimeMs, size: s.size };
        },
        copy: async (a: { fsPath: string }, b: { fsPath: string }) => { fs.cpSync(a.fsPath, b.fsPath, { recursive: true }); },
        rename: async (a: { fsPath: string }, b: { fsPath: string }) => { fs.renameSync(a.fsPath, b.fsPath); },
      },
    },
    window: {
      onDidCloseTerminal: () => noop,
      onDidOpenTerminal: () => noop,
      // Lane engine asks Run/Skip before launching a workflow: answer "skip".
      showInformationMessage: async () => undefined,
      showWarningMessage: async () => undefined,
      showErrorMessage: async () => undefined,
      createOutputChannel: () => ({ appendLine: () => {}, append: () => {}, clear: () => {}, show: () => {}, hide: () => {}, dispose: () => {} }),
    },
    commands: { registerCommand: () => noop, executeCommand: async () => undefined },
    EventEmitter: class {
      private listeners: Array<(e: unknown) => void> = [];
      event = (l: (e: unknown) => void) => { this.listeners.push(l); return noop; };
      fire = (e: unknown) => { for (const l of this.listeners) l(e); };
      dispose = () => { this.listeners = []; };
    },
    lm: { selectChatModels: async () => [] },
    LanguageModelChatMessage: { User: (c: string) => ({ role: 'user', content: c }) },
    CancellationTokenSource: class { token = { isCancellationRequested: false, onCancellationRequested: () => noop }; cancel() {} dispose() {} },
    ConfigurationTarget: { Workspace: 1, Global: 2, WorkspaceFolder: 3 },
  };
});

import * as vscode from 'vscode';
import { ArtifactStore } from '../state/artifact-store';
import { LaneTransitionEngine } from '../workflow/lane-transitions';
import type { WorkflowExecutor } from '../workflow/workflow-executor';
import { harnessEngine } from './policy-engine';
import type { EvaluationResult } from './policy-engine';

const SAMPLE = path.resolve(__dirname, '../../resources/sample-project');

/** Story statuses staged so each scenario starts from the right column. */
const STAGED: Record<string, string> = {
  'S-2.2': 'backlog',       // epic EPIC-2 in-progress  → should pass
  'S-3.3': 'backlog',       // epic EPIC-3 draft        → blocked by epic
  'S-2.3': 'ready-for-dev', // blocked by S-2.1 (in-progress) → blocked by blocker
  'S-4.3': 'backlog',       // epic EPIC-4 draft, refs ADD-1 → blocked by epic only
};

let tmp: string;
let store: ArtifactStore;
let engine: LaneTransitionEngine;
let storeFailures: EvaluationResult[] = [];

/** Failed policies as `id: message` lines, from the last store-blocked update. */
function failedLines(results: readonly EvaluationResult[]): string[] {
  return results.filter(r => !r.passed).flatMap(r => r.failures.map(f => `${r.policyId}: ${f}`));
}

function statusOf(id: string): unknown {
  return store.findArtifactById(id)?.artifact?.status;
}

async function drag(id: string, from: string, to: string) {
  try {
    return { result: await engine.handleTransition(id, from, to, 'story'), error: undefined as string | undefined };
  } catch (err) {
    return { result: undefined, error: err instanceof Error ? err.message : String(err) };
  }
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-guard-'));
  fs.cpSync(SAMPLE, tmp, { recursive: true });
  const epicsPath = path.join(tmp, 'planning', 'epics.json');
  const epics = JSON.parse(fs.readFileSync(epicsPath, 'utf8'));
  for (const e of epics.content.epics) for (const s of e.stories ?? []) if (STAGED[s.id]) s.status = STAGED[s.id];
  fs.writeFileSync(epicsPath, JSON.stringify(epics, null, 2));

  const context = {
    subscriptions: [],
    globalState: { get: () => undefined, update: async () => {} },
    workspaceState: { get: () => undefined, update: async () => {} },
    secrets: {},
  } as unknown as vscode.ExtensionContext;
  store = new ArtifactStore(context);
  await store.loadFromFolder(vscode.Uri.file(tmp));
  engine = new LaneTransitionEngine(store, {} as WorkflowExecutor);
  store.onHarnessFailures((results: EvaluationResult[]) => { storeFailures = results; });
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('relational guards — real store, real lane engine', () => {
  it('loaded the staged demo data', () => {
    expect(statusOf('EPIC-2')).toBe('in-progress');
    expect(statusOf('EPIC-3')).toBe('draft');
    expect(statusOf('S-2.1')).toBe('in-progress');
    for (const [id, status] of Object.entries(STAGED)) expect(statusOf(id)).toBe(status);
  });

  it('S-2.2 → ready-for-dev is allowed (epic in progress)', async () => {
    const { result, error } = await drag('S-2.2', 'backlog', 'ready-for-dev');
    expect(error).toBeUndefined();
    expect(result?.ok).toBe(true);
    expect(statusOf('S-2.2')).toBe('ready-for-dev');
  });

  it('S-3.3 → ready-for-dev is blocked (epic EPIC-3 is draft)', async () => {
    storeFailures = [];
    const { result } = await drag('S-3.3', 'backlog', 'ready-for-dev');
    expect(result).toMatchObject({ ok: false, status: 'blocked' });
    // The reason reaches the board's "Transition failed: …" toast, not just the policy id.
    expect(result?.blockedBy).toEqual([
      'Blocked by policies: story-relations — story-relations: Parent epic EPIC-3 is "draft"; it must be past draft/backlog before a story moves to "ready-for-dev"',
    ]);
    expect(failedLines(storeFailures)).toEqual([
      'story-relations: Parent epic EPIC-3 is "draft"; it must be past draft/backlog before a story moves to "ready-for-dev"',
    ]);
    expect(statusOf('S-3.3')).toBe('backlog');
  });

  it('S-2.3 → in-progress is blocked (S-2.1 not done)', async () => {
    const { result } = await drag('S-2.3', 'ready-for-dev', 'in-progress');
    expect(result).toMatchObject({ ok: false, status: 'blocked' });
    // Only the failing policy, with its reason — passing policies are not listed.
    expect(result?.blockedBy).toEqual(['story-relations: Blocked by S-2.1, which is "in-progress" (must be done)']);
    expect(statusOf('S-2.3')).toBe('ready-for-dev');

    // The lane engine reports every policy id it ran; re-run the same pre-flight
    // to show story-relations is the only one that failed, and why.
    const found = store.findArtifactById('S-2.3')!;
    const results = await harnessEngine.evaluate({
      artifactType: 'story', artifactId: 'S-2.3', artifact: found.artifact,
      lookup: (id: string) => store.findArtifactById(id),
      transition: { from: 'ready-for-dev', to: 'in-progress' },
    }, 'pre-flight');
    expect(failedLines(results)).toEqual(['story-relations: Blocked by S-2.1, which is "in-progress" (must be done)']);
  });

  it('S-4.3 → ready-for-dev is blocked for the epic only, ADD-1 resolves', async () => {
    storeFailures = [];
    const { result } = await drag('S-4.3', 'backlog', 'ready-for-dev');
    expect(result).toMatchObject({ ok: false, status: 'blocked' });
    expect(failedLines(storeFailures)).toEqual([
      'story-relations: Parent epic EPIC-4 is "draft"; it must be past draft/backlog before a story moves to "ready-for-dev"',
    ]);
    expect(statusOf('S-4.3')).toBe('backlog');
    expect(store.findArtifactById('ADD-1')?.type).toBe('requirement');
  });

  it('with the setting off, S-3.3 → ready-for-dev goes through', async () => {
    settings['harness.relationalGuards'] = false;
    try {
      const { result } = await drag('S-3.3', 'backlog', 'ready-for-dev');
      expect(result?.ok).toBe(true);
      expect(statusOf('S-3.3')).toBe('ready-for-dev');
    } finally {
      settings['harness.relationalGuards'] = true;
    }
  });
});

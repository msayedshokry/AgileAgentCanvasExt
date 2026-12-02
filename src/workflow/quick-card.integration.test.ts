// ─── Integration: cards made without planning, on the real store ─────────────
// Quick tasks, editor captures, repo-to-board stories and GitHub Issues imports
// all create stories under a holding epic. With relational guards on (the
// default), a story can't be Ready for Dev under a draft epic, which unit
// fakes don't model. This loads a copy of the sample project into the real
// ArtifactStore and checks those paths end where they should.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const h = vi.hoisted(() => ({
  settings: { 'harness.relationalGuards': true, autoSync: false } as Record<string, unknown>,
  info: [] as string[],
  asks: 0,
  warnReply: undefined as string | undefined,
  warnings: [] as string[],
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
        get: (key: string, def?: unknown) => (key in h.settings ? h.settings[key] : def),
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
      showInformationMessage: async (m: string) => { h.info.push(m); return undefined; },
      showWarningMessage: async (m: string) => { h.warnings.push(m); return h.warnReply; },
      showErrorMessage: async () => undefined,
      createOutputChannel: () => ({ appendLine: () => {}, append: () => {}, clear: () => {}, show: () => {}, hide: () => {}, dispose: () => {} }),
    },
    commands: { registerCommand: () => noop, executeCommand: async () => undefined },
    languages: { registerCodeLensProvider: () => noop },
    EventEmitter: class {
      private listeners: Array<(e: unknown) => void> = [];
      event = (l: (e: unknown) => void) => { this.listeners.push(l); return noop; };
      fire = (e: unknown) => { for (const l of this.listeners) l(e); };
      dispose = () => { this.listeners = []; };
    },
    lm: { selectChatModels: async () => [] },
    CancellationTokenSource: class { token = { isCancellationRequested: false, onCancellationRequested: () => noop }; cancel() {} dispose() {} },
    ConfigurationTarget: { Workspace: 1, Global: 2, WorkspaceFolder: 3 },
  };
});

// No agent in tests: policy auto-fixes that would ask one fall back to defaults at once.
vi.mock('./harness/board-ask', () => ({
  askBoardModel: async () => { h.asks++; return { ok: false, error: 'no agent in tests' }; },
  signalFor: () => ({ signal: new AbortController().signal, dispose: () => {} }),
}));

import * as vscode from 'vscode';
import { ArtifactStore } from '../state/artifact-store';
import type { ArtifactChanges } from '../types';
import { createCard, createQuickCard, QUICK_EPIC_TITLE } from './quick-card';
import { missingStoryFields } from '../types/story-fields';
import { applyIssueActions, linkedStories, offerDuplicateRemoval } from '../commands/dev-hub-commands';
import { createBoard } from './repo-board';
import { planIssueSync } from './harness/github-issues';

const SAMPLE = path.resolve(__dirname, '../../resources/sample-project');

let tmp: string;
let store: ArtifactStore;

interface EpicView { id: string; title?: string; status?: string; stories?: Array<{ id: string; title?: string; status?: string }> }
const epics = (): EpicView[] => ((store.getState() as { epics?: EpicView[] }).epics ?? []);
const epicTitled = (title: string) => epics().find(e => e.title === title);
const statusOf = (id: string) => store.findArtifactById(id)?.artifact?.status;

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-quick-card-'));
  fs.cpSync(SAMPLE, tmp, { recursive: true });
  h.info = [];
  h.asks = 0;
  h.warnReply = undefined;
  h.warnings = [];
  const context = {
    subscriptions: [],
    globalState: { get: () => undefined, update: async () => {} },
    workspaceState: { get: () => undefined, update: async () => {} },
    secrets: {},
  } as unknown as vscode.ExtensionContext;
  store = new ArtifactStore(context);
  await store.loadFromFolder(vscode.Uri.file(tmp));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('cards without planning — real store, relational guards on', () => {
  it('the guard refuses Ready for Dev under a new draft epic (what broke before)', async () => {
    const epic = store.createEpic();
    await store.updateArtifact('epic', epic.id, { title: 'Holding' } as ArtifactChanges);
    const story = store.createStory(epic.id);
    await expect(store.updateArtifact('story', story.id, {
      title: 'Held', status: 'ready-for-dev',
      userStory: { asA: 'developer', iWant: 'x', soThat: '' }, acceptanceCriteria: [{ id: 'AC-1', criterion: 'y' }],
    } as ArtifactChanges))
      .rejects.toThrow(/story-relations/);
  });

  it('a Quick Task card lands in Ready for Dev under a ready "Quick tasks" epic', async () => {
    const id = await createQuickCard(store, { title: 'Add a health check endpoint' });
    expect(epicTitled(QUICK_EPIC_TITLE)?.status).toBe('ready');
    expect(statusOf(id)).toBe('ready-for-dev');
    expect(store.findArtifactById(id)?.artifact?.title).toBe('Add a health check endpoint');
    // The save filled placeholder criteria without asking the agent, so the card offers Fill with AI for them.
    expect(h.asks).toBe(0);
    expect(missingStoryFields(store.findArtifactById(id)?.artifact)).toEqual(['acceptanceCriteria']);
  });

  it('a card under one of your draft epics waits in Backlog instead of failing', async () => {
    const draftEpic = epics().find(e => e.status === 'draft');
    expect(draftEpic, 'the sample project has a draft epic').toBeDefined();
    const id = await createCard(store, { title: 'Wire up the API' }, draftEpic!.id);
    expect(statusOf(id)).toBe('backlog');
  });

  it('GitHub issues import as Ready for Dev stories, linked to their issue, with no AI run', async () => {
    const issue = (n: number, title: string) =>
      ({ kind: 'import' as const, issue: { number: n, title, body: 'Steps…', state: 'OPEN' as const, url: `https://example.test/issues/${n}`, labels: [] } });
    await applyIssueActions([issue(42, 'Crash on empty list'), issue(43, 'Slow search')], store, tmp);
    expect(h.info).toEqual(['Issue sync applied 2 change(s).']);
    // Saves never ask the agent; missing criteria become placeholders.
    expect(h.asks).toBe(0);
    const epic = epicTitled('GitHub Issues');
    expect(epic?.status).toBe('ready');
    expect(epics().filter(e => e.title === 'GitHub Issues')).toHaveLength(1);
    const story = epic?.stories?.find(s => s.title === 'Crash on empty list');
    expect(story?.status).toBe('ready-for-dev');
    // The store flattens metadata onto the story: the link is `githubIssue` on it.
    expect(store.findArtifactById(story!.id)?.artifact).toMatchObject({
      githubIssue: 42,
      notes: 'Steps…\n\nGitHub: https://example.test/issues/42',
    });
  });

  it('a second sync, even after a reload, recognises imported issues and imports nothing again', async () => {
    const issues = [42, 43].map(n => ({ number: n, title: `Issue ${n}`, body: '', state: 'OPEN' as const, url: `https://example.test/issues/${n}`, labels: [] }));
    await applyIssueActions(issues.map(issue => ({ kind: 'import' as const, issue })), store, tmp);
    expect(planIssueSync(issues, linkedStories(store), new Map())).toEqual([]);

    await store.syncToFiles();
    const reloaded = new ArtifactStore({
      subscriptions: [], globalState: { get: () => undefined, update: async () => {} },
      workspaceState: { get: () => undefined, update: async () => {} }, secrets: {},
    } as unknown as vscode.ExtensionContext);
    await reloaded.loadFromFolder(vscode.Uri.file(tmp));
    expect(linkedStories(reloaded).filter(s => s.issueNumber).map(s => s.issueNumber).sort()).toEqual([42, 43]);
    expect(planIssueSync(issues, linkedStories(reloaded), new Map())).toEqual([]);
  });

  it('a sync offers to remove the extra copies earlier syncs imported, keeping worked-on ones', async () => {
    const issue = (n: number) => ({ kind: 'import' as const, issue: { number: n, title: `Issue ${n}`, body: '', state: 'OPEN' as const, url: `u/${n}`, labels: [] } });
    // What older syncs left: #7 imported three times, #8 twice with the second copy in progress.
    await applyIssueActions([issue(7), issue(7), issue(7), issue(8), issue(8)], store, tmp);
    const copiesOf8 = linkedStories(store).filter(s => s.issueNumber === 8);
    await store.updateArtifact('story', copiesOf8[1].id, { status: 'in-progress' } as ArtifactChanges);

    // Cancelled: nothing is removed.
    expect(await offerDuplicateRemoval(store)).toBe(0);
    expect(h.warnings).toEqual(['Remove 3 duplicate stories of imported GitHub issues?']);

    h.warnReply = 'Remove';
    expect(await offerDuplicateRemoval(store)).toBe(3);
    const left = linkedStories(store).filter(s => s.issueNumber !== undefined);
    expect(left.map(s => s.issueNumber).sort()).toEqual([7, 8]);
    // The in-progress copy of #8 is the one kept.
    expect(left.find(s => s.issueNumber === 8)?.id).toBe(copiesOf8[1].id);
    expect(await offerDuplicateRemoval(store)).toBe(0);
  });

  it('a copy you edited by hand is kept, even though nobody worked on it', async () => {
    const issue = { kind: 'import' as const, issue: { number: 9, title: 'Issue 9', body: 'Steps', state: 'OPEN' as const, url: 'u/9', labels: [] } };
    await applyIssueActions([issue, issue, issue], store, tmp);
    const copies = linkedStories(store).filter(s => s.issueNumber === 9);
    await store.updateArtifact('story', copies[2].id, { notes: 'Steps\n\nRepro: only on Safari (my note)' } as ArtifactChanges);

    h.warnReply = 'Remove';
    expect(await offerDuplicateRemoval(store)).toBe(1);
    expect(linkedStories(store).filter(s => s.issueNumber === 9).map(s => s.id)).toEqual([copies[0].id, copies[2].id]);
  });

  it('a drafted board gets its own epics, even when one of yours has the same title', async () => {
    const yours = epics().find(e => e.status === 'draft')!;
    const storiesBefore = yours.stories?.length ?? 0;
    const [id] = await createBoard(store, [{ title: yours.title!, stories: [{ title: 'Cover the parser', acceptanceCriteria: ['tests pass'] }] }]);
    expect(epicTitled(yours.title!)?.id).toBe(yours.id); // yours is still the first with that title
    expect(epics().find(e => e.id === yours.id)?.stories?.length ?? 0).toBe(storiesBefore);
    const drafted = epics().find(e => e.title === yours.title && e.id !== yours.id);
    expect(drafted?.status).toBe('ready');
    expect(drafted?.stories?.map(s => s.id)).toEqual([id]);
    expect(statusOf(id)).toBe('ready-for-dev');
  });
});

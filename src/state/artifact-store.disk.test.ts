// ─── ArtifactStore against a real folder ─────────────────────────────────────
// Loads a copy of resources/sample-project from disk, changes one story, saves,
// and checks the store left everything else as the user wrote it.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', async () => {
  const nodeFs = await import('fs/promises');
  const nodePath = await import('path');
  const makeUri = (p: string): any => {
    const fsPath = nodePath.resolve(p);
    const posix = fsPath.replace(/\\/g, '/');
    return {
      fsPath, scheme: 'file', path: posix.startsWith('/') ? posix : `/${posix}`,
      with: ({ path: next }: { path: string }) => makeUri(next.replace(/^\/([A-Za-z]:)/, '$1')),
      toString: () => `file://${posix}`,
    };
  };
  const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 };
  const noop = { dispose: () => {} };
  const configuration = { get: (_k: string, d?: unknown) => d, update: async () => {}, has: () => false, inspect: () => undefined };
  return {
    FileType,
    Uri: {
      file: makeUri,
      joinPath: (base: any, ...parts: string[]) => makeUri(nodePath.join(base.fsPath, ...parts)),
    },
    workspace: {
      getConfiguration: () => configuration,
      workspaceFolders: undefined,
      onDidChangeConfiguration: () => noop,
      createFileSystemWatcher: () => ({ onDidCreate: () => noop, onDidChange: () => noop, onDidDelete: () => noop, dispose: () => {} }),
      fs: {
        readFile: async (u: any) => new Uint8Array(await nodeFs.readFile(u.fsPath)),
        writeFile: async (u: any, b: Uint8Array) => nodeFs.writeFile(u.fsPath, b),
        createDirectory: async (u: any) => { await nodeFs.mkdir(u.fsPath, { recursive: true }); },
        delete: async (u: any) => nodeFs.rm(u.fsPath, { recursive: true, force: true }),
        rename: async (from: any, to: any) => nodeFs.rename(from.fsPath, to.fsPath),
        stat: async (u: any) => { const s = await nodeFs.stat(u.fsPath); return { type: s.isDirectory() ? 2 : 1, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs }; },
        readDirectory: async (u: any) => (await nodeFs.readdir(u.fsPath, { withFileTypes: true }))
          .map((d) => [d.name, d.isDirectory() ? FileType.Directory : FileType.File]),
      },
    },
    window: {
      showInformationMessage: async () => undefined, showWarningMessage: async () => undefined, showErrorMessage: async () => undefined,
      createOutputChannel: () => ({ appendLine: () => {}, append: () => {}, clear: () => {}, show: () => {}, dispose: () => {} }),
    },
    commands: { registerCommand: () => noop, executeCommand: async () => undefined },
    EventEmitter: class { private l: Array<(e: unknown) => void> = []; event = (f: (e: unknown) => void) => { this.l.push(f); return noop; }; fire = (e: unknown) => this.l.forEach((f) => f(e)); dispose = () => { this.l = []; }; },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  };
});

import * as vscode from 'vscode';
import { ArtifactStore } from './artifact-store';
import { schemaValidator } from './schema-validator';
import { buildArtifacts } from '../canvas/artifact-transformer';
import { changedSince, snapshotArtifacts } from '../chat/agent-edits';
import { isOwnWrite } from './own-writes';

const SAMPLE = path.resolve(__dirname, '../../resources/sample-project');

function fakeContext(): any {
  return { subscriptions: [], globalState: { get: () => undefined, update: async () => {} }, workspaceState: { get: () => undefined, update: async () => {} }, secrets: {} };
}

/** Every file under `dir`, relative, with its text. */
function snapshot(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else out.set(path.relative(dir, full).replace(/\\/g, '/'), fs.readFileSync(full, 'utf-8'));
    }
  };
  walk(dir);
  return out;
}

const json = (dir: string, rel: string) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf-8'));

// Loads and saves a whole sample project on disk: room for a busy machine.
describe('ArtifactStore saving a loaded project', { timeout: 30_000 }, () => {
  let dir: string;
  let store: ArtifactStore;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-store-'));
    fs.cpSync(SAMPLE, dir, { recursive: true });
    store = new ArtifactStore(fakeContext());
    await store.loadFromFolder(vscode.Uri.file(dir));
    // Loading may migrate the layout once; what matters is what later saves do.
    store.markDirty();
    await store.syncToFiles();
  });

  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('keeps each file where the user put it and its metadata as written', () => {
    const files = snapshot(dir);
    expect(files.has('bmm/research.json')).toBe(true);
    expect([...files.keys()].filter((f) => f.endsWith('-default.json'))).toEqual([]);
    const research = json(dir, 'bmm/research.json').metadata;
    const original = json(SAMPLE, 'bmm/research.json').metadata;
    expect(research).toMatchObject({ artifactType: original.artifactType, status: original.status, tags: original.tags, author: original.author });
    expect(research.timestamps.created).toBe(original.timestamps.created);

    const vision = json(dir, 'vision.json').metadata;
    const visionBefore = json(SAMPLE, 'vision.json').metadata;
    expect(vision).toMatchObject({ workflowName: visionBefore.workflowName, tags: visionBefore.tags, author: visionBefore.author, stepsCompleted: visionBefore.stepsCompleted });
    expect(vision.timestamps.created).toBe(visionBefore.timestamps.created);
  });

  it('retires the old single-file epics once the per-epic layout is written, so a reload reads one copy', async () => {
    expect(fs.existsSync(path.join(dir, 'planning/epics.json'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'planning/epics.json.pre-migration.bak'))).toBe(true);
    const before = store.getState().epics!.map(e => `${e.id}:${e.stories.length}`);
    const reloaded = new ArtifactStore(fakeContext());
    await reloaded.loadFromFolder(vscode.Uri.file(dir));
    expect(reloaded.getState().epics!.map(e => `${e.id}:${e.stories.length}`)).toEqual(before);
  });

  it('applies many record updates as one change, saved once, and they survive a reload', async () => {
    const [a, b] = store.getState().testCases!;
    const sync = vi.spyOn(store, 'syncToFiles');
    const applied = await store.updateArtifactRecords([
      { type: 'test-case', id: a.id, changes: { status: 'passed', metadata: { lastRunAt: 't1' } } as never },
      { type: 'test-case', id: b.id, changes: { status: 'failed', metadata: { lastRunAt: 't2' } } as never },
    ]);
    expect(applied).toBe(2);
    expect(sync).toHaveBeenCalledTimes(1);
    const reloaded = new ArtifactStore(fakeContext());
    await reloaded.loadFromFolder(vscode.Uri.file(dir));
    const byId = new Map(reloaded.getState().testCases!.map(t => [t.id, t]));
    expect(byId.get(a.id)).toMatchObject({ status: 'passed', lastRunAt: 't1' });
    expect(byId.get(b.id)).toMatchObject({ status: 'failed', lastRunAt: 't2' });
  });

  it('tells the user when an artifact file is not valid JSON (instead of silently leaving it out)', async () => {
    fs.writeFileSync(path.join(dir, 'planning', 'broken.json'), '{ "content": { "epics": [ ');
    const warn = vi.fn(async () => undefined);
    const original = vscode.window.showWarningMessage;
    (vscode.window as { showWarningMessage: unknown }).showWarningMessage = warn;
    try {
      const reloaded = new ArtifactStore(fakeContext());
      await reloaded.loadFromFolder(vscode.Uri.file(dir));
      const messages = warn.mock.calls.map(c => String((c as unknown[])[0]));
      expect(messages.some(m => m.includes('planning/broken.json is not valid JSON'))).toBe(true);
      expect(reloaded.getState().epics!.length).toBeGreaterThan(0); // the rest still loads
    } finally {
      (vscode.window as { showWarningMessage: unknown }).showWarningMessage = original;
    }
  });

  it('keeps a sign-off on a requirement across save and reload (the PRD holds the same requirement)', async () => {
    const signOffs = [{ by: 'Ada', at: '2026-11-30T12:00:00.000Z', hash: 'abc' }];
    await store.updateArtifact('requirement', 'FR-1', { metadata: { signOffs } } as never);
    await store.syncToFiles();
    const reloaded = new ArtifactStore(fakeContext());
    await reloaded.loadFromFolder(vscode.Uri.file(dir));
    const fr1 = reloaded.getState().requirements!.functional.find(r => r.id === 'FR-1') as unknown as { signOffs?: unknown; title: string };
    expect(fr1.signOffs).toEqual(signOffs);
    expect(fr1.title).toBe('Task CRUD Operations');
  });

  it('keeps the new story and test-case fields across save and reload', async () => {
    const story = store.getState().epics![0].stories[0];
    const tc = store.getState().testCases![0];
    const storyFields = { verifiedAgainst: { 'FR-1': 'h1' }, dodConfirmedBy: { 'DOD-1': 'you' }, jiraKey: 'PROJ-7', signOffs: [{ by: 'Ada', at: 't', hash: 'h' }] };
    const tcFields = { verifiedAgainst: { 'FR-1': 'h2' }, runHistory: [{ status: 'passed', at: 't' }], quarantined: true };
    await store.updateArtifact('story', story.id, storyFields as never);
    await store.updateArtifact('test-case', tc.id, { metadata: tcFields } as never);
    await store.syncToFiles();
    const reloaded = new ArtifactStore(fakeContext());
    await reloaded.loadFromFolder(vscode.Uri.file(dir));
    const s2 = reloaded.getState().epics!.flatMap(e => e.stories).find(x => x.id === story.id);
    const t2 = reloaded.getState().testCases!.find(x => x.id === tc.id);
    expect(s2).toMatchObject(storyFields);
    expect(t2).toMatchObject(tcFields);
  });

  it('does not delete the test design', () => {
    expect(fs.existsSync(path.join(dir, 'testing/test-design.json'))).toBe(true);
    expect(json(dir, 'testing/test-design.json').content.summary).toEqual(json(SAMPLE, 'testing/test-design.json').content.summary);
  });

  it('rewrites only the file that changed', async () => {
    const before = snapshot(dir);
    const storyId = store.getEpics()[0].stories[0].id;
    await store.updateArtifact('story', storyId, { status: 'in-progress' });
    await store.syncToFiles();
    const after = snapshot(dir);
    const changed = [...after.keys()].filter((f) => before.get(f) !== after.get(f));
    expect([...after.keys()].filter((f) => !before.has(f))).toEqual([]);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.filter((f) => !/epics?(\.json|\.md|\/)/.test(f))).toEqual([]);
  });

  it('leaves a file alone when only its key order differs', async () => {
    const file = path.join(dir, 'bmm/research.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf-8'));
    const { status, ...rest } = doc.metadata;
    const reordered = JSON.stringify({ ...doc, metadata: { status, ...rest } }, null, 2);
    fs.writeFileSync(file, reordered);
    const again = new ArtifactStore(fakeContext());
    await again.loadFromFolder(vscode.Uri.file(dir));
    again.markDirty();
    await again.syncToFiles();
    expect(fs.readFileSync(file, 'utf-8')).toBe(reordered);
  });

  it('gives every saved file a creation time', () => {
    const missing = [...snapshot(dir).entries()]
      .filter(([f]) => f.endsWith('.json'))
      .filter(([, text]) => { const m = JSON.parse(text).metadata; return m?.timestamps && !m.timestamps.created; })
      .map(([f]) => f);
    expect(missing).toEqual([]);
  });

  it('an update during a reload waits for it, instead of creating a blank story', async () => {
    const storyId = store.getEpics()[0].stories[0].id;
    const before = snapshot(dir);
    const reload = store.loadFromFolder(vscode.Uri.file(dir));
    const update = store.updateArtifact('story', storyId, { status: 'review' });
    await Promise.all([reload, update]);
    await store.syncToFiles();
    expect([...snapshot(dir).keys()].filter((f) => !before.has(f))).toEqual([]);
    expect(store.findArtifactById(storyId)?.artifact.status).toBe('review');
  });

  it("records its own saves, so an agent's edit window leaves them out", async () => {
    const storyId = store.getEpics()[0].stories[0].id;
    const before = snapshotArtifacts(dir);
    await new Promise((r) => setTimeout(r, 20));
    await store.updateArtifact('story', storyId, { status: 'review' });
    await store.syncToFiles();
    const after = snapshotArtifacts(dir);
    const changed = changedSince(before, after);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.filter((f) => !isOwnWrite(f, after.get(f)))).toEqual([]);
  });

  it("keeps a story's status and agent notes through save and reload", async () => {
    const storyId = store.getEpics()[0].stories[0].id;
    const note = { author: 'Dev', text: 'Used rules.ts', at: '2026-11-27 07:00' };
    await store.updateArtifact('story', storyId, { status: 'review', metadata: { agentNotes: [note] } });
    await store.syncToFiles();
    const again = new ArtifactStore(fakeContext());
    await again.loadFromFolder(vscode.Uri.file(dir));
    const story = again.findArtifactById(storyId)?.artifact as Record<string, unknown>;
    expect(story.status).toBe('review');
    expect(story.agentNotes).toEqual([note]);
  });

  it('keeps criteria and tasks ticked in the thread view through save and reload', async () => {
    const story = store.getEpics()[0].stories[0];
    const criteria = (story.acceptanceCriteria ?? [{ id: 'AC-1', criterion: 'Works' }]).map(ac => ({ ...ac, status: 'verified' as const }));
    const tasks = [{ id: 'T-1', description: 'Wire it', status: 'done' }];
    // The shape the thread view sends: the card's metadata with the changed list.
    await store.updateArtifact('story', story.id, { metadata: { acceptanceCriteria: criteria, tasks } });
    await store.syncToFiles();
    const again = new ArtifactStore(fakeContext());
    await again.loadFromFolder(vscode.Uri.file(dir));
    const saved = again.findArtifactById(story.id)?.artifact as Record<string, unknown>;
    expect(saved.acceptanceCriteria).toEqual(criteria);
    expect(saved.tasks).toEqual(tasks);
  });

  it('does not store the fields only a story card has (epic title, test cases)', async () => {
    const story = store.getEpics()[0].stories[0];
    const metadata = { epicTitle: 'Card only', testCases: [{ id: 'TC-x' }], storyPoints: 5 };
    await store.updateArtifact('story', story.id, { metadata } as never);
    const saved = store.findArtifactById(story.id)?.artifact as Record<string, unknown>;
    expect(Object.keys(saved).filter(k => ['epicTitle', 'testCases'].includes(k))).toEqual([]);
    expect(saved.storyPoints).toBe(5);
  });

  it('does not store an epic card’s roll-ups, but saves its dependencies', async () => {
    const epic = store.getEpics()[0];
    const metadata = { totalStoryCount: 9, doneStoryCount: 1, subGroups: { stories: { x: 1 } }, dependencies: ['EPIC-9'] };
    await store.updateArtifact('epic', epic.id, { metadata } as never);
    const saved = store.findArtifactById(epic.id)?.artifact as Record<string, unknown>;
    expect(Object.keys(saved).filter(k => ['totalStoryCount', 'doneStoryCount', 'subGroups'].includes(k))).toEqual([]);
    expect(saved.dependencies).toEqual(['EPIC-9']);
  });

  it('leaves loaded stories valid against the story schema, notes and all', async () => {
    schemaValidator.init(path.resolve(__dirname, '../../resources/_aac'));
    expect(schemaValidator.isInitialized()).toBe(true);
    const storyId = store.getEpics()[0].stories[0].id;
    await store.updateArtifact('story', storyId, { metadata: { agentNotes: [{ author: 'Dev', text: 'x', at: 't' }] } });
    const invalid = store.getEpics().flatMap((e) => e.stories)
      .map((s) => ({ id: s.id, errors: schemaValidator.validateChanges('story', s as never).errors }))
      .filter((r) => r.errors.length > 0);
    expect(invalid).toEqual([]);
  });

  it('does not let a policy check rewrite a story behind the change', async () => {
    schemaValidator.init(path.resolve(__dirname, '../../resources/_aac'));
    const story = store.getEpics()[0].stories[0] as unknown as Record<string, unknown>;
    story.uxReferences = ['board.fig'];            // shape an older file had
    await store.updateArtifact('story', story.id as string, { title: 'Renamed' });
    expect(story.uxReferences).toEqual(['board.fig']);
    expect(story.content).toBeUndefined();
    expect(store.findArtifactById(story.id as string)?.artifact).toMatchObject({ title: 'Renamed', uxReferences: ['board.fig'] });
  });

  it('still blocks a change that breaks the schema itself', async () => {
    schemaValidator.init(path.resolve(__dirname, '../../resources/_aac'));
    const storyId = store.getEpics()[0].stories[0].id;
    await expect(store.updateArtifact('story', storyId, { storyPoints: 'lots' } as never)).rejects.toThrow(/schema-conformance/);
  });

  it("does not read the board's own files as artifacts", async () => {
    const verdict = { verdict: 'COMPLETED', summary: 'Planned EPIC-1', lead: { assignments: [] }, run_id: 'r1' };
    fs.mkdirSync(path.join(dir, '_terminal-output'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_terminal-output/EPIC-1-aac-lead-dispatch-result.json'), JSON.stringify(verdict));
    fs.writeFileSync(path.join(dir, 'agent-team.json'), JSON.stringify({ agents: [], assignments: { 'EPIC-1': 'lead' } }));
    const epicCount = store.getEpics().length;
    const again = new ArtifactStore(fakeContext());
    await again.loadFromFolder(vscode.Uri.file(dir));
    expect(again.getEpics().map((e) => e.title)).not.toContain('Untitled Epic');
    expect(again.getEpics()).toHaveLength(epicCount);
  });

  it('ignores empty "Untitled Epic" leftovers an older version saved', async () => {
    const id = 'EPIC-1795736095173';
    const leftover = { metadata: { artifactType: 'epic', timestamps: { created: 'x' } }, content: { id, title: 'Untitled Epic', goal: '', status: 'draft', storyRefs: [] } };
    fs.mkdirSync(path.join(dir, 'epics/epic-1795736095173'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'epics/epic-1795736095173/epic.json'), JSON.stringify(leftover));
    const again = new ArtifactStore(fakeContext());
    await again.loadFromFolder(vscode.Uri.file(dir));
    expect(again.getEpics().map((e) => e.id)).not.toContain(id);
  });

  it('points the epics manifest at files that exist', () => {
    const refs = json(dir, 'epics.json').content.epics as Array<{ file: string }>;
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter((r) => !fs.existsSync(path.join(dir, r.file))).map((r) => r.file)).toEqual([]);
  });

  it('does not add epics on reload', async () => {
    const ids = store.getEpics().map((e) => e.id).sort();
    const again = new ArtifactStore(fakeContext());
    await again.loadFromFolder(vscode.Uri.file(dir));
    again.markDirty();
    await again.syncToFiles();
    expect(again.getEpics().map((e) => e.id).sort()).toEqual(ids);
    expect(ids.every((id) => !/^EPIC-\d{10,}$/.test(id))).toBe(true);
  });
});

describe('Canvas cards while a project loads', () => {
  it('leaves plans out until the project has loaded, then includes them', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-load-'));
    fs.cpSync(SAMPLE, dir, { recursive: true });
    const store = new ArtifactStore(fakeContext());
    const plan = { id: 'plan-1', title: 'Plan for S-1', goal: 'g', status: 'ready', sections: [], tasks: [], sourceArtifactId: 'S-1' } as never;
    const seen: number[] = [];
    store.onDidChangeArtifacts(() => { seen.push(buildArtifacts(store, undefined, [plan]).filter((a: { type: string }) => a.type === 'visual-plan').length); });
    await store.loadFromFolder(vscode.Uri.file(dir));
    expect(store.isLoading()).toBe(false);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.slice(0, -1).every((n) => n === 0)).toBe(true);
    expect(seen[seen.length - 1]).toBe(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

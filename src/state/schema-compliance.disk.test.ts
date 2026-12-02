// ─── Every file the store saves matches its schema ──────────────────────────
// Drives the store the way the canvas does (add each kind of artifact, edit
// it, save) and opens a project written by an older version, then checks
// every JSON file left in the folder against its schema, and that migrating
// lost nothing.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', async () => (await import('../test/real-fs-vscode.js')).realFsVscode());
// Edits never call AI; this records it if one tries.
const askBoardModel = vi.hoisted(() => vi.fn(async () => ({ ok: false as const, error: 'no AI in tests' })));
vi.mock('../workflow/harness/board-ask', async (orig) => ({ ...(await orig<object>()), askBoardModel }));

import * as vscode from 'vscode';
import { ArtifactStore } from './artifact-store';
import { schemaValidator } from './schema-validator';
import type { ArtifactChanges } from './reducer-types';

const SAMPLE = path.resolve(__dirname, '../../resources/sample-project');
const dirs: string[] = [];

function fakeContext(): vscode.ExtensionContext {
  return {
    subscriptions: [],
    globalState: { get: () => undefined, update: async () => {} },
    workspaceState: { get: () => undefined, update: async () => {} },
    secrets: {},
  } as unknown as vscode.ExtensionContext;
}

/** A project folder of its own, inside a fresh temp folder that also holds its `.bmad-backup`. */
function tempDir(prefix: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(root);
  const dir = path.join(root, 'project');
  fs.mkdirSync(dir);
  return dir;
}

function writeJson(dir: string, rel: string, data: unknown): void {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

const readJson = (dir: string, rel: string) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf-8'));

/** Artifact JSON files the store reads (dot-folders such as `.deprecated_implementation` are skipped by the loader too). */
function artifactFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.json')) out.push(path.relative(dir, full).split(path.sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** `file: problem` for every saved file that names a schema'd type and fails it. */
function schemaProblems(dir: string): string[] {
  return artifactFiles(dir).flatMap((rel) => {
    const data = readJson(dir, rel);
    const type = data?.metadata?.artifactType;
    if (typeof type !== 'string') return [`${rel}: no metadata.artifactType`];
    return schemaValidator.validate(type, data, rel).errors.map((e) => `${rel}: ${e}`);
  });
}

async function openAndSave(dir: string): Promise<ArtifactStore> {
  const store = new ArtifactStore(fakeContext());
  await store.loadFromFolder(vscode.Uri.file(dir));
  store.markDirty();
  await store.syncToFiles();
  return store;
}

beforeAll(() => {
  schemaValidator.init(path.resolve(__dirname, '../../resources/_aac'));
});

afterEach(() => {
  for (const root of dirs.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('artifacts saved from the canvas', { timeout: 60_000 }, () => {
  it('match their schemas after adding and editing every kind of card', async () => {
    const dir = tempDir('aac-canvas-');
    fs.cpSync(SAMPLE, dir, { recursive: true });
    const store = await openAndSave(dir);

    const epic = store.createEpic();
    const story = store.createStory(epic.id);
    const requirement = store.createRequirement();
    store.createUseCase(epic.id);
    store.createTestCase(story.id);
    store.createTestStrategy(epic.id);
    store.createProductBrief();
    store.createPRD();
    store.createArchitecture();
    store.createOrUpdateVision();
    await store.updateArtifact('epic', epic.id, { title: 'Checkout', description: 'Pay for an order' } as ArtifactChanges);
    await store.updateArtifact('story', story.id, { title: 'Pay by card', priority: 'P1' } as ArtifactChanges);
    await store.updateArtifact('requirement', requirement.id, { title: 'Card payments', description: 'Accept cards' } as ArtifactChanges);
    store.markDirty();
    await store.syncToFiles();

    expect(schemaProblems(dir)).toEqual([]);
    const saved = artifactFiles(dir).map((rel) => readJson(dir, rel)).find((d) => d.content?.id === story.id);
    expect(saved?.content).toMatchObject({ title: 'Pay by card', priority: 'P1', epicId: epic.id });
    // Filling the new story's missing fields used placeholders, not AI.
    expect(askBoardModel).not.toHaveBeenCalled();
  });

  it('saves an off-schema value sent by the canvas or a chat tool in its schema form', async () => {
    const dir = tempDir('aac-canvas-');
    fs.cpSync(SAMPLE, dir, { recursive: true });
    const store = await openAndSave(dir);
    const storyId = store.getEpics()[0].stories[0].id;

    // "approved" is a board column name, not a story status value.
    await store.updateArtifact('story', storyId, { status: 'approved' } as ArtifactChanges);

    expect(schemaProblems(dir)).toEqual([]);
    const reloaded = new ArtifactStore(fakeContext());
    await reloaded.loadFromFolder(vscode.Uri.file(dir));
    expect(reloaded.findArtifactById(storyId)?.artifact.status).toBe('ready');
  });
});

/** A project as older versions wrote it. */
function writeLegacyProject(dir: string): void {
  // No { metadata, content } envelope, the vision as one sentence, personas as strings.
  writeJson(dir, 'vision.json', { productName: 'Legacy', vision: 'Teams finish what they start', targetUsers: ['Developers', 'Product managers'] });
  writeJson(dir, 'prd.json', {
    productOverview: { productName: 'Legacy', purpose: 'Track work' },
    requirements: { functional: [{ id: 'FR-1', title: 'Sign in', description: 'Users sign in', priority: 'high' }] },
  });
  // An envelope without timestamps or schemaVersion.
  writeJson(dir, 'product-brief.json', { metadata: { artifactType: 'product-brief' }, content: { productName: 'Legacy', tagline: 'Finish work', targetUsers: ['Developers'] } });
  // All epics and inline stories in one file; done work marked with booleans.
  writeJson(dir, 'planning/epics.json', {
    metadata: { artifactType: 'epics', schemaVersion: '1.0.0' },
    content: {
      epics: [{
        id: 'EPIC-1', title: 'Accounts', goal: 'People can sign in', status: 'partial',
        stories: [{
          id: '1.1', title: 'Sign-in form', completed: true,
          userStory: { asA: 'user', iWant: 'to sign in', soThat: 'I see my work' },
          acceptanceCriteria: [{ given: 'an account', when: 'I sign in', then: 'I see my board', verified: true }],
          tasks: [{ id: 'T1', description: 'Build the form', completed: true }],
        }, {
          id: '1.2', title: 'Sign out', status: 'in_progress',
          userStory: { asA: 'user', iWant: 'to sign out', soThat: 'my account is safe' },
          acceptanceCriteria: ['I can sign out from any page'],
        }],
      }],
    },
  });
  // A story from the old implementation/ folder, with a board column as its status.
  writeJson(dir, 'epics/epic-1/implementation/1.3-reset.json', {
    metadata: { artifactType: 'story' },
    content: { id: '1.3', epicId: 'EPIC-1', title: 'Reset password', status: 'approved', userStory: { asA: 'user', iWant: 'to reset my password', soThat: 'I can get back in' } },
  });
}

describe('opening a project an older version wrote', { timeout: 60_000 }, () => {
  it('saves every file in a form that matches its schema', async () => {
    const dir = tempDir('aac-legacy-');
    writeLegacyProject(dir);
    await openAndSave(dir);
    expect(schemaProblems(dir)).toEqual([]);
  });

  it('keeps done work done, verified criteria verified, and the vision text', async () => {
    const dir = tempDir('aac-legacy-');
    writeLegacyProject(dir);
    await openAndSave(dir);

    const reloaded = new ArtifactStore(fakeContext());
    await reloaded.loadFromFolder(vscode.Uri.file(dir));
    const epic = reloaded.getEpics()[0];
    const byId = new Map(epic.stories.map((s) => [s.id, s]));
    expect([...byId.keys()].sort()).toEqual(['1.1', '1.2', '1.3']);
    expect(byId.get('1.1')).toMatchObject({ status: 'done' });
    expect(byId.get('1.1')?.acceptanceCriteria?.[0]).toMatchObject({ status: 'verified' });
    expect(byId.get('1.1')?.tasks?.[0]).toMatchObject({ status: 'implemented' });
    expect(byId.get('1.2')).toMatchObject({ status: 'in-progress' });
    expect(byId.get('1.3')).toMatchObject({ status: 'ready', title: 'Reset password' });
    expect(epic.status).toBe('in-progress');

    expect(readJson(dir, 'vision.json').content.vision.statement).toBe('Teams finish what they start');
    expect(readJson(dir, 'vision.json').content.targetUsers).toEqual([
      expect.objectContaining({ persona: 'Developers' }), expect.objectContaining({ persona: 'Product managers' }),
    ]);
    expect(readJson(dir, 'prd.json').content.requirements.functional[0]).toMatchObject({ id: 'FR-1', title: 'Sign in', priority: 'must-have' });
    expect(reloaded.getLoadValidationIssues()).toEqual([]);
  });

  it('rewrites files where they are, instead of leaving a stale copy beside a new one', async () => {
    const dir = tempDir('aac-legacy-');
    writeLegacyProject(dir);
    await openAndSave(dir);
    const files = artifactFiles(dir);
    expect(files).toContain('prd.json');
    expect(files).toContain('product-brief.json');
    expect(files).not.toContain('planning/prd.json');
    expect(files).not.toContain('discovery/product-brief.json');
    // The bare file's old top-level fields moved into the envelope.
    expect(Object.keys(readJson(dir, 'vision.json')).sort()).toEqual(['content', 'metadata']);
  });

  it('backs the originals up before the first save repairs them', async () => {
    const dir = tempDir('aac-legacy-');
    writeLegacyProject(dir);
    const original = fs.readFileSync(path.join(dir, 'vision.json'), 'utf-8');
    await openAndSave(dir);

    const backupRoot = path.join(path.dirname(dir), '.bmad-backup');
    const backups = fs.readdirSync(backupRoot).map((name) => path.join(backupRoot, name))
      .filter((b) => fs.existsSync(path.join(b, 'vision.json')) && fs.readFileSync(path.join(b, 'vision.json'), 'utf-8') === original);
    expect(backups.length).toBeGreaterThan(0);
  });

  it('does not change a second time when opened and saved again', async () => {
    const dir = tempDir('aac-legacy-');
    writeLegacyProject(dir);
    await openAndSave(dir);
    const first = new Map(artifactFiles(dir).map((rel) => [rel, fs.readFileSync(path.join(dir, rel), 'utf-8')]));
    await openAndSave(dir);
    const second = new Map(artifactFiles(dir).map((rel) => [rel, fs.readFileSync(path.join(dir, rel), 'utf-8')]));
    expect([...second.keys()]).toEqual([...first.keys()]);
    for (const [rel, text] of first) expect({ rel, text: second.get(rel) }).toEqual({ rel, text });
  });
});

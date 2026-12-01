// What a chat turn's agent changed, shown and undone through a git snapshot.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { changesMarkdown, changesSince as changesWithHashes, hasBefore, snapshotContent, takeSnapshot, undoChanges } from './turn-snapshot';
import type { TurnSnapshot } from './turn-snapshot';

/** Changes as kind and file only (the after-run hash is tested on its own). */
const changesSince = async (snap: TurnSnapshot) => (await changesWithHashes(snap)).map(({ file, kind }) => ({ file, kind }));

let ws = '';
const git = (...args: string[]) => cp.execFileSync('git', args, { cwd: ws, stdio: 'pipe' });
const write = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true }); fs.writeFileSync(path.join(ws, rel), text); };
// Git may restore a file with the platform's line endings (core.autocrlf); compare the text.
const read = (rel: string) => fs.readFileSync(path.join(ws, rel), 'utf-8').replace(/\r\n/g, '\n');

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-snap-'));
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  write('src/tasks.js', 'export const tasks = [];\n');
  write('README.md', 'TaskFlow\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  write('src/tasks.js', 'export const tasks = [1];\n'); // your own edit, not committed
  write('notes.txt', 'my notes\n'); // untracked, yours
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe("a chat turn's changes", () => {
  it('leaves a file you changed again after the run, and puts back the rest', async () => {
    const snap = (await takeSnapshot(ws))!;
    write('src/tasks.js', 'agent edit');
    write('README.md', 'agent readme');
    const changes = await changesWithHashes(snap);
    write('src/tasks.js', 'your edit after the run');
    const result = await undoChanges(snap, changes);
    expect(result).toEqual({ failed: [], changedSince: ['src/tasks.js'] });
    expect(read('src/tasks.js')).toBe('your edit after the run');
    expect(read('README.md')).toBe('TaskFlow\n');
  });

  it('removes the folders a new file leaves empty when it is undone', async () => {
    const snap = (await takeSnapshot(ws))!;
    write('src/board/new/widget.js', 'agent');
    expect((await undoChanges(snap, await changesWithHashes(snap))).failed).toEqual([]);
    expect(fs.existsSync(path.join(ws, 'src', 'board'))).toBe(false);
    expect(fs.existsSync(path.join(ws, 'src', 'tasks.js'))).toBe(true);
  });

  it('lists and puts back files whose names have accents or spaces', async () => {
    write('docs/café notes.md', 'v1\n');
    git('add', '.');
    git('commit', '-qm', 'accents');
    const snap = (await takeSnapshot(ws))!;
    write('docs/café notes.md', 'agent\n');
    const changes = await changesWithHashes(snap);
    expect(changes.map(c => c.file)).toContain('docs/café notes.md');
    expect((await undoChanges(snap, changes)).failed).toEqual([]);
    expect(read('docs/café notes.md')).toBe('v1\n');
  });

  it('lists what the agent added, changed and removed, leaving your earlier edits out', async () => {
    const snap = (await takeSnapshot(ws))!;
    write('src/tasks.js', 'export const tasks = [1, 2];\n');
    write('src/graph.js', 'export {};\n');
    fs.rmSync(path.join(ws, 'README.md'));
    write('notes.txt', 'my notes\nand the agent\n');
    expect(await changesSince(snap)).toEqual([
      { file: 'notes.txt', kind: 'modified' },
      { file: 'README.md', kind: 'deleted' },
      { file: 'src/graph.js', kind: 'added' },
      { file: 'src/tasks.js', kind: 'modified' },
    ]);
    expect(await snapshotContent(snap, 'src/tasks.js')).toBe('export const tasks = [1];\n');
    expect(await snapshotContent(snap, 'notes.txt')).toBe('my notes\n');
    expect(await snapshotContent(snap, 'src/graph.js')).toBe('');
  });

  it('puts every file back as it was before the turn, your own edits included', async () => {
    const snap = (await takeSnapshot(ws))!;
    write('src/tasks.js', 'broken');
    write('src/graph.js', 'export {};\n');
    fs.rmSync(path.join(ws, 'README.md'));
    write('notes.txt', 'overwritten');
    expect((await undoChanges(snap, await changesSince(snap))).failed).toEqual([]);
    expect(read('src/tasks.js')).toBe('export const tasks = [1];\n');
    expect(read('README.md')).toBe('TaskFlow\n');
    expect(read('notes.txt')).toBe('my notes\n');
    expect(fs.existsSync(path.join(ws, 'src/graph.js'))).toBe(false);
    expect(await changesSince(snap)).toEqual([]);
  });

  it('puts back a large file git does not track', async () => {
    const big = 'x'.repeat(2 * 1024 * 1024);
    write('data/export.csv', big);
    const snap = (await takeSnapshot(ws))!;
    write('data/export.csv', 'truncated by the agent');
    expect(await changesSince(snap)).toEqual([{ file: 'data/export.csv', kind: 'modified' }]);
    expect((await undoChanges(snap, await changesSince(snap))).failed).toEqual([]);
    expect(read('data/export.csv')).toBe(big);
  });

  it('works for a project in a subfolder of its repository', async () => {
    write('app/src/main.js', 'one\n');
    git('add', '.');
    git('commit', '-qm', 'app');
    const app = path.join(ws, 'app');
    const snap = (await takeSnapshot(app))!;
    write('app/src/main.js', 'two\n');
    write('src/tasks.js', 'outside the project\n');
    const changes = await changesSince(snap);
    expect(changes).toEqual([{ file: 'src/main.js', kind: 'modified' }]);
    expect(await snapshotContent(snap, 'src/main.js')).toBe('one\n');
    expect((await undoChanges(snap, changes)).failed).toEqual([]);
    expect(read('app/src/main.js')).toBe('one\n');
  });

  it('outside git, copies the project aside and shows and undoes the same way', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-plain-'));
    const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(plain, rel)), { recursive: true }); fs.writeFileSync(path.join(plain, rel), text); };
    try {
      put('src/tasks.js', 'export const tasks = [];' + String.fromCharCode(10));
      put('README.md', 'TaskFlow');
      put('node_modules/lib/index.js', 'not snapshotted');
      const snap = (await takeSnapshot(plain))!;
      expect(snap.commit).toBeUndefined();
      expect(snap.copied.has('node_modules/lib/index.js')).toBe(false);
      await new Promise((r) => setTimeout(r, 20));
      put('src/tasks.js', 'broken');
      put('src/graph.js', 'export {};');
      fs.rmSync(path.join(plain, 'README.md'));
      const changes = await changesSince(snap);
      expect(changes).toEqual([
        { file: 'README.md', kind: 'deleted' },
        { file: 'src/graph.js', kind: 'added' },
        { file: 'src/tasks.js', kind: 'modified' },
      ]);
      expect(await snapshotContent(snap, 'src/tasks.js')).toBe('export const tasks = [];' + String.fromCharCode(10));
      expect((await undoChanges(snap, changes)).failed).toEqual([]);
      expect(fs.readFileSync(path.join(plain, 'src/tasks.js'), 'utf-8')).toBe('export const tasks = [];' + String.fromCharCode(10));
      expect(fs.readFileSync(path.join(plain, 'README.md'), 'utf-8')).toBe('TaskFlow');
      expect(fs.existsSync(path.join(plain, 'src/graph.js'))).toBe(false);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });

  it('outside git, a very large project gets its changes listed, not undone', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-big-'));
    try {
      for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(plain, `f${i}.txt`), String(i));
      const snap = (await takeSnapshot(plain, { copy: 3, list: 10 }))!;
      expect(snap.listOnly).toBe(true);
      await new Promise((r) => setTimeout(r, 20));
      fs.writeFileSync(path.join(plain, 'f1.txt'), 'changed');
      fs.writeFileSync(path.join(plain, 'new.txt'), 'new');
      const changes = await changesSince(snap);
      expect(changes).toEqual([{ file: 'f1.txt', kind: 'modified' }, { file: 'new.txt', kind: 'added' }]);
      expect(hasBefore(snap, 'f1.txt', 'modified')).toBe(false);
      // The agent's new file can be removed; the changed one cannot be put back.
      expect((await undoChanges(snap, changes)).failed).toEqual(['f1.txt']);
      expect(fs.existsSync(path.join(plain, 'new.txt'))).toBe(false);
      expect(await takeSnapshot(plain, { copy: 3, list: 4 })).toBeUndefined();
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });

  it('says nothing when nothing changed', () => {
    expect(changesMarkdown([])).toBe('');
    expect(changesMarkdown([{ file: 'src/a.ts', kind: 'added' }])).toContain('**The agent changed 1 file:**');
  });
});

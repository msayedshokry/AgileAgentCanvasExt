// What a chat turn's agent changed, shown and undone through a git snapshot.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { changesMarkdown, changesSince, snapshotContent, takeSnapshot, undoChanges } from './turn-snapshot';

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
    expect(await undoChanges(snap, await changesSince(snap))).toEqual([]);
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
    expect(await undoChanges(snap, await changesSince(snap))).toEqual([]);
    expect(read('data/export.csv')).toBe(big);
  });

  it('has no snapshot outside a git repository, and says nothing when nothing changed', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-plain-'));
    try { expect(await takeSnapshot(plain)).toBeUndefined(); } finally { fs.rmSync(plain, { recursive: true, force: true }); }
    expect(changesMarkdown([])).toBe('');
    expect(changesMarkdown([{ file: 'src/a.ts', kind: 'added' }])).toContain('**The agent changed 1 file:**\n- `src/a.ts` (added)');
  });
});

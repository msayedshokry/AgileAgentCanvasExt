// A card run's automatic commit stays inside the project folder.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AutonomousGit, type GitRunner } from './autonomous-git';

let repo = '';
const git = (...args: string[]) => cp.execFileSync('git', args, { cwd: repo, encoding: 'utf-8' });
const write = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };

const realGit: GitRunner = {
  isAvailable: async () => true,
  run: (args, cwd) => new Promise((resolve, reject) => cp.execFile('git', args, { cwd }, (err, out) => (err ? reject(err) : resolve(out)))),
};

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-autogit-'));
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  write('notes/private.txt', 'mine');
  write('project/src/tasks.js', 'one');
  git('add', '-A');
  git('commit', '-qm', 'init');
});
afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

describe("a card run's commit in a project inside a larger repository", () => {
  it('stages and commits only the project folder; other staged and untracked files stay out', async () => {
    write('project/src/tasks.js', 'two');
    write('project/src/graph.js', 'new');
    write('notes/private.txt', 'changed, and staged by you');
    git('add', 'notes/private.txt');
    write('elsewhere/untracked.txt', 'not the agent\'s');
    const g = new AutonomousGit();
    g.setRunner(realGit);
    expect(await g.maybeCommit('S-1', 'dev', path.join(repo, 'project'))).not.toBeNull();
    expect(git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort()).toEqual(['project/src/graph.js', 'project/src/tasks.js']);
    // Your own staged change is still staged, and the untracked file untouched.
    expect(git('diff', '--cached', '--name-only').trim()).toBe('notes/private.txt');
    expect(git('status', '--porcelain', '--', 'elsewhere').trim()).toBe('?? elsewhere/');
  });

  it('makes an empty marker commit without taking anything staged elsewhere', async () => {
    write('notes/private.txt', 'staged by you');
    git('add', 'notes/private.txt');
    const g = new AutonomousGit();
    g.setRunner(realGit);
    expect(await g.maybeCommit('S-2', 'dev', path.join(repo, 'project'))).not.toBeNull();
    expect(git('show', '--name-only', '--format=', 'HEAD').trim()).toBe('');
    expect(git('log', '-1', '--format=%s').trim()).toBe('agent: dev completed S-2');
    expect(git('diff', '--cached', '--name-only').trim()).toBe('notes/private.txt');
  });
});

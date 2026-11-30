// ─── Integration test: reading code links from a real git repository ────────

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { clampDepth, readGitHistorySync, relativeToProject } from './git-history';

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, stdio: 'ignore' });
}

describe('readGitHistorySync', () => {
  it("gives a board card's merge commit the files the card changed, even when the agent's own commits don't name the story", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-git-'));
    try {
      git(dir, 'init', '-q', '-b', 'main');
      fs.writeFileSync(path.join(dir, 'README.md'), 'x');
      git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
      git(dir, 'checkout', '-q', '-b', 'card/S-1.2');
      fs.mkdirSync(path.join(dir, 'src'));
      fs.writeFileSync(path.join(dir, 'src', 'refund.ts'), 'export {}');
      git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'wip: refunds'); // no story id
      git(dir, 'checkout', '-q', 'main');
      git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge card/S-1.2: agent: Refund (S-1.2)', 'card/S-1.2');

      const commits = readGitHistorySync(dir);
      const merge = commits.find(c => c.message.includes('(S-1.2)'));
      expect(merge?.files).toEqual(['src/refund.ts']);
      expect(commits.find(c => c.message.startsWith('wip'))?.files).toEqual(['src/refund.ts']); // branch commits still read
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('relativeToProject and depth', () => {
  it("links a plain merged branch through its own commits that name the story", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-git-branch-'));
    try {
      git(dir, 'init', '-q', '-b', 'main');
      fs.writeFileSync(path.join(dir, 'README.md'), 'x');
      git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
      git(dir, 'checkout', '-q', '-b', 'feature/refunds');
      fs.writeFileSync(path.join(dir, 'a.ts'), '1');
      git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'feat: S-1.2 add a');
      git(dir, 'checkout', '-q', 'main');
      git(dir, 'merge', '-q', '--no-ff', '--no-edit', 'feature/refunds'); // default message, no story id
      const commits = readGitHistorySync(dir);
      expect(commits.find(c => c.message.includes('S-1.2'))?.files).toEqual(['a.ts']);
      expect(commits.find(c => c.message.startsWith('Merge'))?.files).toEqual(['a.ts']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('makes paths relative to a project in a subfolder and drops files outside it', () => {
    const commits = [{ sha: 'a', message: 'S-1.2: x', files: ['app/src/a.ts', 'docs/readme.md', 'app/b.ts'] }];
    expect(relativeToProject(commits, 'app/')[0].files).toEqual(['src/a.ts', 'b.ts']);
    expect(relativeToProject(commits, '')[0].files).toEqual(commits[0].files);
  });

  it('keeps the depth setting within bounds', () => {
    expect([clampDepth(undefined), clampDepth(0), clampDepth(500.7), clampDepth(1e9), clampDepth('x')]).toEqual([2000, 1, 500, 100000, 2000]);
  });

  it('reads a project inside a subfolder of the repository', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-git-sub-'));
    try {
      git(dir, 'init', '-q', '-b', 'main');
      fs.mkdirSync(path.join(dir, 'app', 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'app', 'src', 'a.ts'), '1');
      fs.writeFileSync(path.join(dir, 'other.txt'), '1');
      git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'S-1.2: add a');
      expect(readGitHistorySync(path.join(dir, 'app'))[0].files).toEqual(['src/a.ts']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

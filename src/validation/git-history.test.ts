// ─── Integration test: reading code links from a real git repository ────────

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readGitHistorySync } from './git-history';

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
      expect(commits.some(c => c.message.startsWith('wip'))).toBe(false); // only the main line
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

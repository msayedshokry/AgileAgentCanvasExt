// ─── Git history for code links ─────────────────────────────────────────────
// Reads recent commits (message + changed files) so commits that name a story
// count as its code. Cached and refreshed at most every REFRESH_MS; a folder
// that is not a git repository (or no git on PATH) simply has no commits.

import { execFile, execFileSync } from 'child_process';
import { GIT_LOG_ARGS, parseGitLog } from './code-links';
import type { CommitInfo } from './code-links';

const REFRESH_MS = 30_000;
const GIT_TIMEOUT_MS = 10_000;
const MAX_BUFFER = 32 * 1024 * 1024;

let cache: { root: string; commits: readonly CommitInfo[]; at: number } | null = null;

/** The last commits read for `root` ([] until a refresh finishes). */
export function cachedCommits(root: string | null): readonly CommitInfo[] {
  return root && cache?.root === root ? cache.commits : [];
}

/** Re-read the history when it is older than REFRESH_MS (or for another root). Never throws. */
export function refreshGitHistory(root: string, now: number = Date.now()): Promise<readonly CommitInfo[]> {
  if (cache?.root === root && now - cache.at < REFRESH_MS) return Promise.resolve(cache.commits);
  return new Promise(resolve => {
    execFile('git', ['-C', root, ...GIT_LOG_ARGS], { timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true }, (err, stdout) => {
      const commits = err ? [] : parseGitLog(String(stdout));
      cache = { root, commits, at: Date.now() };
      resolve(commits);
    });
  });
}

/** For the CLI: read the history once, synchronously. */
export function readGitHistorySync(root: string): readonly CommitInfo[] {
  try {
    return parseGitLog(execFileSync('git', ['-C', root, ...GIT_LOG_ARGS], {
      timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    }).toString('utf8'));
  } catch {
    return [];
  }
}

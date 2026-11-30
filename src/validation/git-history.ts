// ─── Git history for code links ─────────────────────────────────────────────
// Reads recent commits (message + changed files) so commits that name a story
// count as its code. Cached and refreshed at most every REFRESH_MS; a folder
// that is not a git repository (or no git on PATH) simply has no commits.
//
// git reports paths from the repository root. When the project is a subfolder
// of the repository (a monorepo), paths are made relative to the project and
// files outside it are dropped, so they match story file lists and traces.

import { execFile, execFileSync } from 'child_process';
import { DEFAULT_GIT_DEPTH, gitLogArgs, parseGitLog } from './code-links';
import type { CommitInfo } from './code-links';

const REFRESH_MS = 30_000;
const GIT_TIMEOUT_MS = 10_000;
const MAX_BUFFER = 64 * 1024 * 1024;
const MAX_DEPTH = 100_000;

/** A usable commit count from a setting (falls back to the default). */
export function clampDepth(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : DEFAULT_GIT_DEPTH;
  return Math.min(Math.max(n, 1), MAX_DEPTH);
}

/** Commits with paths made relative to the project (`prefix` = its path inside the repo, e.g. "app/"). */
export function relativeToProject(commits: readonly CommitInfo[], prefix: string): CommitInfo[] {
  const p = prefix.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!p) return [...commits];
  const withSlash = p.endsWith('/') ? p : `${p}/`;
  return commits.map(c => ({ ...c, files: c.files.filter(f => f.startsWith(withSlash)).map(f => f.slice(withSlash.length)) }));
}

let cache: { key: string; commits: readonly CommitInfo[]; at: number } | null = null;

/** The last commits read for `root` ([] until a refresh finishes). */
export function cachedCommits(root: string | null): readonly CommitInfo[] {
  return root && cache?.key.startsWith(`${root}\n`) ? cache.commits : [];
}

function run(root: string, args: string[]): Promise<string | null> {
  return new Promise(resolve => {
    execFile('git', ['-C', root, ...args], { timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true },
      (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

/** Re-read the history when it is older than REFRESH_MS (or for another root or depth). Never throws. */
export async function refreshGitHistory(root: string, depth: number = DEFAULT_GIT_DEPTH, now: number = Date.now()): Promise<readonly CommitInfo[]> {
  const key = `${root}\n${depth}`;
  if (cache?.key === key && now - cache.at < REFRESH_MS) return cache.commits;
  const args = gitLogArgs(depth);
  const [commitLog, mergeLog, prefix] = await Promise.all([
    run(root, args.commits), run(root, args.merges), run(root, ['rev-parse', '--show-prefix']),
  ]);
  const parsed = [...parseGitLog(commitLog ?? ''), ...parseGitLog(mergeLog ?? '')];
  const commits = commitLog === null ? [] : relativeToProject(parsed, (prefix ?? '').trim());
  cache = { key, commits, at: Date.now() };
  return commits;
}

/** Forget the cached history so the next refresh re-reads it (new commit, checkout). */
export function invalidateGitHistory(): void {
  cache = null;
}

/** For the CLI: read the history once, synchronously. */
export function readGitHistorySync(root: string, depth: number = DEFAULT_GIT_DEPTH): readonly CommitInfo[] {
  const opts = { timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'] };
  try {
    const args = gitLogArgs(depth);
    const read = (a: string[]) => execFileSync('git', ['-C', root, ...a], opts).toString('utf8');
    const prefix = read(['rev-parse', '--show-prefix']).trim();
    return relativeToProject([...parseGitLog(read(args.commits)), ...parseGitLog(read(args.merges))], prefix);
  } catch {
    return [];
  }
}

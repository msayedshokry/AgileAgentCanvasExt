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
  const [log, prefix] = await Promise.all([run(root, gitLogArgs(depth)), run(root, ['rev-parse', '--show-prefix'])]);
  const commits = log === null ? [] : relativeToProject(parseGitLog(log), (prefix ?? '').trim());
  cache = { key, commits, at: Date.now() };
  return commits;
}

/** For the CLI: read the history once, synchronously. */
export function readGitHistorySync(root: string, depth: number = DEFAULT_GIT_DEPTH): readonly CommitInfo[] {
  const opts = { timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'] };
  try {
    const log = execFileSync('git', ['-C', root, ...gitLogArgs(depth)], opts).toString('utf8');
    const prefix = execFileSync('git', ['-C', root, 'rev-parse', '--show-prefix'], opts).toString('utf8').trim();
    return relativeToProject(parseGitLog(log), prefix);
  } catch {
    return [];
  }
}

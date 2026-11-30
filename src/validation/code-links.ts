// ─── Code links: which files implement a story ──────────────────────────────
// Two sources:
//   record  — the files a story's dev record lists (devAgentRecord.filesModified)
//   commit  — the files changed by git commits whose message names the story
//             ("S-1.2: add refunds", "Refs S-1.2"), when the caller supplies
//             the history (ValidationConfig.commits)
// Pure: the git log is read by the extension or the CLI and passed in.

import type { ProjectIndex } from './project-index';
import { storyFiles } from './project-index';
import type { StoryFile } from './project-index';
import { workspaceRelative } from './config';
import type { ValidationConfig } from './config';


export interface CommitInfo {
  sha: string;
  /** Commit time (ISO 8601), when git reported it. */
  date?: string;
  message: string;
  /** Repository-relative paths the commit changed. */
  files: readonly string[];
}

export interface CodeFile extends StoryFile {
  source: 'record' | 'commit';
}

const RECORD_SEP = '\x1e';
const FIELD_SEP = '\x1f';

/**
 * The two `git log` reads whose outputs `parseGitLog` reads and the caller
 * concatenates:
 *   commits — every ordinary commit, on any merged branch ("feat: S-1.2 …")
 *   merges  — each main-line merge with the files it brought in, against its
 *             first parent (a board card arrives as "Merge card/…: agent: …
 *             (S-1.2)" while the agent's own commits inside it may not name
 *             the story)
 * core.quotePath=false: non-ASCII paths come out as written, not quoted.
 */
export const DEFAULT_GIT_DEPTH = 2000;

export function gitLogArgs(depth: number = DEFAULT_GIT_DEPTH): { commits: string[]; merges: string[] } {
  // %aI: the author date, which a rebase, cherry-pick or amend keeps (the committer date moves).
  const common = ['-n', String(depth), '--name-only', `--format=${RECORD_SEP}%H${FIELD_SEP}%aI${FIELD_SEP}%B${FIELD_SEP}`];
  return {
    commits: ['-c', 'core.quotePath=false', 'log', '--no-merges', ...common],
    merges: ['-c', 'core.quotePath=false', 'log', '--merges', '-m', '--first-parent', ...common],
  };
}

/** The ordinary-commit read at the default depth. */
export const GIT_LOG_ARGS = gitLogArgs().commits;

export function parseGitLog(text: string): CommitInfo[] {
  return text.split(RECORD_SEP).map(chunk => chunk.trim() ? chunk : '').filter(Boolean).flatMap(chunk => {
    const [sha, date, message, rest = ''] = chunk.split(FIELD_SEP);
    if (!sha?.trim()) return [];
    const files = rest.split(/\r?\n/).map(f => f.trim()).filter(Boolean);
    const when = (date ?? '').trim();
    return [{ sha: sha.trim(), ...(when ? { date: when } : {}), message: (message ?? '').trim(), files }];
  });
}

/** Id-like tokens in a commit message ("S-1.2", "1.1-ACC-001"); a sentence's final dot is dropped. */
const TOKEN = /[A-Za-z0-9._-]+/g;

function idTokens(message: string): Set<string> {
  const out = new Set<string>();
  for (const m of message.match(TOKEN) ?? []) {
    const token = m.replace(/\.+$/, '');
    if (token) out.add(token);
  }
  return out;
}

/**
 * Story id → files from commits that name it. One pass over the commits,
 * looking each message's tokens up in the story ids; cached for as long as
 * the same commit list and story ids come back (validation runs often — on
 * every canvas render — and builds a new index each time).
 */
let commitFilesCache: { commits: readonly CommitInfo[]; storyKey: string; artifactsDir: string; byStory: Map<string, CodeFile[]> } | null = null;
/** Same index, same answer: skips rebuilding the story key on every call within a validation. */
const perIndex = new WeakMap<ProjectIndex, { commits: readonly CommitInfo[]; artifactsDir: string; byStory: Map<string, CodeFile[]> }>();

/** True for files inside the project's artifacts folder: editing artifacts is not code. */
export function isArtifactPath(file: string, artifactsDir: string | undefined): boolean {
  const dir = (artifactsDir ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  return !!dir && (file === dir || file.startsWith(`${dir}/`));
}

function commitFilesByStory(index: ProjectIndex, commits: readonly CommitInfo[], artifactsDir = ''): Map<string, CodeFile[]> {
  const hit = perIndex.get(index);
  if (hit && hit.commits === commits && hit.artifactsDir === artifactsDir) return hit.byStory;
  const storyKey = [...index.stories.keys()].join('\n');
  if (commitFilesCache && commitFilesCache.commits === commits && commitFilesCache.storyKey === storyKey && commitFilesCache.artifactsDir === artifactsDir) {
    perIndex.set(index, { commits, artifactsDir, byStory: commitFilesCache.byStory });
    return commitFilesCache.byStory;
  }
  const byStory = new Map<string, Map<string, CodeFile>>();
  for (const c of commits) {
    for (const token of idTokens(c.message)) {
      if (!index.stories.has(token)) continue;
      const files = byStory.get(token) ?? new Map<string, CodeFile>();
      for (const f of c.files) {
        if (isArtifactPath(f, artifactsDir)) continue;
        if (!files.has(f)) files.set(f, { path: f, action: `commit ${c.sha.slice(0, 7)}`, description: c.message.split('\n')[0], source: 'commit' });
      }
      byStory.set(token, files);
    }
  }
  const result = new Map<string, CodeFile[]>([...byStory].map(([id, files]) => [id, [...files.values()]]));
  commitFilesCache = { commits, storyKey, artifactsDir, byStory: result };
  perIndex.set(index, { commits, artifactsDir, byStory: result });
  return result;
}

/** Commits whose message names the story (same id matching as code links), newest first as given. */
export function storyCommits(storyId: string, commits: readonly CommitInfo[]): CommitInfo[] {
  return commits.filter(c => idTokens(c.message).has(storyId));
}

/** Every file that implements a story: its dev record first, then commits that name it. */
export function storyCodeFiles(index: ProjectIndex, storyId: string, config: ValidationConfig): CodeFile[] {
  const entry = index.stories.get(storyId);
  if (!entry) return [];
  const recorded: CodeFile[] = storyFiles(entry.story).map(f => ({ ...f, source: 'record' }));
  const seen = new Set(recorded.map(f => workspaceRelative(f.path) ?? f.path));
  const fromCommits = config.commits?.length ? commitFilesByStory(index, config.commits, config.artifactsDir).get(storyId) ?? [] : [];
  return [...recorded, ...fromCommits.filter(f => !seen.has(workspaceRelative(f.path) ?? f.path))];
}

/** Path → when a commit last changed it (ms), cached per commit list. */
let lastChangeCache: { commits: readonly CommitInfo[]; byFile: Map<string, number> } | null = null;

function lastChangeByFile(commits: readonly CommitInfo[]): Map<string, number> {
  if (lastChangeCache?.commits === commits) return lastChangeCache.byFile;
  const byFile = new Map<string, number>();
  for (const c of commits) {
    const at = c.date ? Date.parse(c.date) : NaN;
    if (Number.isNaN(at)) continue;
    for (const f of c.files) if (at > (byFile.get(f) ?? -Infinity)) byFile.set(f, at);
  }
  lastChangeCache = { commits, byFile };
  return byFile;
}

/** When any file of the story's code last changed in git (ms), or undefined when unknown. */
export function storyLastCodeChange(index: ProjectIndex, storyId: string, config: ValidationConfig): number | undefined {
  if (!config.commits?.length) return undefined;
  const byFile = lastChangeByFile(config.commits);
  let latest: number | undefined;
  for (const f of storyCodeFiles(index, storyId, config)) {
    const at = byFile.get(workspaceRelative(f.path) ?? f.path);
    if (at !== undefined && (latest === undefined || at > latest)) latest = at;
  }
  return latest;
}

/** Stories whose code includes `filePath` (compared workspace-relative, either slash). */
export function storiesForFile(index: ProjectIndex, filePath: string, config: ValidationConfig): string[] {
  const wanted = workspaceRelative(filePath);
  if (!wanted) return [];
  return [...index.stories.keys()].filter(id =>
    storyCodeFiles(index, id, config).some(f => workspaceRelative(f.path) === wanted));
}

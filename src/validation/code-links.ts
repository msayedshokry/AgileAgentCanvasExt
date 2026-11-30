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
  message: string;
  /** Repository-relative paths the commit changed. */
  files: readonly string[];
}

export interface CodeFile extends StoryFile {
  source: 'record' | 'commit';
}

const RECORD_SEP = '\x1e';
const FIELD_SEP = '\x1f';

/** `git log` arguments whose output `parseGitLog` reads. */
// core.quotePath=false: non-ASCII paths come out as written, not quoted and escaped.
// -m --first-parent: walk the main line, and give each merge commit the files
// it brought in (a board card arrives as "Merge card/…: agent: … (S-1.2)",
// while the agent's own commits inside the card may not name the story).
export const DEFAULT_GIT_DEPTH = 2000;

export function gitLogArgs(depth: number = DEFAULT_GIT_DEPTH): string[] {
  return ['-c', 'core.quotePath=false', 'log', '-m', '--first-parent', '-n', String(depth), '--name-only', `--format=${RECORD_SEP}%H${FIELD_SEP}%B${FIELD_SEP}`];
}

/** `git log` arguments whose output `parseGitLog` reads (default depth). */
export const GIT_LOG_ARGS = gitLogArgs();

export function parseGitLog(text: string): CommitInfo[] {
  return text.split(RECORD_SEP).map(chunk => chunk.trim() ? chunk : '').filter(Boolean).flatMap(chunk => {
    const [sha, message, rest = ''] = chunk.split(FIELD_SEP);
    if (!sha?.trim()) return [];
    const files = rest.split(/\r?\n/).map(f => f.trim()).filter(Boolean);
    return [{ sha: sha.trim(), message: (message ?? '').trim(), files }];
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
let commitFilesCache: { commits: readonly CommitInfo[]; storyKey: string; byStory: Map<string, CodeFile[]> } | null = null;

function commitFilesByStory(index: ProjectIndex, commits: readonly CommitInfo[]): Map<string, CodeFile[]> {
  const storyKey = [...index.stories.keys()].join('\n');
  if (commitFilesCache && commitFilesCache.commits === commits && commitFilesCache.storyKey === storyKey) return commitFilesCache.byStory;
  const byStory = new Map<string, Map<string, CodeFile>>();
  for (const c of commits) {
    for (const token of idTokens(c.message)) {
      if (!index.stories.has(token)) continue;
      const files = byStory.get(token) ?? new Map<string, CodeFile>();
      for (const f of c.files) {
        if (!files.has(f)) files.set(f, { path: f, action: `commit ${c.sha.slice(0, 7)}`, description: c.message.split('\n')[0], source: 'commit' });
      }
      byStory.set(token, files);
    }
  }
  const result = new Map<string, CodeFile[]>([...byStory].map(([id, files]) => [id, [...files.values()]]));
  commitFilesCache = { commits, storyKey, byStory: result };
  return result;
}

/** Every file that implements a story: its dev record first, then commits that name it. */
export function storyCodeFiles(index: ProjectIndex, storyId: string, config: ValidationConfig): CodeFile[] {
  const entry = index.stories.get(storyId);
  if (!entry) return [];
  const recorded: CodeFile[] = storyFiles(entry.story).map(f => ({ ...f, source: 'record' }));
  const seen = new Set(recorded.map(f => workspaceRelative(f.path) ?? f.path));
  const fromCommits = config.commits?.length ? commitFilesByStory(index, config.commits).get(storyId) ?? [] : [];
  return [...recorded, ...fromCommits.filter(f => !seen.has(workspaceRelative(f.path) ?? f.path))];
}

/** Stories whose code includes `filePath` (compared workspace-relative, either slash). */
export function storiesForFile(index: ProjectIndex, filePath: string, config: ValidationConfig): string[] {
  const wanted = workspaceRelative(filePath);
  if (!wanted) return [];
  return [...index.stories.keys()].filter(id =>
    storyCodeFiles(index, id, config).some(f => workspaceRelative(f.path) === wanted));
}

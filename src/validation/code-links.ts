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
import { mentionsId } from './test-results';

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
export const GIT_LOG_ARGS = ['log', '--no-merges', '-n', '2000', '--name-only', `--format=${RECORD_SEP}%H${FIELD_SEP}%B${FIELD_SEP}`];

export function parseGitLog(text: string): CommitInfo[] {
  return text.split(RECORD_SEP).map(chunk => chunk.trim() ? chunk : '').filter(Boolean).flatMap(chunk => {
    const [sha, message, rest = ''] = chunk.split(FIELD_SEP);
    if (!sha?.trim()) return [];
    const files = rest.split(/\r?\n/).map(f => f.trim()).filter(Boolean);
    return [{ sha: sha.trim(), message: (message ?? '').trim(), files }];
  });
}

/** Per index and commit list: story id → files from commits that name it. */
const commitFilesCache = new WeakMap<ProjectIndex, { commits: readonly CommitInfo[]; byStory: Map<string, CodeFile[]> }>();

function commitFilesByStory(index: ProjectIndex, commits: readonly CommitInfo[]): Map<string, CodeFile[]> {
  const cached = commitFilesCache.get(index);
  if (cached && cached.commits === commits) return cached.byStory;
  const byStory = new Map<string, CodeFile[]>();
  for (const storyId of index.stories.keys()) {
    const files = new Map<string, CodeFile>();
    for (const c of commits) {
      if (!mentionsId(c.message, storyId)) continue;
      for (const f of c.files) {
        if (!files.has(f)) files.set(f, { path: f, action: `commit ${c.sha.slice(0, 7)}`, description: c.message.split('\n')[0], source: 'commit' });
      }
    }
    if (files.size) byStory.set(storyId, [...files.values()]);
  }
  commitFilesCache.set(index, { commits, byStory });
  return byStory;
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

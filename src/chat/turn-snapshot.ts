// ─── Undo for what a chat turn's agent changed ───────────────────────────────
// The agent CLI edits files itself, outside VS Code's edit tracking, so the
// chat has no Keep/Undo for them. Before a turn the project is snapshotted
// with git (`git stash create`: a commit of the working tree that touches
// nothing; files git does not track yet are copied to a temporary folder).
// After the
// turn, the changed files can be compared with the snapshot or put back.
// Outside a git repository there is no snapshot, and the chat says so.

import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Untracked files larger than this are not copied (they cannot be put back). */
const MAX_UNTRACKED_FILE = 50 * 1024 * 1024;
const MAX_UNTRACKED_TOTAL = 200 * 1024 * 1024;
/** Copies of untracked files live here; only the latest few turns are kept. */
const COPIES_ROOT = path.join(os.tmpdir(), 'aac-turn-snapshots');
const KEEP_COPIES = 3;
const GIT_TIMEOUT_MS = 15_000;

export interface TurnSnapshot {
  readonly workspaceDir: string;
  /** Commit holding the tracked files as they were (HEAD when nothing was modified). */
  readonly commit: string;
  /** Untracked files as they were: relative path → path of a copy (undefined: too large to keep). */
  readonly untracked: ReadonlyMap<string, string | undefined>;
}

export interface TurnChange {
  /** Relative to the workspace, with forward slashes. */
  readonly file: string;
  readonly kind: 'added' | 'modified' | 'deleted';
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    cp.execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err) reject(err); else resolve(stdout);
    });
  });
}

const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** A fresh folder for this turn's copies; older turns' copies beyond the last few are removed. */
function newCopiesDir(): string {
  fs.mkdirSync(COPIES_ROOT, { recursive: true });
  const old = fs.readdirSync(COPIES_ROOT).sort();
  for (const name of old.slice(0, Math.max(0, old.length - (KEEP_COPIES - 1)))) {
    try { fs.rmSync(path.join(COPIES_ROOT, name), { recursive: true, force: true }); } catch { /* in use */ }
  }
  return fs.mkdtempSync(path.join(COPIES_ROOT, `${Date.now()}-`));
}

/** Snapshot the project before a turn; undefined outside a git repository (or without git). */
export async function takeSnapshot(workspaceDir: string): Promise<TurnSnapshot | undefined> {
  try {
    const top = (await git(workspaceDir, ['rev-parse', '--show-toplevel'])).trim();
    if (!top) return undefined;
    const stash = (await git(workspaceDir, ['stash', 'create'])).trim();
    const commit = stash || (await git(workspaceDir, ['rev-parse', 'HEAD'])).trim();
    const untracked = new Map<string, string | undefined>();
    const copies = newCopiesDir();
    let total = 0;
    for (const rel of lines(await git(workspaceDir, ['ls-files', '--others', '--exclude-standard']))) {
      const full = path.join(workspaceDir, rel);
      let size = Infinity;
      try { size = fs.statSync(full).size; } catch { /* gone meanwhile */ }
      if (size > MAX_UNTRACKED_FILE || total + size > MAX_UNTRACKED_TOTAL) { untracked.set(rel, undefined); continue; }
      const copy = path.join(copies, rel);
      try {
        fs.mkdirSync(path.dirname(copy), { recursive: true });
        fs.copyFileSync(full, copy);
        untracked.set(rel, copy);
        total += size;
      } catch {
        untracked.set(rel, undefined);
      }
    }
    return { workspaceDir, commit, untracked };
  } catch {
    return undefined;
  }
}

/** What changed since the snapshot. */
export async function changesSince(snap: TurnSnapshot): Promise<TurnChange[]> {
  const out = new Map<string, TurnChange['kind']>();
  // Tracked files: the working tree against the snapshot commit.
  for (const line of lines(await git(snap.workspaceDir, ['diff', '--name-status', '--no-renames', snap.commit]))) {
    const [status, ...rest] = line.split(/\t/);
    const file = rest.join('\t');
    if (file) out.set(file, status === 'A' ? 'added' : status === 'D' ? 'deleted' : 'modified');
  }
  // Untracked files: new ones, and ones the agent changed or removed.
  const nowUntracked = new Set(lines(await git(snap.workspaceDir, ['ls-files', '--others', '--exclude-standard'])));
  for (const rel of nowUntracked) {
    const before = snap.untracked.get(rel);
    if (!snap.untracked.has(rel)) { out.set(rel, 'added'); continue; }
    if (before === undefined) continue; // too large to compare
    try { if (!fs.readFileSync(path.join(snap.workspaceDir, rel)).equals(fs.readFileSync(before))) out.set(rel, 'modified'); } catch { /* gone */ }
  }
  for (const rel of snap.untracked.keys()) if (!nowUntracked.has(rel) && !fs.existsSync(path.join(snap.workspaceDir, rel))) out.set(rel, 'deleted');
  return [...out].map(([file, kind]) => ({ file: file.replace(/\\/g, '/'), kind })).sort((a, b) => a.file.localeCompare(b.file));
}

/** A file's content in the snapshot ('' when it did not exist). */
export async function snapshotContent(snap: TurnSnapshot, file: string): Promise<string> {
  if (snap.untracked.has(file)) {
    const copy = snap.untracked.get(file);
    try { return copy ? fs.readFileSync(copy, 'utf-8') : ''; } catch { return ''; }
  }
  try { return await git(snap.workspaceDir, ['show', `${snap.commit}:${file}`]); } catch { return ''; }
}

/** Put the changed files back as they were; returns the files that could not be restored. */
export async function undoChanges(snap: TurnSnapshot, changes: readonly TurnChange[]): Promise<string[]> {
  const failed: string[] = [];
  for (const { file } of changes) {
    const full = path.join(snap.workspaceDir, file);
    try {
      if (snap.untracked.has(file)) {
        const copy = snap.untracked.get(file);
        if (copy === undefined) { failed.push(file); continue; }
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.copyFileSync(copy, full);
        continue;
      }
      const existed = await git(snap.workspaceDir, ['cat-file', '-e', `${snap.commit}:${file}`]).then(() => true, () => false);
      if (existed) await git(snap.workspaceDir, ['restore', `--source=${snap.commit}`, '--worktree', '--', file]);
      else fs.rmSync(full, { force: true });
    } catch {
      failed.push(file);
    }
  }
  return failed;
}

/** Changes in a chat reply: one line per file, newest turn only. */
export function changesMarkdown(changes: readonly TurnChange[]): string {
  if (changes.length === 0) return '';
  const shown = changes.slice(0, 20).map((c) => `- \`${c.file}\` (${c.kind})`);
  const more = changes.length > 20 ? [`- …and ${changes.length - 20} more`] : [];
  return `\n\n---\n**The agent changed ${changes.length} file${changes.length === 1 ? '' : 's'}:**\n${[...shown, ...more].join('\n')}\n`;
}

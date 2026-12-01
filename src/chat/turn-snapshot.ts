// ─── Undo for what a chat turn's agent changed ───────────────────────────────
// The agent CLI edits files itself, outside VS Code's edit tracking, so the
// chat has no Keep/Undo for them. Before a turn the project is snapshotted:
// in a git repository with `git stash create` (a commit of the working tree
// that touches nothing) plus copies of the files git does not track; outside
// git, by copying the project's files to a temporary folder. After the turn
// the changed files can be compared with the snapshot or put back.

import * as cp from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Files larger than this are not copied (they cannot be put back). */
const MAX_COPY_FILE = 50 * 1024 * 1024;
const MAX_COPY_TOTAL = 200 * 1024 * 1024;
/** Untracked files copied at most (copying is synchronous: thousands would stall VS Code before the run starts). */
const MAX_COPY_FILES = 5_000;
/** Outside git every file is copied, so smaller limits keep a turn quick. */
const MAX_PLAIN_FILE = 1024 * 1024;
const MAX_PLAIN_TOTAL = 100 * 1024 * 1024;
const MAX_PLAIN_FILES = 20_000;
/** Past MAX_PLAIN_FILES, changes are still listed (no copies, so no undo) up to this many files. */
const MAX_LISTED_FILES = 100_000;
/** Folders not worth snapshotting outside git: dependencies, builds, VCS data. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'out', 'build', '.next', '.nuxt', 'coverage', '.venv', 'venv', '__pycache__', 'target', '.gradle', '_terminal-output']);
/** Copies live here. Several snapshots can be live at once (card runs, a chat turn). */
export const COPIES_ROOT = path.join(os.tmpdir(), 'aac-turn-snapshots');
/** Copy folders older than this are removed; younger ones may still back a Show or Undo. */
export const COPIES_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const GIT_TIMEOUT_MS = 15_000;

export interface TurnSnapshot {
  readonly workspaceDir: string;
  /** Git only: commit holding the tracked files as they were (HEAD when nothing was modified). */
  readonly commit?: string;
  /** Files kept by copy (all files outside git; untracked ones in git): relative path → copy (undefined: too large). */
  readonly copied: ReadonlyMap<string, string | undefined>;
  /** Outside git: each file's size and modification time, to find changes without reading every file. */
  readonly stats?: ReadonlyMap<string, { readonly size: number; readonly mtimeMs: number }>;
  /** Too many files to copy: changes are listed but cannot be put back. */
  readonly listOnly?: boolean;
}

export interface TurnChange {
  /** Relative to the workspace, with forward slashes. */
  readonly file: string;
  readonly kind: 'added' | 'modified' | 'deleted';
  /** The file's content hash right after the run ('' when it was deleted): Undo leaves a file alone that changed since. */
  readonly after?: string;
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    cp.execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err) reject(err); else resolve(stdout);
    });
  });
}

/** Git's -z output: NUL-separated, names unquoted (accents, spaces and tabs kept as they are). */
const zsplit = (text: string) => text.split('\0').filter(Boolean);

/** A file's content hash now, '' when it does not exist. */
export function contentHash(full: string): string {
  try { return crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex'); } catch { return ''; }
}
const slash = (p: string) => p.replace(/\\/g, '/');

/**
 * A fresh folder for this snapshot's copies. Folders from snapshots older
 * than a day are removed; younger ones are left, since another run or turn
 * may still need its copies (folder names start with their creation time).
 */
function newCopiesDir(now = Date.now()): string {
  fs.mkdirSync(COPIES_ROOT, { recursive: true });
  for (const name of fs.readdirSync(COPIES_ROOT)) {
    const created = Number(name.split('-')[0]);
    // Twice the record's life: a record lasts a day from the run's end, and a long run started earlier.
    if (!Number.isFinite(created) || now - created < 2 * COPIES_MAX_AGE_MS) continue;
    try { fs.rmSync(path.join(COPIES_ROOT, name), { recursive: true, force: true }); } catch { /* in use */ }
  }
  return fs.mkdtempSync(path.join(COPIES_ROOT, `${now}-`));
}

/** Copy files aside (within the limits); returns relative path → copy, undefined for files too large. */
function copyAside(workspaceDir: string, files: readonly string[], maxFile: number, maxTotal: number, maxFiles = Number.MAX_SAFE_INTEGER): Map<string, string | undefined> {
  const copies = newCopiesDir();
  const out = new Map<string, string | undefined>();
  let total = 0;
  let count = 0;
  for (const rel of files) {
    // Past the count limit: listed (so changes show) but not kept (so they cannot be undone).
    if (count >= maxFiles) { out.set(rel, undefined); continue; }
    count++;
    const full = path.join(workspaceDir, rel);
    let size = Infinity;
    try { size = fs.statSync(full).size; } catch { /* gone meanwhile */ }
    if (size > maxFile || total + size > maxTotal) { out.set(rel, undefined); continue; }
    const copy = path.join(copies, rel);
    try {
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(full, copy);
      out.set(rel, copy);
      total += size;
    } catch {
      out.set(rel, undefined);
    }
  }
  return out;
}

/** The project's files outside git (skipping dependencies and builds); undefined past the file limit. */
function walkPlain(workspaceDir: string, limit = MAX_LISTED_FILES): Map<string, { size: number; mtimeMs: number }> | undefined {
  const out = new Map<string, { size: number; mtimeMs: number }>();
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(path.join(workspaceDir, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) stack.push(child); continue; }
      if (!e.isFile()) continue;
      try {
        const st = fs.statSync(path.join(workspaceDir, child));
        out.set(child, { size: st.size, mtimeMs: st.mtimeMs });
      } catch { /* gone meanwhile */ }
      if (out.size > limit) return undefined;
    }
  }
  return out;
}

/** Snapshot the project before a turn; undefined when it cannot be done quickly (a very large project outside git). */
export async function takeSnapshot(
  workspaceDir: string,
  /** Outside git: copy up to `copy` files, list changes (without copies) up to `list` files. */
  limits: { readonly copy: number; readonly list: number } = { copy: MAX_PLAIN_FILES, list: MAX_LISTED_FILES },
): Promise<TurnSnapshot | undefined> {
  try {
    const stash = (await git(workspaceDir, ['stash', 'create'])).trim();
    const commit = stash || (await git(workspaceDir, ['rev-parse', 'HEAD'])).trim();
    if (commit) {
      const untracked = zsplit(await git(workspaceDir, ['ls-files', '-z', '--others', '--exclude-standard']));
      return { workspaceDir, commit, copied: copyAside(workspaceDir, untracked, MAX_COPY_FILE, MAX_COPY_TOTAL, MAX_COPY_FILES) };
    }
  } catch {
    // Not a git repository, or one git cannot snapshot (no commit yet): copy the files instead.
  }
  const stats = walkPlain(workspaceDir, limits.list);
  if (!stats) return undefined;
  // A very large project: list what changes, without copying everything first.
  if (stats.size > limits.copy) return { workspaceDir, copied: new Map(), stats, listOnly: true };
  return { workspaceDir, copied: copyAside(workspaceDir, [...stats.keys()], MAX_PLAIN_FILE, MAX_PLAIN_TOTAL), stats };
}

/** Whether the file as it was before the turn can be shown (it existed and was kept). */
export function hasBefore(snap: TurnSnapshot, file: string, kind: TurnChange['kind']): boolean {
  if (kind === 'added') return false;
  return snap.commit && !snap.copied.has(file) ? true : snap.copied.get(file) !== undefined;
}

const sameBytes = (a: string, b: string): boolean => {
  try { return fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; }
};

/** Outside git: what changed, by size and time, confirmed against the copy when there is one. */
function plainChanges(snap: TurnSnapshot): Map<string, TurnChange['kind']> {
  const out = new Map<string, TurnChange['kind']>();
  const now = walkPlain(snap.workspaceDir, Number.MAX_SAFE_INTEGER) ?? new Map();
  for (const [rel, st] of now) {
    const before = snap.stats!.get(rel);
    if (!before) { out.set(rel, 'added'); continue; }
    if (before.size === st.size && before.mtimeMs === st.mtimeMs) continue;
    const copy = snap.copied.get(rel);
    if (!copy || !sameBytes(copy, path.join(snap.workspaceDir, rel))) out.set(rel, 'modified');
  }
  for (const rel of snap.stats!.keys()) if (!now.has(rel)) out.set(rel, 'deleted');
  return out;
}

/** In git: tracked files against the snapshot commit, untracked ones against their copies. */
async function gitChanges(snap: TurnSnapshot): Promise<Map<string, TurnChange['kind']>> {
  const out = new Map<string, TurnChange['kind']>();
  // --relative: paths from the project folder, which may be a subfolder of the repository.
  // -z: "status NUL path NUL" pairs, paths unquoted.
  const fields = zsplit(await git(snap.workspaceDir, ['diff', '-z', '--name-status', '--no-renames', '--relative', snap.commit!]));
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const status = fields[i], file = fields[i + 1];
    out.set(file, status === 'A' ? 'added' : status === 'D' ? 'deleted' : 'modified');
  }
  const nowUntracked = new Set(zsplit(await git(snap.workspaceDir, ['ls-files', '-z', '--others', '--exclude-standard'])));
  for (const rel of nowUntracked) {
    if (!snap.copied.has(rel)) { out.set(rel, 'added'); continue; }
    const before = snap.copied.get(rel);
    if (before !== undefined && fs.existsSync(path.join(snap.workspaceDir, rel)) && !sameBytes(before, path.join(snap.workspaceDir, rel))) out.set(rel, 'modified');
  }
  for (const rel of snap.copied.keys()) if (!nowUntracked.has(rel) && !fs.existsSync(path.join(snap.workspaceDir, rel))) out.set(rel, 'deleted');
  return out;
}

/** What changed since the snapshot. */
export async function changesSince(snap: TurnSnapshot): Promise<TurnChange[]> {
  const out = snap.commit ? await gitChanges(snap) : plainChanges(snap);
  return [...out]
    .map(([file, kind]) => ({ file: slash(file), kind, after: contentHash(path.join(snap.workspaceDir, file)) }))
    .sort((a, b) => a.file.localeCompare(b.file));
}

/** A file's content in the snapshot ('' when it did not exist or was too large to keep). */
export async function snapshotContent(snap: TurnSnapshot, file: string): Promise<string> {
  if (snap.copied.has(file) || !snap.commit) {
    const copy = snap.copied.get(file);
    try { return copy ? fs.readFileSync(copy, 'utf-8') : ''; } catch { return ''; }
  }
  try { return await git(snap.workspaceDir, ['show', `${snap.commit}:./${file}`]); } catch { return ''; }
}

/**
 * Put the changed files back as they were. A file that changed again after
 * the run (your edits, another run, a branch switch) is left alone: it is in
 * `changedSince`. `failed` lists files that could not be restored.
 */
export async function undoChanges(snap: TurnSnapshot, changes: readonly TurnChange[]): Promise<{ failed: string[]; changedSince: string[] }> {
  const failed: string[] = [];
  const changedSince: string[] = [];
  for (const { file, kind, after } of changes) {
    const full = path.join(snap.workspaceDir, file);
    if (after !== undefined && contentHash(full) !== after) { changedSince.push(file); continue; }
    try {
      if (snap.copied.has(file)) {
        const copy = snap.copied.get(file);
        if (copy === undefined) { failed.push(file); continue; }
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.copyFileSync(copy, full);
        continue;
      }
      if (!snap.commit) {
        // Outside git, a file with no copy is one the agent added: remove it.
        if (kind === 'added') { fs.rmSync(full, { force: true }); removeEmptyParents(snap.workspaceDir, full); }
        else failed.push(file);
        continue;
      }
      const existed = await git(snap.workspaceDir, ['cat-file', '-e', `${snap.commit}:./${file}`]).then(() => true, () => false);
      if (existed) await git(snap.workspaceDir, ['restore', `--source=${snap.commit}`, '--worktree', '--', file]);
      else { fs.rmSync(full, { force: true }); removeEmptyParents(snap.workspaceDir, full); }
    } catch {
      failed.push(file);
    }
  }
  return { failed, changedSince };
}

/** Remove the folders an undone new file leaves empty, up to (not including) the project folder. */
function removeEmptyParents(workspaceDir: string, file: string): void {
  const root = path.resolve(workspaceDir);
  let dir = path.dirname(path.resolve(file));
  while (dir.startsWith(root + path.sep)) {
    try {
      if (fs.readdirSync(dir).length) return;
      fs.rmdirSync(dir);
    } catch { return; }
    dir = path.dirname(dir);
  }
}

/** Changes in a chat reply: one line per file, newest turn only. */
export function changesMarkdown(changes: readonly TurnChange[]): string {
  if (changes.length === 0) return '';
  const shown = changes.slice(0, 20).map((c) => `- \`${c.file}\` (${c.kind})`);
  const more = changes.length > 20 ? [`- …and ${changes.length - 20} more`] : [];
  return `\n\n---\n**The agent changed ${changes.length} file${changes.length === 1 ? '' : 's'}:**\n${[...shown, ...more].join('\n')}\n`;
}

// ─── Field-level audit ──────────────────────────────────────────────────────
// For a commit that changed artifact files, what changed per artifact:
// "FR-1 description changed", "S-1.2 status draft → done", "TC-4 added".
// Each file is read before and after the commit (git show) and every object
// with an id compared field by field. Save times and other bookkeeping are
// left out. The comparison is pure; reading git is `fieldChangesOf`.

import { execFileSync } from 'child_process';

/** Fields that change on every save without meaning anything. */
const BOOKKEEPING = new Set(['timestamps', 'lastModified', 'generatedAt', 'updatedAt', 'createdAt', 'created', 'updated', 'savedAt']);
/** Fields whose before → after is worth showing in full. */
const SHOW_VALUES = new Set(['status', 'priority', 'storyPoints', 'assignee', 'quarantined']);
const MAX_VALUE = 40;

type Obj = Record<string, unknown>;

/** Every object with a string id in the document, by id (first wins). */
function artifactsById(doc: unknown): Map<string, Obj> {
  const out = new Map<string, Obj>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    const o = node as Obj;
    if (typeof o.id === 'string' && o.id && !out.has(o.id)) out.set(o.id, o);
    for (const [k, v] of Object.entries(o)) if (!BOOKKEEPING.has(k)) walk(v);
  };
  walk(doc);
  return out;
}

const short = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? 'none';
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE - 1)}…` : s;
};

/** Own fields only: nested artifacts (stories inside an epic) are compared on their own. */
function ownFields(o: Obj): Obj {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => !BOOKKEEPING.has(k)
    && !(Array.isArray(v) && v.some(x => x && typeof x === 'object' && typeof (x as Obj).id === 'string' && /^[A-Z]/.test(String((x as Obj).id))))));
}

function parse(text: string | undefined): unknown {
  if (!text) return undefined;
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return undefined; }
}

/** What changed per artifact between two versions of a JSON file. */
export function diffArtifactDocs(beforeText: string | undefined, afterText: string | undefined): string[] {
  const before = artifactsById(parse(beforeText));
  const after = artifactsById(parse(afterText));
  const out: string[] = [];
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) { out.push(`${id} added`); continue; }
    const fa = ownFields(a), fb = ownFields(b);
    const keys = [...new Set([...Object.keys(fb), ...Object.keys(fa)])];
    for (const k of keys) {
      if (JSON.stringify(fa[k]) === JSON.stringify(fb[k])) continue;
      if (SHOW_VALUES.has(k)) out.push(`${id} ${k} ${short(fb[k] ?? 'none')} → ${short(fa[k] ?? 'none')}`);
      else out.push(`${id} ${k} ${fb[k] === undefined ? 'added' : fa[k] === undefined ? 'removed' : 'changed'}`);
    }
  }
  for (const id of before.keys()) if (!after.has(id)) out.push(`${id} removed`);
  return out;
}

export type GitShow = (rev: string, file: string) => string | undefined;

/** Files the audit compares: artifact JSON, not the history or baseline files the extension writes. */
export function auditedFiles(files: readonly string[], max = MAX_FILES_PER_COMMIT): string[] {
  return files.filter(f => f.endsWith('.json') && !/(^|\/)(coverage-history\.json|baselines\/)/.test(f)).slice(0, max);
}

/** Files compared per commit: a bulk commit (an import, a migration) is summarised, not read in full. */
export const MAX_FILES_PER_COMMIT = 40;

/**
 * Read many file versions with one `git cat-file --batch` process (not one
 * `git show` per file): `requests` are "rev:path"; missing ones are undefined.
 */
export function readBlobs(root: string, requests: readonly string[]): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  if (!requests.length) return out;
  let buf: Buffer;
  try {
    buf = execFileSync('git', ['-C', root, 'cat-file', '--batch'], {
      input: requests.join('\n') + '\n', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'],
    });
  } catch {
    return out;
  }
  let at = 0;
  for (const req of requests) {
    const nl = buf.indexOf(0x0a, at);
    if (nl < 0) break;
    const header = buf.subarray(at, nl).toString('utf8');
    at = nl + 1;
    const m = /^\S+ \S+ (\d+)$/.exec(header);
    if (!m) { out.set(req, undefined); continue; } // "<req> missing"
    const size = Number(m[1]);
    out.set(req, buf.subarray(at, at + size).toString('utf8'));
    at += size + 1; // content, then a newline
  }
  return out;
}

/** A GitShow over blobs read in advance. */
export function gitShowFrom(blobs: ReadonlyMap<string, string | undefined>): GitShow {
  return (rev, file) => blobs.get(`${rev}:${file}`);
}

/** Kept for one-off use; the audit reads in batch (readBlobs). */
export function gitShow(root: string): GitShow {
  return (rev, file) => readBlobs(root, [`${rev}:${file}`]).get(`${rev}:${file}`);
}

/** The field changes a commit made to these (repository-relative) JSON files. */
export function fieldChangesOf(sha: string, files: readonly string[], show: GitShow): string[] {
  const audited = auditedFiles(files);
  const changes = audited.flatMap(f => diffArtifactDocs(show(`${sha}^`, f), show(sha, f)));
  const skipped = files.filter(f => f.endsWith('.json')).length - audited.length;
  return skipped > 0 && audited.length === MAX_FILES_PER_COMMIT ? [...changes, `… ${skipped} more files not compared`] : changes;
}

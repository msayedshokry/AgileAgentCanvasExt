// ─── Artifacts the chat's agent edits ───────────────────────────────────────
// A chat turn on the board's CLI writes artifact files itself. Those are not
// "changes made outside" to ask the user about: while the turn runs (and a
// moment after, for late file events), the canvas's "reload?" banner stays
// away, and when it ends the canvas reloads from disk. Every artifact the turn
// changed is checked against its schema (a sandboxed CLI cannot run the
// check itself) and the chat says what does not match.

import * as fs from 'fs';
import * as path from 'path';
import { isBoardStateDir, isBoardStateFile } from '../views/board-state-files';
import { schemaValidator } from '../state/schema-validator';

/** File events this long after a turn still belong to it. */
const LATE_EVENTS_MS = 2_000;
/** At most this many problems are listed per file. */
const MAX_PROBLEMS = 5;

let activeTurns = 0;
let quietUntil = 0;
let reloader: (() => Promise<void>) | undefined;

/** How the canvas reloads from disk (set once at activation). */
export function setAgentEditReloader(reload: () => Promise<void>): void {
  reloader = reload;
}

/** True while the chat's agent may be writing files: their changes are not "external". */
export function isAgentEditing(now = Date.now()): boolean {
  return activeTurns > 0 || now < quietUntil;
}

/** Artifact JSON files under the output folder and when each last changed; the board's own state is left out. */
export function snapshotArtifacts(outputFolder: string): Map<string, number> {
  const files = new Map<string, number>();
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!isBoardStateDir(e.name)) walk(full);
      } else if (e.name.endsWith('.json') && !isBoardStateFile(full)) {
        try { files.set(full, fs.statSync(full).mtimeMs); } catch { /* gone meanwhile */ }
      }
    }
  };
  walk(outputFolder);
  return files;
}

/** Files that are new or changed since the snapshot. */
export function changedSince(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): string[] {
  return [...after].filter(([file, mtime]) => before.get(file) !== mtime).map(([file]) => file).sort();
}

export interface ArtifactProblem {
  readonly file: string;
  readonly problems: readonly string[];
}

/**
 * Each file checked against the schema its `metadata.artifactType` names.
 * Files that do not parse are problems; files without a known type are skipped.
 */
export function checkArtifacts(files: readonly string[]): ArtifactProblem[] {
  const out: ArtifactProblem[] = [];
  for (const file of files) {
    let data: unknown;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch (err) {
      out.push({ file, problems: [`not valid JSON: ${err instanceof Error ? err.message : String(err)}`] });
      continue;
    }
    const type = (data as { metadata?: { artifactType?: unknown } } | null)?.metadata?.artifactType;
    if (typeof type !== 'string' || !data || typeof data !== 'object') continue;
    const result = schemaValidator.validate(type, data as object, path.basename(file));
    if (!result.valid) out.push({ file, problems: result.errors.slice(0, MAX_PROBLEMS) });
  }
  return out;
}

/** What the chat says about the artifacts a turn changed. */
export function reportLines(changed: readonly string[], problems: readonly ArtifactProblem[], outputFolder: string): string {
  if (changed.length === 0) return '';
  const rel = (f: string) => path.relative(outputFolder, f).replace(/\\/g, '/');
  if (problems.length === 0) {
    return `\n\n---\n*Checked ${changed.length} changed artifact file${changed.length === 1 ? '' : 's'} against ${changed.length === 1 ? 'its schema' : 'their schemas'}: no problems. The canvas has reloaded ${changed.length === 1 ? 'it' : 'them'}.*\n`;
  }
  const lines = problems.flatMap((p) => [`- \`${rel(p.file)}\`:`, ...p.problems.map((m) => `  - ${m}`)]);
  return `\n\n---\n**${problems.length} changed artifact file${problems.length === 1 ? ' does' : 's do'} not match ${problems.length === 1 ? 'its schema' : 'their schemas'}:**\n${lines.join('\n')}\n\nAsk the agent to fix ${problems.length === 1 ? 'it' : 'them'}, or edit on the canvas. The canvas has reloaded the files.\n`;
}

/**
 * Bracket a turn that may write artifacts: call before it starts, and call
 * the returned function when it ends. That reloads the canvas if anything
 * changed and returns what the chat should say about the changed files.
 */
export function beginAgentEdits(outputFolder: string): () => Promise<string> {
  activeTurns++;
  const before = snapshotArtifacts(outputFolder);
  let ended = false;
  return async () => {
    if (ended) return '';
    ended = true;
    activeTurns = Math.max(0, activeTurns - 1);
    quietUntil = Date.now() + LATE_EVENTS_MS;
    const changed = changedSince(before, snapshotArtifacts(outputFolder));
    if (changed.length === 0) return '';
    try { await reloader?.(); } catch { /* the banner is still there to reload by hand */ }
    return reportLines(changed, checkArtifacts(changed), outputFolder);
  };
}

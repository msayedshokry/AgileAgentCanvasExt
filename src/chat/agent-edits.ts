// ─── Artifacts the chat's agent edits ───────────────────────────────────────
// A chat turn on the board's CLI writes artifact files itself. Those are not
// "changes made outside" to ask the user about: while the turn runs (and a
// moment after, for late file events), the canvas's "reload?" banner stays
// away, and when it ends the canvas reloads from disk. Every artifact the turn
// changed is checked against its schema (a sandboxed CLI cannot run the
// check itself), repaired where the repair saves use can fix it, and the chat
// says what it repaired and what still does not match.

import * as fs from 'fs';
import * as path from 'path';
import { isBoardStateDir, isBoardStateFile } from '../views/board-state-files';
import { schemaValidator } from '../state/schema-validator';
import { isOwnWrite, markOwnWrite } from '../state/own-writes';
import { conformToSchema, declaredType } from '../state/schema-conform';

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

/**
 * Repair, on disk, each file that names its artifact type and does not match
 * that schema, with the same repair every save uses. Returns the files
 * rewritten. Files without a declared type are left alone: guessing one could
 * rewrite an unrelated JSON file.
 */
export function repairArtifacts(files: readonly string[]): string[] {
  const repaired: string[] = [];
  for (const file of files) {
    let data: unknown;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
      continue; // not JSON: checkArtifacts reports it
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    const doc = data as Record<string, unknown>;
    const result = conformToSchema(doc, declaredType(doc), path.basename(file));
    if (!result.repaired) continue;
    try {
      fs.writeFileSync(file, JSON.stringify(result.doc, null, 2), 'utf-8');
      markOwnWrite(file);
      repaired.push(file);
    } catch {
      // Read-only or gone: checkArtifacts still reports its problems.
    }
  }
  return repaired;
}

/** What the chat says about the artifacts a turn changed (and which of them were repaired). */
export function reportLines(changed: readonly string[], problems: readonly ArtifactProblem[], outputFolder: string, repaired: readonly string[] = []): string {
  if (changed.length === 0) return '';
  const rel = (f: string) => path.relative(outputFolder, f).replace(/\\/g, '/');
  const repairedNote = repaired.length === 0
    ? ''
    : `\n*Repaired to match ${repaired.length === 1 ? 'its schema' : 'their schemas'}: ${repaired.map((f) => `\`${rel(f)}\``).join(', ')}.*\n`;
  if (problems.length === 0) {
    return `\n\n---\n*Checked ${changed.length} changed artifact file${changed.length === 1 ? '' : 's'} against ${changed.length === 1 ? 'its schema' : 'their schemas'}: no problems. The canvas has reloaded ${changed.length === 1 ? 'it' : 'them'}.*\n${repairedNote}`;
  }
  const lines = problems.flatMap((p) => [`- \`${rel(p.file)}\`:`, ...p.problems.map((m) => `  - ${m}`)]);
  return `\n\n---\n**${problems.length} changed artifact file${problems.length === 1 ? ' does' : 's do'} not match ${problems.length === 1 ? 'its schema' : 'their schemas'}:**\n${lines.join('\n')}\n\nAsk the agent to fix ${problems.length === 1 ? 'it' : 'them'}, or edit on the canvas. The canvas has reloaded the files.\n${repairedNote}`;
}

/** What an agent run changed, and which of those files do not match their schema. */
export interface EditResult {
  readonly changed: readonly string[];
  readonly problems: readonly ArtifactProblem[];
  /** Changed files rewritten to match their schemas. */
  readonly repaired?: readonly string[];
}

/**
 * Open an edit window over the output folder: file events in it are not
 * "external" until it closes. The returned function closes it (once), reloads
 * the canvas if anything changed, and checks the changed files.
 */
export function openEditWindow(outputFolder: string, opts: { checkOnly?: boolean } = {}): () => Promise<EditResult> {
  // A check-only window watches a folder the canvas does not show (a card's worktree):
  // it neither holds back the canvas banner nor reloads the canvas.
  const own = !opts.checkOnly;
  if (own) activeTurns++;
  const before = snapshotArtifacts(outputFolder);
  let ended = false;
  return async () => {
    if (ended) return { changed: [], problems: [] };
    ended = true;
    if (own) {
      activeTurns = Math.max(0, activeTurns - 1);
      quietUntil = Date.now() + LATE_EVENTS_MS;
    }
    const after = snapshotArtifacts(outputFolder);
    // The board's own saves of the card (status, progress) are not the agent's edits.
    const changed = changedSince(before, after).filter((f) => !isOwnWrite(f, after.get(f)));
    if (changed.length === 0) return { changed, problems: [] };
    // Repair first, so the canvas loads what the schema accepts.
    const repaired = repairArtifacts(changed);
    if (own) { try { await reloader?.(); } catch { /* the banner is still there to reload by hand */ } }
    return { changed, problems: checkArtifacts(changed), repaired };
  };
}

/**
 * Bracket a chat turn that may write artifacts: call before it starts, and
 * call the returned function when it ends. That reloads the canvas if
 * anything changed and returns what the chat should say about the files.
 */
export function beginAgentEdits(outputFolder: string): () => Promise<string> {
  const end = openEditWindow(outputFolder);
  return async () => {
    const result = await end();
    return reportLines(result.changed, result.problems, outputFolder, result.repaired);
  };
}

// ── Card runs ── a board agent working on a card in the open workspace.
const cardWindows = new Map<string, { end: () => Promise<EditResult>; outputFolder: string }>();

/**
 * A card's run started (one window per card). In the workspace's own output
 * folder the canvas reloads at the end; in the card's worktree the changed
 * artifacts are only checked (`checkOnly`), since the canvas shows them after the merge.
 */
export function beginCardEdits(cardId: string, outputFolder: string, opts: { checkOnly?: boolean } = {}): void {
  if (cardWindows.has(cardId)) return;
  cardWindows.set(cardId, { end: openEditWindow(outputFolder, opts), outputFolder });
}

/** The card's run ended (verdict, exit, close or kill): reload and check; undefined when none was open. */
export async function endCardEdits(cardId: string): Promise<(EditResult & { outputFolder: string }) | undefined> {
  const window = cardWindows.get(cardId);
  if (!window) return undefined;
  cardWindows.delete(cardId);
  return { ...(await window.end()), outputFolder: window.outputFolder };
}

/** A one-line warning for a card whose agent left artifacts that do not match their schemas. */
export function cardProblemMessage(cardId: string, result: EditResult, outputFolder: string): string | undefined {
  if (result.problems.length === 0) return undefined;
  const first = result.problems[0];
  const rel = path.relative(outputFolder, first.file).replace(/\\/g, '/');
  const more = result.problems.length > 1 ? ` (and ${result.problems.length - 1} more file${result.problems.length > 2 ? 's' : ''})` : '';
  return `${cardId}: the agent left ${rel} not matching its schema: ${first.problems[0]}${more}.`;
}

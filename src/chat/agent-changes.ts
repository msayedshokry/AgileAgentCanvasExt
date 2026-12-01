// ─── Show and undo what an agent changed ─────────────────────────────────────
// Over a snapshot taken before the agent worked (turn-snapshot.ts): compare a
// changed file with how it was, or put them all back. Kept per key: 'chat'
// for the last chat turn (buttons in the chat; commands in Agent mode) and
// 'card:<id>' for a card run in your checkout (the card page lists them).

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { changesMarkdown, changesSince, COPIES_MAX_AGE_MS, COPIES_ROOT, hasBefore, snapshotContent, takeSnapshot, undoChanges, type TurnChange, type TurnSnapshot } from './turn-snapshot';

export const SHOW_AGENT_CHANGES = 'agileagentcanvas.showAgentChanges';
export const UNDO_AGENT_CHANGES = 'agileagentcanvas.undoAgentChanges';
const SCHEME = 'aac-before';
const CHAT = 'chat';

/** `overlapped`: another agent run worked in the same folder meanwhile, so the list may hold its edits too. */
type Tracked = { snap: TurnSnapshot; changes: readonly TurnChange[]; at: number; overlapped?: boolean };

/** A run's changes were recorded or cleared for a key (the card page refreshes its list). */
let keptEmitter: vscode.EventEmitter<string> | undefined;
export function onChangesKept(listener: (key: string) => void): vscode.Disposable {
  keptEmitter ??= new vscode.EventEmitter<string>();
  return keptEmitter.event(listener);
}

/** A recorded path must stay inside its project (the record is a file anyone could edit). */
const insideProject = (file: string) => !!file && !path.isAbsolute(file) && !file.split(/[\\/]/).includes('..');

/** Changes by key, until undone or replaced by the next turn or run; kept on disk so a reload keeps them. */
const tracked = new Map<string, Tracked>();
let trackedFile = path.join(COPIES_ROOT, 'tracked.json');
let loaded = false;

/** Tests point the saved record elsewhere. */
export function setTrackedFile(file: string): void {
  trackedFile = file;
  tracked.clear();
  loaded = false;
}

/** Read what earlier sessions kept (once), dropping records whose copies are gone (older than a day). */
function load(now = Date.now()): void {
  if (loaded) return;
  loaded = true;
  try {
    const data = JSON.parse(fs.readFileSync(trackedFile, 'utf-8')) as Record<string, { workspaceDir: string; commit?: string; copied: [string, string | null][]; listOnly?: boolean; changes: TurnChange[]; at: number; overlapped?: boolean }>;
    for (const [key, r] of Object.entries(data)) {
      if (tracked.has(key) || !r || now - r.at > COPIES_MAX_AGE_MS) continue;
      if (!Array.isArray(r.changes) || !r.changes.every(c => insideProject(c?.file)) || !r.copied.every(([rel]) => insideProject(rel))) continue;
      const copied = new Map(r.copied.map(([rel, copy]) => [rel, copy ?? undefined] as [string, string | undefined]));
      tracked.set(key, { snap: { workspaceDir: r.workspaceDir, ...(r.commit ? { commit: r.commit } : {}), copied, ...(r.listOnly ? { listOnly: true } : {}) }, changes: r.changes, at: r.at, ...(r.overlapped ? { overlapped: true } : {}) });
    }
  } catch { /* nothing kept yet */ }
}

/** Write what is kept now (only what Show and Undo need: no file stats). */
function save(): void {
  const data = Object.fromEntries([...tracked].map(([key, t]) => [key, {
    workspaceDir: t.snap.workspaceDir, ...(t.snap.commit ? { commit: t.snap.commit } : {}),
    copied: [...t.snap.copied].map(([rel, copy]) => [rel, copy ?? null]),
    ...(t.snap.listOnly ? { listOnly: true } : {}), changes: t.changes, at: t.at, ...(t.overlapped ? { overlapped: true } : {}),
  }]));
  try {
    fs.mkdirSync(path.dirname(trackedFile), { recursive: true });
    // Written aside, then renamed: a crash mid-write never leaves a broken record.
    const tmp = `${trackedFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf-8');
    fs.renameSync(tmp, trackedFile);
  } catch { /* Show and Undo still work until VS Code closes */ }
}

function keep(key: string, value: Tracked | undefined): void {
  load();
  if (value) tracked.set(key, value);
  else tracked.delete(key);
  save();
  keptEmitter?.fire(key);
}

function get(key: string): Tracked | undefined {
  load();
  return tracked.get(key);
}
/** Said once per session: why a very large project outside git gets no Show/Undo. */
let toldNoGit = false;
const NO_GIT_NOTE = "\n\n*This project is too large to snapshot outside git, so the agent's changes cannot be shown or undone here. Putting it in git makes them available.*\n";
const LIST_ONLY_NOTE = '\n*This project is too large to keep copies outside git, so these changes cannot be undone.*\n';

export const cardKey = (cardId: string): string => `card:${cardId}`;

/**
 * Snapshot the project before an agent works; the returned function finds
 * what it changed (leaving out files `ignore` names, such as the board's own
 * state) and keeps the changes under `key` for Show and Undo.
 */
export async function trackChanges(
  key: string,
  workspaceDir: string,
  ignore: (file: string) => boolean = () => false,
): Promise<(opts?: { overlapped?: boolean }) => Promise<{ changes: readonly TurnChange[]; snapshotted: boolean; listOnly: boolean }>> {
  const snap = await takeSnapshot(workspaceDir);
  return async (opts = {}) => {
    // No snapshot or no listing: drop the previous run's record, so its changes are not shown (or undone) as this run's.
    if (!snap) { keep(key, undefined); return { changes: [], snapshotted: false, listOnly: false }; }
    let changes: TurnChange[] = [];
    try { changes = (await changesSince(snap)).filter((c) => !ignore(c.file)); } catch {
      keep(key, undefined);
      return { changes: [], snapshotted: true, listOnly: false };
    }
    keep(key, changes.length ? { snap, changes, at: Date.now(), ...(opts.overlapped ? { overlapped: true } : {}) } : undefined);
    return { changes, snapshotted: true, listOnly: !!snap.listOnly };
  };
}

/** Chat: snapshot before a turn; the returned function reports what the turn changed (markdown, '' for nothing). */
export async function trackTurnChanges(
  workspaceDir: string,
  ignore: (file: string) => boolean = () => false,
): Promise<() => Promise<{ changes: readonly TurnChange[]; note: string }>> {
  const end = await trackChanges(CHAT, workspaceDir, ignore);
  return async () => {
    const { changes, snapshotted, listOnly } = await end();
    if (!snapshotted) {
      const note = toldNoGit ? '' : NO_GIT_NOTE;
      toldNoGit = true;
      return { changes: [], note };
    }
    return { changes, note: changesMarkdown(changes) + (listOnly && changes.length ? LIST_ONLY_NOTE : '') };
  };
}

/** What a card's last run in your checkout changed (empty when nothing is kept). */
export function cardChanges(cardId: string, workspaceDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath): { changes: readonly TurnChange[]; undoable: boolean; overlapped?: boolean } {
  const t = get(cardKey(cardId));
  // Card ids repeat across projects: only this project's record counts.
  const here = t && (!workspaceDir || path.resolve(t.snap.workspaceDir) === path.resolve(workspaceDir));
  return t && here ? { changes: t.changes, undoable: !t.snap.listOnly, ...(t.overlapped ? { overlapped: true } : {}) } : { changes: [], undoable: false };
}

/** Buttons for the changes (the chat), or the command names where buttons cannot show (Agent mode). */
export function offerChangeActions(stream: vscode.ChatResponseStream): void {
  const s = stream as Partial<vscode.ChatResponseStream>;
  if (typeof s.button === 'function') {
    s.button({ command: SHOW_AGENT_CHANGES, title: 'Show changes' });
    s.button({ command: UNDO_AGENT_CHANGES, title: 'Undo changes' });
  } else {
    stream.markdown('\nTo compare or put them back, run **Agile Agent Canvas: Show Agent Changes** or **Undo Agent Changes**.\n');
  }
}

/** Compare one changed file with how it was (asks which, when no file is given). */
export async function showChange(key = CHAT, file?: string): Promise<void> {
  const t = get(key);
  if (!t) { void vscode.window.showInformationMessage('No agent changes to show yet.'); return; }
  const { snap, changes } = t;
  const pick = file ? changes.find((c) => c.file === file)
    : changes.length === 1 ? changes[0]
    : await vscode.window.showQuickPick(
      changes.map((c) => ({ label: c.file, description: c.kind, change: c })),
      { placeHolder: 'Which file to compare with how it was before the agent changed it?' },
    ).then((p) => p?.change);
  if (!pick) return;
  const after = vscode.Uri.joinPath(vscode.Uri.file(snap.workspaceDir), pick.file);
  // A new file, or one whose earlier version was not kept: open it as it is now.
  if (!hasBefore(snap, pick.file, pick.kind)) {
    if (pick.kind !== 'deleted') await vscode.commands.executeCommand('vscode.open', after);
    else void vscode.window.showInformationMessage(`${pick.file} was deleted, and its earlier version was not kept.`);
    return;
  }
  const before = vscode.Uri.from({ scheme: SCHEME, path: `/${pick.file}`, query: key });
  await vscode.commands.executeCommand('vscode.diff', before, after, `${pick.file} (before the agent ↔ now)`);
}

/** Put the changed files back, after asking; returns whether anything was put back. */
export async function undoTracked(key = CHAT): Promise<boolean> {
  const t = get(key);
  if (!t) { void vscode.window.showInformationMessage('No agent changes to undo.'); return false; }
  const { snap, changes } = t;
  const overlap = t.overlapped ? ' Another agent worked in this folder at the same time, so some of these may be its changes.' : '';
  const answer = await vscode.window.showWarningMessage(
    `Put back ${changes.length} file${changes.length === 1 ? '' : 's'} as they were before the agent changed them? Files changed again since the run are left as they are.${overlap}`,
    { modal: true },
    'Undo changes',
  );
  if (answer !== 'Undo changes') return false;
  // A run that ended while you were asked replaced these changes: undo nothing rather than the wrong set.
  if (get(key) !== t) {
    void vscode.window.showInformationMessage('Those changes were replaced by a newer run; look at its list before undoing.');
    return false;
  }
  const { failed, changedSince } = await undoChanges(snap, changes);
  keep(key, undefined);
  const putBack = changes.length - failed.length - changedSince.length;
  const notes = [
    ...(changedSince.length ? [`left ${changedSince.join(', ')} as ${changedSince.length === 1 ? 'it was' : 'they were'}: changed again since the run`] : []),
    ...(failed.length ? [`could not put back ${failed.join(', ')}`] : []),
  ];
  if (notes.length) void vscode.window.showWarningMessage(`Put back ${putBack} file${putBack === 1 ? '' : 's'}; ${notes.join('; ')}.`);
  else void vscode.window.showInformationMessage(`Put back ${putBack} file${putBack === 1 ? '' : 's'}.`);
  return true;
}

export function registerAgentChanges(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
      // A newer run for the same key replaces the record: an open "before" side shows its snapshot.
      onDidChange: (listener) => onChangesKept((key) => {
        for (const doc of vscode.workspace.textDocuments) {
          if (doc.uri.scheme === SCHEME && doc.uri.query === key) listener(doc.uri);
        }
      }),
      provideTextDocumentContent: (uri) => {
        const t = get(uri.query);
        return t ? snapshotContent(t.snap, uri.path.slice(1)) : '';
      },
    }),
    vscode.commands.registerCommand(SHOW_AGENT_CHANGES, () => showChange(CHAT)),
    vscode.commands.registerCommand(UNDO_AGENT_CHANGES, () => undoTracked(CHAT)),
  );
}

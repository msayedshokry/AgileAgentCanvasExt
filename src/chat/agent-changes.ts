// ─── Show and undo what an agent changed ─────────────────────────────────────
// Over a snapshot taken before the agent worked (turn-snapshot.ts): compare a
// changed file with how it was, or put them all back. Kept per key: 'chat'
// for the last chat turn (buttons in the chat; commands in Agent mode) and
// 'card:<id>' for a card run in your checkout (the card page lists them).

import * as vscode from 'vscode';
import { changesMarkdown, changesSince, hasBefore, snapshotContent, takeSnapshot, undoChanges, type TurnChange, type TurnSnapshot } from './turn-snapshot';

export const SHOW_AGENT_CHANGES = 'agileagentcanvas.showAgentChanges';
export const UNDO_AGENT_CHANGES = 'agileagentcanvas.undoAgentChanges';
const SCHEME = 'aac-before';
const CHAT = 'chat';

/** Changes by key, until undone or replaced by the next turn or run. */
const tracked = new Map<string, { snap: TurnSnapshot; changes: readonly TurnChange[] }>();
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
): Promise<() => Promise<{ changes: readonly TurnChange[]; snapshotted: boolean; listOnly: boolean }>> {
  const snap = await takeSnapshot(workspaceDir);
  return async () => {
    if (!snap) return { changes: [], snapshotted: false, listOnly: false };
    let changes: TurnChange[] = [];
    try { changes = (await changesSince(snap)).filter((c) => !ignore(c.file)); } catch { return { changes: [], snapshotted: true, listOnly: false }; }
    if (changes.length) tracked.set(key, { snap, changes });
    else tracked.delete(key);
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
export function cardChanges(cardId: string): { changes: readonly TurnChange[]; undoable: boolean } {
  const t = tracked.get(cardKey(cardId));
  return t ? { changes: t.changes, undoable: !t.snap.listOnly } : { changes: [], undoable: false };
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
  const t = tracked.get(key);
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
  const t = tracked.get(key);
  if (!t) { void vscode.window.showInformationMessage('No agent changes to undo.'); return false; }
  const { snap, changes } = t;
  const answer = await vscode.window.showWarningMessage(
    `Put back ${changes.length} file${changes.length === 1 ? '' : 's'} as they were before the agent changed them? Edits made to them since are lost too.`,
    { modal: true },
    'Undo changes',
  );
  if (answer !== 'Undo changes') return false;
  const failed = await undoChanges(snap, changes);
  tracked.delete(key);
  if (failed.length) void vscode.window.showWarningMessage(`Could not put back: ${failed.join(', ')}`);
  else void vscode.window.showInformationMessage(`Put back ${changes.length} file${changes.length === 1 ? '' : 's'}.`);
  return true;
}

export function registerAgentChanges(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
      provideTextDocumentContent: (uri) => {
        const t = tracked.get(uri.query);
        return t ? snapshotContent(t.snap, uri.path.slice(1)) : '';
      },
    }),
    vscode.commands.registerCommand(SHOW_AGENT_CHANGES, () => showChange(CHAT)),
    vscode.commands.registerCommand(UNDO_AGENT_CHANGES, () => undoTracked(CHAT)),
  );
}

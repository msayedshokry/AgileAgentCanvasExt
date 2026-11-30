// ─── Show and undo what the last chat turn's agent changed ───────────────────
// Commands over the last turn's snapshot (turn-snapshot.ts): compare each
// changed file with how it was, or put them all back. The chat offers them as
// buttons after a turn that changed files; Agent mode names the commands.

import * as vscode from 'vscode';
import { changesMarkdown, changesSince, snapshotContent, takeSnapshot, undoChanges, type TurnChange, type TurnSnapshot } from './turn-snapshot';

export const SHOW_AGENT_CHANGES = 'agileagentcanvas.showAgentChanges';
export const UNDO_AGENT_CHANGES = 'agileagentcanvas.undoAgentChanges';
const SCHEME = 'aac-before';

let last: { snap: TurnSnapshot; changes: readonly TurnChange[] } | undefined;
/** Said once per session: why a very large project outside git gets no Show/Undo. */
let toldNoGit = false;
const NO_GIT_NOTE = "\n\n*This project is too large to snapshot outside git, so the agent's changes cannot be shown or undone here. Putting it in git makes them available.*\n";

/** Snapshot before a chat turn; the returned function reports what the turn changed (markdown, '' for nothing). */
export async function trackTurnChanges(
  workspaceDir: string,
  /** Files that are not the agent's work (the board's own state), relative to the workspace. */
  ignore: (file: string) => boolean = () => false,
): Promise<() => Promise<{ changes: readonly TurnChange[]; note: string }>> {
  const snap = await takeSnapshot(workspaceDir);
  return async () => {
    if (!snap) {
      const note = toldNoGit ? '' : NO_GIT_NOTE;
      toldNoGit = true;
      return { changes: [], note };
    }
    let changes: TurnChange[] = [];
    try { changes = (await changesSince(snap)).filter((c) => !ignore(c.file)); } catch { return { changes: [], note: '' }; }
    if (changes.length) last = { snap, changes };
    return { changes, note: changesMarkdown(changes) };
  };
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

async function showChanges(): Promise<void> {
  if (!last) { void vscode.window.showInformationMessage('No agent changes to show yet.'); return; }
  const { snap, changes } = last;
  const pick = changes.length === 1 ? changes[0] : await vscode.window.showQuickPick(
    changes.map((c) => ({ label: c.file, description: c.kind, change: c })),
    { placeHolder: 'Which file to compare with how it was before the agent changed it?' },
  ).then((p) => p?.change);
  if (!pick) return;
  const before = vscode.Uri.from({ scheme: SCHEME, path: `/${pick.file}`, query: snap.commit });
  const after = vscode.Uri.joinPath(vscode.Uri.file(snap.workspaceDir), pick.file);
  await vscode.commands.executeCommand('vscode.diff', before, after, `${pick.file} (before the agent ↔ now)`);
}

async function undo(): Promise<void> {
  if (!last) { void vscode.window.showInformationMessage('No agent changes to undo.'); return; }
  const { snap, changes } = last;
  const answer = await vscode.window.showWarningMessage(
    `Put back ${changes.length} file${changes.length === 1 ? '' : 's'} as they were before the agent's last turn? Edits made to them since are lost too.`,
    { modal: true },
    'Undo changes',
  );
  if (answer !== 'Undo changes') return;
  const failed = await undoChanges(snap, changes);
  last = undefined;
  if (failed.length) void vscode.window.showWarningMessage(`Could not put back: ${failed.join(', ')}`);
  else void vscode.window.showInformationMessage(`Put back ${changes.length} file${changes.length === 1 ? '' : 's'}.`);
}

export function registerAgentChanges(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
      provideTextDocumentContent: (uri) => (last && last.snap.commit === uri.query ? snapshotContent(last.snap, uri.path.slice(1)) : ''),
    }),
    vscode.commands.registerCommand(SHOW_AGENT_CHANGES, showChanges),
    vscode.commands.registerCommand(UNDO_AGENT_CHANGES, undo),
  );
}

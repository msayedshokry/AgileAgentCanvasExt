// ─── Do Next Thing ───────────────────────────────────────────────────────────
// One key (Ctrl+Alt+N) that does whatever unblocks the work most:
//   1. a card waiting on you (approval, question, stopped run): open it;
//   2. else the top startable Next Up item: start it;
//   3. else, on an empty project: turn the repo into a board;
//   4. else: ask for a quick task.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { needsYouList, type AttentionItem } from '../views/needs-you';
import { topStartableRow } from '../validation/next-up-view';
import type { NextUpRow } from '../validation/next-up';

export type NextAction =
  | { readonly kind: 'needs-you'; readonly item: AttentionItem }
  | { readonly kind: 'next-up'; readonly row: NextUpRow }
  | { readonly kind: 'repo-to-board' }
  | { readonly kind: 'quick-task' };

/** Any planning artifact at all (a vision, a PRD, an epic…). */
export function hasArtifacts(state: unknown): boolean {
  if (!state || typeof state !== 'object') return false;
  return Object.values(state as Record<string, unknown>).some(v =>
    Array.isArray(v) ? v.length > 0 : !!v && typeof v === 'object' && Object.keys(v).length > 0);
}

export function chooseNextAction(
  waiting: readonly AttentionItem[],
  top: NextUpRow | null,
  projectHasArtifacts: boolean,
): NextAction {
  if (waiting.length > 0) return { kind: 'needs-you', item: waiting[0] };
  if (top) return { kind: 'next-up', row: top };
  return projectHasArtifacts ? { kind: 'quick-task' } : { kind: 'repo-to-board' };
}

export function registerDoNext(
  context: vscode.ExtensionContext,
  store: Pick<ArtifactStore, 'getState'>,
  focusCard: (artifactId: string) => void,
): void {
  context.subscriptions.push(vscode.commands.registerCommand('agileagentcanvas.doNext', async () => {
    const action = chooseNextAction(needsYouList(), topStartableRow(), hasArtifacts(store.getState()));
    switch (action.kind) {
      case 'needs-you':
        await vscode.commands.executeCommand('agileagentcanvas.agenticKanban.focus');
        focusCard(action.item.cardId ?? action.item.artifactId);
        void vscode.window.setStatusBarMessage(`${action.item.artifactId}: ${action.item.reason}`, 5000);
        return;
      case 'next-up':
        await vscode.commands.executeCommand('agileagentcanvas.nextUp.start', { kind: 'row', row: action.row });
        return;
      case 'repo-to-board':
        await vscode.commands.executeCommand('agileagentcanvas.repoToBoard');
        return;
      case 'quick-task':
        await vscode.commands.executeCommand('agileagentcanvas.quickTask');
        return;
    }
  }));
}

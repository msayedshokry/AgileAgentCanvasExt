// ─── Do Next Thing ───────────────────────────────────────────────────────────
// One key (Ctrl+Alt+N) that does whatever unblocks the work most:
//   1. a card waiting on you (approval, question, stopped run): open it;
//   2. else, a folder of code with no board yet: turn the repo into a board
//      (before Next Up, whose first step on an empty project is a vision);
//   3. else the top startable Next Up item: start it;
//   4. else: ask for a quick task.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { needsYouList, type AttentionItem } from '../views/needs-you';
import { topStartableRow } from '../validation/next-up-view';
import type { NextUpRow } from '../validation/next-up';
import { looksLikeCodeRepo } from '../workflow/repo-board';

export type NextAction =
  | { readonly kind: 'needs-you'; readonly item: AttentionItem }
  | { readonly kind: 'next-up'; readonly row: NextUpRow }
  | { readonly kind: 'repo-to-board' }
  | { readonly kind: 'quick-task' };

const NAME_KEYS = ['id', 'title', 'productName', 'name'];

/** Real content: a non-empty list, or something with an id, title or name, at any depth. */
function hasContent(value: unknown, depth = 0): boolean {
  if (depth > 4 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.length > 0;
  const record = value as Record<string, unknown>;
  if (NAME_KEYS.some(k => typeof record[k] === 'string' && (record[k] as string).trim())) return true;
  return Object.values(record).some(v => hasContent(v, depth + 1));
}

/**
 * Any planning artifact at all (a vision, a PRD, an epic…). The store's empty
 * defaults (`requirements: { functional: [] }`, `epics: []`) don't count.
 */
export function hasArtifacts(state: unknown): boolean {
  if (!state || typeof state !== 'object') return false;
  return Object.values(state as Record<string, unknown>).some(v => hasContent(v));
}

export interface ProjectShape {
  readonly hasArtifacts: boolean;
  /** The workspace folder holds code (a repo, a manifest, a src folder). */
  readonly isCodeRepo: boolean;
}

export function chooseNextAction(
  waiting: readonly AttentionItem[],
  top: NextUpRow | null,
  project: ProjectShape,
): NextAction {
  if (waiting.length > 0) return { kind: 'needs-you', item: waiting[0] };
  if (!project.hasArtifacts && project.isCodeRepo) return { kind: 'repo-to-board' };
  if (top) return { kind: 'next-up', row: top };
  return project.hasArtifacts ? { kind: 'quick-task' } : { kind: 'repo-to-board' };
}

export function registerDoNext(
  context: vscode.ExtensionContext,
  store: Pick<ArtifactStore, 'getState'>,
  focusCard: (artifactId: string) => void,
): void {
  context.subscriptions.push(vscode.commands.registerCommand('agileagentcanvas.doNext', async () => {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const action = chooseNextAction(needsYouList(), topStartableRow(), {
      hasArtifacts: hasArtifacts(store.getState()),
      isCodeRepo: !!root && looksLikeCodeRepo(root),
    });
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

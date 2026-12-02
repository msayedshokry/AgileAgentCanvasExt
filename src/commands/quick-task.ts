// ─── Quick Task ──────────────────────────────────────────────────────────────
// Ctrl+Alt+Q: type what you want, get a card in Ready for Dev, and start the
// board's agent on it. No vision, PRD or epic planning first.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { createQuickCard, type CardDraft, type CardStore } from '../workflow/quick-card';
import { startCard } from '../workflow/start-card';
import { errMsg } from '../utils/error';

export const START = 'Start agent';
export const JUST_ADD = 'Just add it';

export type TaskStore = CardStore & Pick<ArtifactStore, 'syncToFiles' | 'findArtifactById'>;

/** Create the card; when `start` is undefined, ask whether to start it. Returns the card id. */
export async function addCard(store: TaskStore, draft: CardDraft, start?: boolean): Promise<string | undefined> {
  let id: string;
  try {
    id = await createQuickCard(store, draft);
    await store.syncToFiles();
  } catch (err) {
    void vscode.window.showErrorMessage(`Could not create the card: ${errMsg(err)}`);
    return undefined;
  }
  const go = start ?? (await vscode.window.showInformationMessage(`Added ${id} to the board.`, START, JUST_ADD)) === START;
  if (go) await startCard(store, id);
  return id;
}

export function registerQuickTask(context: vscode.ExtensionContext, store: TaskStore): void {
  context.subscriptions.push(vscode.commands.registerCommand('agileagentcanvas.quickTask', async (preset?: unknown) => {
    const title = typeof preset === 'string' && preset.trim()
      ? preset
      : await vscode.window.showInputBox({
        title: 'Quick Task',
        prompt: 'What should the agent do? It becomes a card on the board.',
        placeHolder: 'e.g. Add a dark mode toggle to the settings page',
        ignoreFocusOut: true,
      });
    if (!title?.trim()) return;
    await addCard(store, { title, notes: title.includes('\n') ? title : undefined });
  }));
}

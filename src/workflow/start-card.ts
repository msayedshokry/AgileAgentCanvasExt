// ─── Start a card on the board ───────────────────────────────────────────────
// One way to start a story's board run (worktree, agent, verdict, review),
// like Run again on its card. Used by Next Up, Do Next Thing, Quick Task and
// editor capture.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { errMsg } from '../utils/error';

export async function startCard(store: Pick<ArtifactStore, 'findArtifactById'>, storyId: string): Promise<void> {
  const found = store.findArtifactById(storyId);
  if (!found) {
    void vscode.window.showWarningMessage(`${storyId} is not in the project any more.`);
    return;
  }
  // Loaded on use: the board's run machinery is large.
  const { kanbanOrchestrator } = await import('./kanban-orchestrator.js');
  if (!kanbanOrchestrator) {
    void vscode.window.showWarningMessage('The board is still starting; try again in a moment.');
    return;
  }
  await vscode.commands.executeCommand('agileagentcanvas.openStoryOnBoard', storyId);
  // A run that can't start (already running, assigned to a person, locked) resolves
  // as blocked with its reasons rather than throwing: say why instead of doing nothing.
  // (The promise settles when the run ends; a finished run reports on its card.)
  kanbanOrchestrator.runAutonomous(found.artifact, {}).then((result) => {
    if (result?.status === 'blocked' && result.blockedBy?.length) {
      void vscode.window.showWarningMessage(`Board run for ${storyId}: ${result.blockedBy.join('; ')}`);
    }
  }, (err: unknown) => {
    void vscode.window.showErrorMessage(`Could not start ${storyId} on the board: ${errMsg(err)}`);
  });
}

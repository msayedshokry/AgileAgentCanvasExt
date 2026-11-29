// ─── Which model answers the chat ────────────────────────────────────────────
// The board's agent chip decides: an agent CLI there (Claude Code, OpenCode,
// Pi, Codex, …) answers the chat too, with its own sign-in. With VS Code's
// model on the chip, or no CLI installed, the chat uses the configured chat
// source (Copilot or another VS Code model, Antigravity, OMP).

import * as vscode from 'vscode';
import { selectModel, type BmadModel } from './ai-provider';
import { agentRunBlockReason, resolveBoardHarness, resolveEffectivePosture } from '../workflow/harness/board-harness';
import { getOutputFolder } from '../workflow/kanban-verdict';

/** The chat's model: the board's agent CLI when it has one, else the chat source. */
export async function chatModel(): Promise<BmadModel | null> {
  const board = await resolveBoardHarness();
  const workspaceDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  // Restricted Mode (or no folder open) runs no agent: the chat source answers instead.
  if (board.kind === 'cli' && workspaceDir && !agentRunBlockReason()) {
    return {
      provider: 'harness',
      label: board.adapter.label,
      harness: {
        adapter: board.adapter,
        binary: board.binary,
        posture: await resolveEffectivePosture(),
        workspaceDir,
        outputFolder: getOutputFolder(),
      },
    };
  }
  return selectModel();
}

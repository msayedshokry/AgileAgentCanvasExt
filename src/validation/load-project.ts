// ─── Load a project from disk ───────────────────────────────────────────────
// Uses the extension's own ArtifactStore so the CLI, git hooks and the
// extension all read artifacts the same way. Outside VS Code, `vscode` is
// provided by src/cli/vscode-shim.ts.

import * as vscode from 'vscode';
import { ArtifactStore } from '../state/artifact-store';
import type { BmadArtifacts } from '../types';

function headlessContext(): vscode.ExtensionContext {
  const memento = { get: () => undefined, update: async () => {}, keys: () => [] };
  return {
    subscriptions: [],
    globalState: { ...memento, setKeysForSync: () => {} },
    workspaceState: memento,
    secrets: {},
  } as unknown as vscode.ExtensionContext;
}

/** Load every artifact under `outputFolder` (e.g. `.agileagentcanvas-context`). */
export async function loadProjectFromFolder(outputFolder: string): Promise<BmadArtifacts> {
  const store = new ArtifactStore(headlessContext());
  await store.loadFromFolder(vscode.Uri.file(outputFolder));
  return store.getState();
}

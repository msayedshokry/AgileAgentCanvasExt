// ─── Export Traceability Matrix (VS Code) ───────────────────────────────────
// Writes traceability-matrix.md and .csv into the artifacts folder and opens
// the Markdown. Same rows as `aac matrix`.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { errMsg } from '../utils/error';
import { buildProjectIndex } from './project-index';
import { getValidationConfig } from './config';
import { buildMatrix, matrixToCsv, matrixToMarkdown } from './matrix';
import type { OutputUriGetter } from './artifact-files';

export const MATRIX_FILES = { markdown: 'traceability-matrix.md', csv: 'traceability-matrix.csv' } as const;

export async function exportMatrix(store: ArtifactStore, outputUri: OutputUriGetter): Promise<vscode.Uri | null> {
  const folder = outputUri();
  if (!folder) {
    void vscode.window.showWarningMessage('Open a project first: there is no artifacts folder to write the matrix to.');
    return null;
  }
  const rows = buildMatrix(buildProjectIndex(store.getState()), getValidationConfig());
  const md = vscode.Uri.joinPath(folder, MATRIX_FILES.markdown);
  await vscode.workspace.fs.writeFile(md, Buffer.from(matrixToMarkdown(rows), 'utf8'));
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, MATRIX_FILES.csv), Buffer.from(matrixToCsv(rows), 'utf8'));
  return md;
}

export function registerMatrixExport(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('agileagentcanvas.exportTraceabilityMatrix', async () => {
      try {
        const md = await exportMatrix(store, outputUri);
        if (md) await vscode.window.showTextDocument(md, { preview: false });
      } catch (err) {
        void vscode.window.showErrorMessage(`Could not export the traceability matrix: ${errMsg(err)}`);
      }
    }),
  );
}

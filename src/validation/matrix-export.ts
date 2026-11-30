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
import { COVERAGE_HISTORY_FILE, coverageOf, historyText, readCoverageHistory, recordCoverage } from './coverage';
import type { Coverage } from './coverage';
import { markOwnWrite } from '../state/own-writes';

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
  await recordCoverageIn(folder, coverageOf(rows));
  return md;
}

/** Add today's numbers to the coverage history (coverage.ts). */
export async function recordCoverageIn(folder: vscode.Uri, c: Coverage, now: Date = new Date()): Promise<void> {
  const file = vscode.Uri.joinPath(folder, COVERAGE_HISTORY_FILE);
  let text: string | undefined;
  try { text = Buffer.from(await vscode.workspace.fs.readFile(file)).toString('utf8'); } catch { /* first snapshot */ }
  const entries = recordCoverage(readCoverageHistory(text), c, now.toISOString().slice(0, 10));
  await vscode.workspace.fs.writeFile(file, Buffer.from(historyText(entries), 'utf8'));
  if (file.scheme === 'file') markOwnWrite(file.fsPath); // not an outside change: no project reload
}

const DAILY_DEBOUNCE_MS = 10_000;

/** True when the history has no snapshot for this day yet. */
export function needsDailySnapshot(historyTextOnDisk: string | undefined, today: string): boolean {
  return readCoverageHistory(historyTextOnDisk).at(-1)?.date !== today;
}

/**
 * Once a day, when the project loads or changes, add the day's coverage to
 * the history (setting validation.coverageHistory; on by default), so the
 * trend builds up without anyone exporting.
 */
function recordDailyCoverage(store: ArtifactStore, outputUri: OutputUriGetter): vscode.Disposable {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    timer = undefined;
    const folder = outputUri();
    const on = vscode.workspace.getConfiguration('agileagentcanvas').get<boolean>('validation.coverageHistory', true);
    if (!folder || !on || !vscode.workspace.isTrusted || !store.getState().requirements) return;
    const now = new Date();
    let text: string | undefined;
    try { text = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, COVERAGE_HISTORY_FILE))).toString('utf8'); } catch { /* none yet */ }
    if (!needsDailySnapshot(text, now.toISOString().slice(0, 10))) return;
    await recordCoverageIn(folder, coverageOf(buildMatrix(buildProjectIndex(store.getState()), getValidationConfig())), now);
  };
  const sub = store.onDidChangeArtifacts(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void run().catch(() => undefined); }, DAILY_DEBOUNCE_MS);
  });
  return { dispose: () => { if (timer) clearTimeout(timer); sub.dispose(); } };
}

export function registerMatrixExport(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  context.subscriptions.push(recordDailyCoverage(store, outputUri));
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

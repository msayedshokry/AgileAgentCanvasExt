// ─── Import test results into the project (VS Code) ─────────────────────────
// • Command "Import Test Results": pick JUnit XML reports; matching test
//   cases become passed / failed, with the time of the run.
// • Setting `agileagentcanvas.validation.testResults`: report globs that are
//   imported again whenever a test run rewrites them.
// Updates go through the ArtifactStore, so validation, the Done gate and
// Next Up see the new results at once.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArtifactChanges } from '../types';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';
import { storeUpdate } from './fix-plans';
import { matchResults, mergeAutomatedIn, parseJUnit, resultChanges } from './test-results';
import type { TestRunResult } from './test-results';
import { buildProjectIndex } from './project-index';
import { passHashes } from './suspect-links';

const logger = createLogger('validation');
const AUTO_IMPORT_DEBOUNCE_MS = 1500;

export interface ImportSummary {
  results: number;
  updated: number;
  passed: number;
  failed: number;
  unmatched: number;
}

export function describeImport(s: ImportSummary): string {
  if (!s.results) return 'No test results found in the report.';
  const changed = s.updated ? `${s.updated} test case${s.updated === 1 ? '' : 's'} updated (${s.passed} passed, ${s.failed} failed)` : 'No test case changed';
  return `${changed} from ${s.results} test result${s.results === 1 ? '' : 's'}${s.unmatched ? `; ${s.unmatched} named no test case` : ''}.`;
}

export async function importResults(
  store: ArtifactStore, files: readonly vscode.Uri[], now: () => Date = () => new Date(), root?: string,
): Promise<ImportSummary> {
  const results: TestRunResult[] = [];
  for (const uri of files) {
    results.push(...parseJUnit(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8')));
  }
  const testCases = store.getState().testCases ?? [];
  const { statuses, unmatched, files: testFiles } = matchResults(testCases, results);
  const lastRunAt = now().toISOString();
  const index = buildProjectIndex(store.getState());
  let updated = 0, passed = 0, failed = 0;
  const byId = new Map(testCases.map(t => [t.id, t] as const));
  const updates = [...statuses].map(([id, status]) => {
    if (status === 'passed') passed++; else failed++;
    const tc = byId.get(id);
    const automatedIn = mergeAutomatedIn(tc?.automatedIn, testFiles.get(id), root);
    const changes = storeUpdate('test-case', { ...resultChanges(tc, status, lastRunAt, tc ? passHashes(index, tc) : undefined), ...(automatedIn ? { automatedIn } : {}) });
    return { type: 'test-case', id, changes: changes as ArtifactChanges };
  });
  // One batch, one save: a large report updated (and saved the project) once per test case.
  updated = await store.updateArtifactRecords(updates);
  return { results: results.length, updated, passed, failed, unmatched };
}

function reportGlobs(): string[] {
  const raw = vscode.workspace.getConfiguration('agileagentcanvas').get<unknown>('validation.testResults', []);
  return Array.isArray(raw) ? raw.filter((g): g is string => typeof g === 'string' && g.trim().length > 0) : [];
}

/** Watch the configured report files and import them again after each run. */
function watchReports(store: ArtifactStore, projectFolder: () => string | null): vscode.Disposable {
  const watchers: vscode.Disposable[] = [];
  const pending = new Map<string, vscode.Uri>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = async () => {
    timer = undefined;
    const files = [...pending.values()];
    pending.clear();
    try {
      const summary = await importResults(store, files, undefined, projectFolder() ?? undefined);
      vscode.window.setStatusBarMessage(`Agile Agent Canvas: ${describeImport(summary)}`, 8000);
    } catch (err) {
      logger.warn(`[validation] Test results import failed: ${errMsg(err)}`);
    }
  };
  const onReport = (uri: vscode.Uri) => {
    pending.set(uri.toString(), uri);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void flush(); }, AUTO_IMPORT_DEBOUNCE_MS);
  };
  const rebuild = () => {
    watchers.splice(0).forEach(w => w.dispose());
    // A plain string glob is matched against absolute paths: anchor it in the project's folder
    // (in a multi-root workspace, the one holding the artifacts, not the first).
    const folder = projectFolder();
    if (folder) {
      for (const glob of reportGlobs()) {
        const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), glob), false, false, true);
        watchers.push(w, w.onDidCreate(onReport), w.onDidChange(onReport));
      }
    }
  };
  rebuild();
  const config = vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('agileagentcanvas.validation.testResults') || e.affectsConfiguration('agileagentcanvas.outputFolder')) rebuild();
  });
  return { dispose: () => { if (timer) clearTimeout(timer); config.dispose(); watchers.splice(0).forEach(w => w.dispose()); } };
}

export function registerTestResultsImport(context: vscode.ExtensionContext, store: ArtifactStore, projectFolder: () => string | null): void {
  context.subscriptions.push(
    watchReports(store, projectFolder),
    vscode.commands.registerCommand('agileagentcanvas.importTestResults', async () => {
      const files = await vscode.window.showOpenDialog({
        canSelectMany: true, openLabel: 'Import Test Results',
        filters: { 'JUnit XML': ['xml'] },
      });
      if (!files?.length) return;
      try {
        void vscode.window.showInformationMessage(describeImport(await importResults(store, files, undefined, projectFolder() ?? undefined)));
      } catch (err) {
        void vscode.window.showErrorMessage(`Could not import test results: ${errMsg(err)}`);
      }
    }),
  );
}

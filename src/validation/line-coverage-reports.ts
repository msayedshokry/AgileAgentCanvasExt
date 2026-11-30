// ─── lcov reports in VS Code ────────────────────────────────────────────────
// Setting validation.coverageReports names lcov files (globs). They are read
// once, cached for the validation config, and read again when a run rewrites
// them; then validation refreshes so cards, the matrix and the rule update.

import * as vscode from 'vscode';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';
import { mergeCoverage, parseLcov } from './line-coverage';
import type { LineCoverageMap } from './line-coverage';

const logger = createLogger('validation');
const DEBOUNCE_MS = 1500;
const MAX_REPORTS = 20;

let cached: LineCoverageMap | undefined;

/** The line coverage read last (undefined when no report is configured or found). */
export function cachedLineCoverage(): LineCoverageMap | undefined {
  return cached;
}

function reportGlobs(): string[] {
  const raw = vscode.workspace.getConfiguration('agileagentcanvas').get<unknown>('validation.coverageReports', []);
  return Array.isArray(raw) ? raw.filter((g): g is string => typeof g === 'string' && g.trim().length > 0) : [];
}

async function readReports(folder: string): Promise<LineCoverageMap | undefined> {
  const globs = reportGlobs();
  if (!globs.length) return undefined;
  const maps: LineCoverageMap[] = [];
  for (const glob of globs) {
    const files = await vscode.workspace.findFiles(new vscode.RelativePattern(vscode.Uri.file(folder), glob), '**/node_modules/**', MAX_REPORTS);
    for (const uri of files) {
      try {
        maps.push(parseLcov(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'), folder));
      } catch (err) {
        logger.warn(`[validation] Could not read coverage report ${uri.fsPath}: ${errMsg(err)}`);
      }
    }
  }
  return maps.length ? mergeCoverage(maps) : undefined;
}

/** Read the reports now and whenever they change; `onChange` after each re-read. */
export function watchCoverageReports(projectFolder: () => string | null, onChange: () => void): vscode.Disposable {
  const disposables: vscode.Disposable[] = [];
  let watchers: vscode.Disposable[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  let generation = 0;
  const reload = async () => {
    timer = undefined;
    const mine = ++generation;
    const folder = projectFolder();
    const next = folder ? await readReports(folder) : undefined;
    if (mine !== generation) return; // a newer read started meanwhile
    const same = JSON.stringify([...(next ?? [])]) === JSON.stringify([...(cached ?? [])]);
    cached = next;
    if (!same) onChange();
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void reload().catch(err => logger.warn(`[validation] Coverage reports: ${errMsg(err)}`)); }, DEBOUNCE_MS);
  };
  const rewatch = () => {
    watchers.forEach(w => w.dispose());
    const folder = projectFolder();
    watchers = folder ? reportGlobs().flatMap(glob => {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), glob));
      return [w, w.onDidCreate(schedule), w.onDidChange(schedule), w.onDidDelete(schedule)];
    }) : [];
    schedule();
  };
  disposables.push(vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('agileagentcanvas.validation.coverageReports')) rewatch();
  }));
  rewatch();
  return { dispose: () => { if (timer) clearTimeout(timer); watchers.forEach(w => w.dispose()); disposables.forEach(d => d.dispose()); } };
}

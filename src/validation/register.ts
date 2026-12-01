// ─── Project validation in VS Code ──────────────────────────────────────────
// • Problems panel: findings shown on the artifact's line, refreshed as
//   artifacts change (setting `agileagentcanvas.validation.showInProblems`).
// • Command "Validate Project": refresh + summary.
// • Command "Install Validation Pre-commit Hook": blocks commits with errors.
// • Next Up view: what the process says to do next (next-up-view.ts).
// • Auto scheduler only starts stories whose prerequisites are met (scheduler-gate.ts, on by default).
// • Quick fixes on findings: remove a broken reference, create a test case (quick-fixes.ts).
// • Rule severities from `agileagentcanvas.validation.rules` (vscode-config.ts).
// • On activation, an installed hook's launcher is pointed at this version
//   of the extension (the install path changes on every update).

import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as path from 'path';
import type { ArtifactStore } from '../state/artifact-store';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';
import { validateProject } from './validate';
import type { ValidationFinding, ValidationReport } from './types';
import { locateArtifactIds } from './locate';
import { readJsonFiles } from './artifact-files';
import type { OutputUriGetter } from './artifact-files';
import { LAUNCHER_FILE, buildLauncher, ensureGitignoreEntry, mergePreCommitHook } from './hook-installer';
import { applyValidationSettings, localProjectFolder, refreshCodeLinks } from './vscode-config';
import { getValidationConfig } from './config';
import { registerNextUpView } from './next-up-view';
import { registerSchedulerGate } from './scheduler-gate';
import { diagnosticMessage, registerQuickFixes } from './quick-fixes';
import { registerTestResultsImport } from './test-results-import';
import { invalidateGitHistory } from './git-history';
import { notifyCardSignalsChanged } from './next-up-latest';
import { registerCardSignalActions } from './card-signal-actions';
import { registerMatrixExport } from './matrix-export';
import { registerTraceabilityPanel } from './traceability-panel';
import { registerJiraResults } from '../integrations/jira-results-command';
import { registerSignOff } from './sign-off-command';
import { registerManualRuns } from './manual-run';
import { registerBaselines } from './baseline-command';
import { watchCoverageReports } from './line-coverage-reports';
import { storyBaselines } from './suspect-links';
import { buildProjectIndex } from './project-index';
import type { ArtifactChanges } from '../types';
import { DONE_STATUSES } from '../harness/relational-guards';

const logger = createLogger('validation');
const REFRESH_DEBOUNCE_MS = 1000;
class ValidationDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('agileagentcanvas-validation');
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Findings behind the diagnostics now in the Problems panel (quick fixes match against these). */
  shownFindings: readonly ValidationFinding[] = [];

  constructor(
    private readonly store: ArtifactStore,
    private readonly outputUri: OutputUriGetter,
    private readonly afterRefresh: () => Promise<void> = async () => {},
  ) {}

  scheduleRefresh(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.refresh(); }, REFRESH_DEBOUNCE_MS);
  }

  /** Re-validate and update the Problems panel. Never throws; null if validation failed. */
  async refresh(): Promise<ValidationReport | null> {
    let report: ValidationReport;
    try {
      const commitsChanged = await refreshCodeLinks(this.outputUri()); // git history, at most every 30 s
      applyValidationSettings(this.outputUri()); // settings or output folder may have changed
      if (commitsChanged) notifyCardSignalsChanged(); // canvas code-link chips
      report = validateProject(this.store.getState());
    } catch (err) {
      logger.warn(`[validation] Validation failed: ${errMsg(err)}`);
      return null;
    }
    await this.afterRefresh().catch(err => logger.warn(`[validation] ${errMsg(err)}`));
    const enabled = vscode.workspace.getConfiguration('agileagentcanvas').get<boolean>('validation.showInProblems', true);
    const root = this.outputUri();
    if (!enabled || !root) { this.collection.clear(); this.shownFindings = []; return report; }
    try {
      const files = await readJsonFiles(root);
      const locations = locateArtifactIds(files, report.findings.map(f => f.artifactId));
      const byFile = new Map<string, vscode.Diagnostic[]>();
      for (const f of report.findings) {
        const loc = locations.get(f.artifactId);
        if (!loc) continue;
        const range = new vscode.Range(loc.line, loc.column, loc.line, loc.column + 4);
        const severity = f.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
        const diagnostic = new vscode.Diagnostic(range, diagnosticMessage(f), severity);
        diagnostic.source = 'aac';
        diagnostic.code = f.ruleId;
        // Append in place: copying the list per finding was quadratic on large projects.
        const list = byFile.get(loc.path);
        if (list) list.push(diagnostic); else byFile.set(loc.path, [diagnostic]);
      }
      this.collection.clear();
      for (const [file, diagnostics] of byFile) this.collection.set(vscode.Uri.file(file), diagnostics);
      this.shownFindings = report.findings;
    } catch (err) {
      logger.warn(`[validation] Could not update Problems panel: ${errMsg(err)}`);
    }
    return report;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.collection.dispose();
  }
}

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise(resolve => {
    execFile('git', args, { cwd }, (err, stdout) => resolve(err ? null : stdout.trim()));
  });
}

/** Folder the project lives in: the output folder's parent, else the first workspace folder. */
function projectDir(outputUri: OutputUriGetter): string | null {
  const out = outputUri();
  if (out) return path.dirname(out.fsPath);
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;
}

/**
 * A commit, checkout or merge changes HEAD or a branch ref: drop the cached
 * history so code links (Problems, canvas chips) pick it up right away
 * instead of on the next project edit. Handles worktrees (HEAD in the
 * worktree's git dir, branch refs in the common dir).
 */
async function watchGitRefs(context: vscode.ExtensionContext, outputUri: OutputUriGetter, refresh: () => void): Promise<void> {
  const dir = projectDir(outputUri);
  if (!dir) return;
  const [gitDir, commonDir] = await Promise.all([
    git(dir, ['rev-parse', '--absolute-git-dir']),
    git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
  ]);
  if (!gitDir) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { invalidateGitHistory(); refresh(); }, REFRESH_DEBOUNCE_MS);
  };
  const patterns: [string, string][] = [[gitDir.trim(), '{HEAD,logs/HEAD}'], [(commonDir ?? gitDir).trim(), '{refs/heads/**,packed-refs}']];
  for (const [base, glob] of patterns) {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(base), glob));
    context.subscriptions.push(watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed));
  }
  context.subscriptions.push({ dispose: () => { if (timer) clearTimeout(timer); } });
}

const repoRootCache = new Map<string, string | null>();

/** Git worktree top level for the project — where git runs hooks from. */
async function repoRoot(outputUri: OutputUriGetter): Promise<string | null> {
  const dir = projectDir(outputUri);
  if (!dir) return null;
  if (!repoRootCache.has(dir)) {
    const top = await git(dir, ['rev-parse', '--show-toplevel']);
    repoRootCache.set(dir, top ? path.resolve(top) : null);
  }
  return repoRootCache.get(dir) ?? null;
}

async function gitHooksDir(root: string): Promise<string | null> {
  const hooks = await git(root, ['rev-parse', '--git-path', 'hooks']);
  return hooks ? path.resolve(root, hooks) : null;
}

/** True when the hooks folder is part of the worktree (committed, e.g. husky / core.hooksPath). */
function isTrackedHooksDir(root: string, hooksDir: string): boolean {
  const rel = path.relative(root, hooksDir);
  return !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '.git';
}

async function readText(uri: vscode.Uri): Promise<string | undefined> {
  try { return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'); } catch { return undefined; }
}

/** The launcher with the rule severities VS Code currently uses. */
function launcherText(cliPath: string): string {
  return buildLauncher(cliPath, getValidationConfig().rules ?? {});
}

async function writeLauncher(root: string, cliPath: string): Promise<void> {
  await vscode.workspace.fs.writeFile(vscode.Uri.file(path.join(root, LAUNCHER_FILE)), Buffer.from(launcherText(cliPath)));
}

async function installHook(root: string, hooksDir: string, cliPath: string): Promise<string> {
  const hookPath = path.join(hooksDir, 'pre-commit');
  const hookUri = vscode.Uri.file(hookPath);
  // Build the hook first: an existing non-shell hook is refused before anything is written.
  const hookText = mergePreCommitHook(await readText(hookUri));

  await writeLauncher(root, cliPath);

  const gitignore = vscode.Uri.file(path.join(root, '.gitignore'));
  const updatedIgnore = ensureGitignoreEntry(await readText(gitignore));
  if (updatedIgnore !== null) await vscode.workspace.fs.writeFile(gitignore, Buffer.from(updatedIgnore));

  await vscode.workspace.fs.writeFile(hookUri, Buffer.from(hookText));
  await import('fs').then(fs => fs.promises.chmod(hookPath, 0o755)).catch(() => undefined); // no-op on Windows
  return hookPath;
}

/** Repo roots where the hook was installed from this machine (global state). */
const HOOK_ROOTS_KEY = 'agileagentcanvas.validationHookRoots';

/**
 * Keep every installed launcher pointing at this extension version (the
 * install path changes on update). Uses the roots recorded at install time,
 * so a refresh never spawns git; roots whose launcher is gone are forgotten.
 */
async function refreshInstalledLaunchers(state: vscode.Memento, cliPath: string): Promise<void> {
  const roots = state.get<string[]>(HOOK_ROOTS_KEY, []);
  if (!roots.length) return;
  const expected = launcherText(cliPath);
  const kept: string[] = [];
  for (const root of roots) {
    const current = await readText(vscode.Uri.file(path.join(root, LAUNCHER_FILE)));
    if (current === undefined) continue;
    kept.push(root);
    if (current !== expected) await writeLauncher(root, cliPath);
  }
  if (kept.length !== roots.length) await state.update(HOOK_ROOTS_KEY, kept);
}

async function rememberHookRoot(state: vscode.Memento, root: string): Promise<void> {
  const roots = state.get<string[]>(HOOK_ROOTS_KEY, []);
  if (!roots.includes(root)) await state.update(HOOK_ROOTS_KEY, [...roots, root]);
}

function summary(report: ValidationReport): string {
  const { error, warning } = report.counts;
  if (error + warning === 0) return `Project validation: clean (${report.artifactCount} artifacts).`;
  return `Project validation: ${error} error${error === 1 ? '' : 's'}, ${warning} warning${warning === 1 ? '' : 's'} across ${report.artifactCount} artifacts.`;
}

const BASELINE_DEBOUNCE_MS = 1500;

/**
 * When a story is done, record the text of its requirements and criteria
 * (suspect-links.ts), so `suspect-link` can tell when they change later.
 * Debounced; only missing hashes are added, so it settles after one write.
 */
function recordDoneStoryHashes(store: ArtifactStore): vscode.Disposable {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  const run = async () => {
    timer = undefined;
    if (running) return;
    running = true;
    try {
      // One batch (one save), and only stories that still exist: the store would create a new one otherwise.
      const updates = storyBaselines(buildProjectIndex(store.getState()), s => DONE_STATUSES.has(s))
        .filter(b => store.findArtifactById(b.storyId)?.type === 'story')
        .map(b => ({ type: 'story', id: b.storyId, changes: { verifiedAgainst: b.verifiedAgainst } as ArtifactChanges }));
      await store.updateArtifactRecords(updates);
    } catch (err) {
      logger.warn(`[validation] Could not record what done stories were checked against: ${errMsg(err)}`);
    } finally {
      running = false;
    }
  };
  const sub = store.onDidChangeArtifacts(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void run(); }, BASELINE_DEBOUNCE_MS);
  });
  return { dispose: () => { if (timer) clearTimeout(timer); sub.dispose(); } };
}

export function registerValidation(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  const cliPath = path.join(context.extensionPath, 'dist', 'aac.js');
  // Runs after every validation refresh; cheap (reads recorded launchers only).
  const refreshLauncher = () => refreshInstalledLaunchers(context.globalState, cliPath);
  const diagnostics = new ValidationDiagnostics(store, outputUri, refreshLauncher);
  applyValidationSettings(outputUri()); // before the canvas, LM tools or Done gate first validate

  context.subscriptions.push(
    diagnostics,
    store.onDidChangeArtifacts(() => diagnostics.scheduleRefresh()),
    recordDoneStoryHashes(store),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('agileagentcanvas.validation') || e.affectsConfiguration('agileagentcanvas.outputFolder')) {
        diagnostics.scheduleRefresh();
      }
    }),

    vscode.commands.registerCommand('agileagentcanvas.validateProject', async () => {
      const report = await diagnostics.refresh();
      if (!report) {
        void vscode.window.showErrorMessage('Project validation failed — see the Agile Agent Canvas log.');
        return null;
      }
      const action = report.findings.length ? 'Show Problems' : undefined;
      const choice = await vscode.window.showInformationMessage(summary(report), ...(action ? [action] : []));
      if (choice === 'Show Problems') await vscode.commands.executeCommand('workbench.actions.view.problems');
      return report;
    }),

    vscode.commands.registerCommand('agileagentcanvas.installValidationHook', async () => {
      const root = await repoRoot(outputUri);
      if (!root) {
        void vscode.window.showWarningMessage('Validation hook: the project is not in a git repository (or git is not on PATH).');
        return;
      }
      const hooksDir = await gitHooksDir(root);
      if (!hooksDir) { void vscode.window.showErrorMessage(`Validation hook: could not find the git hooks folder for ${root}.`); return; }
      const tracked = isTrackedHooksDir(root, hooksDir)
        ? ` Note: ${path.relative(root, hooksDir)} is part of the repository, so this change will be committed for everyone.`
        : '';
      const confirm = await vscode.window.showInformationMessage(
        `Install a git pre-commit hook in ${root} that blocks commits when project validation finds errors? Warnings are only printed. It also adds .agileagentcanvas/ to .gitignore.${tracked}`,
        { modal: true }, 'Install');
      if (confirm !== 'Install') return;
      try {
        const hookPath = await installHook(root, hooksDir, cliPath);
        await rememberHookRoot(context.globalState, root);
        void vscode.window.showInformationMessage(`Validation pre-commit hook installed: ${hookPath}`);
      } catch (err) {
        void vscode.window.showErrorMessage(`Could not install the validation hook: ${errMsg(err)}`);
      }
    }),
  );

  try {
    registerNextUpView(context, store, outputUri);
    registerSchedulerGate(context, store);
    registerQuickFixes(context, store, outputUri, () => diagnostics.shownFindings);
    registerTestResultsImport(context, store, () => localProjectFolder(outputUri()));
    registerCardSignalActions(context, store, outputUri);
    void watchGitRefs(context, outputUri, () => diagnostics.scheduleRefresh());
    // lcov reports: new line coverage reaches validation, the cards and the matrix.
    context.subscriptions.push(watchCoverageReports(() => localProjectFolder(outputUri()), () => {
      applyValidationSettings(outputUri());
      diagnostics.scheduleRefresh();
      store.refreshViews();
    }));
    registerMatrixExport(context, store, outputUri);
    registerTraceabilityPanel(context, store, outputUri);
    registerJiraResults(context, store);
    registerSignOff(context, store, outputUri);
    registerManualRuns(context, store, outputUri);
    registerBaselines(context, store, outputUri);
  } catch (err) {
    logger.warn(`[validation] Next Up view, scheduler gate or quick fixes unavailable: ${errMsg(err)}`);
  }
  diagnostics.scheduleRefresh();
}

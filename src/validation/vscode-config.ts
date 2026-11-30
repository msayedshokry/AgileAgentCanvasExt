// ─── Validation config from VS Code settings ────────────────────────────────
// Reads `agileagentcanvas.validation.rules`, the project folder and (with
// `validation.gitLinks`) its git history, and makes them the current
// ValidationConfig. File checks only run for local folders
// (a remote workspace's paths are not on this disk).

import * as vscode from 'vscode';
import * as path from 'path';
import { createLogger } from '../utils/logger';
import { fileExistsUnder, parseRuleSettings, setValidationConfig } from './config';
import { cachedLineCoverage } from './line-coverage-reports';
import { DEFAULT_COVERAGE_THRESHOLD } from './line-coverage';
import { RULE_IDS } from './validate';
import { cachedCommits, clampDepth, refreshGitHistory } from './git-history';

const logger = createLogger('validation');
let lastIgnored = '';

/**
 * Local folder that story file paths are relative to: the workspace folder
 * holding the output folder (which may be nested, e.g. docs/aac), else the
 * output folder's parent, else the first workspace folder.
 */
export function localProjectFolder(outputUri: vscode.Uri | null): string | null {
  const folder = outputUri ? vscode.workspace.getWorkspaceFolder(outputUri)?.uri : vscode.workspace.workspaceFolders?.[0]?.uri;
  if (folder) return folder.scheme === 'file' ? folder.fsPath : null;
  return outputUri?.scheme === 'file' ? path.dirname(outputUri.fsPath) : null;
}

const gitLinksOn = () => vscode.workspace.getConfiguration('agileagentcanvas').get<boolean>('validation.gitLinks', true);

/**
 * Re-read git history for code links when it is stale (call before validating).
 * Returns true when the commits differ from the ones cached before.
 */
export async function refreshCodeLinks(outputUri: vscode.Uri | null): Promise<boolean> {
  const folder = localProjectFolder(outputUri);
  const depth = clampDepth(vscode.workspace.getConfiguration('agileagentcanvas').get<number>('validation.gitHistoryDepth'));
  if (!folder || !gitLinksOn()) return false;
  const before = cachedCommits(folder).map(c => c.sha).join();
  const after = (await refreshGitHistory(folder, depth)).map(c => c.sha).join();
  return before !== after;
}

export function applyValidationSettings(outputUri: vscode.Uri | null): void {
  const raw = vscode.workspace.getConfiguration('agileagentcanvas').get<unknown>('validation.rules', {});
  const { rules, ignored } = parseRuleSettings(raw, RULE_IDS);
  const key = ignored.join(',');
  if (key && key !== lastIgnored) {
    logger.warn(`[validation] Ignoring agileagentcanvas.validation.rules entries: ${key} (unknown rule or not error/warning/off)`);
  }
  lastIgnored = key;
  const folder = localProjectFolder(outputUri);
  const fileExists = folder ? fileExistsUnder(folder) : undefined;
  const commits = gitLinksOn() ? cachedCommits(folder) : undefined;
  const artifactsDir = folder && outputUri?.scheme === 'file' ? path.relative(folder, outputUri.fsPath).replace(/\\/g, '/') : undefined;
  const lineCoverage = cachedLineCoverage();
  const threshold = vscode.workspace.getConfiguration('agileagentcanvas').get<number>('validation.storyCoverageThreshold', DEFAULT_COVERAGE_THRESHOLD);
  setValidationConfig({ rules, fileExists, commits, artifactsDir, ...(lineCoverage ? { lineCoverage } : {}), coverageThreshold: threshold });
}

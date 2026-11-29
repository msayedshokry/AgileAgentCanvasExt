// ─── Validation config from VS Code settings ────────────────────────────────
// Reads `agileagentcanvas.validation.rules` and the project folder, and makes
// them the current ValidationConfig. File checks only run for local folders
// (a remote workspace's paths are not on this disk).

import * as vscode from 'vscode';
import * as path from 'path';
import { createLogger } from '../utils/logger';
import { fileExistsUnder, parseRuleSettings, setValidationConfig } from './config';
import { RULE_IDS } from './validate';

const logger = createLogger('validation');
let lastIgnored = '';

/**
 * Local folder that story file paths are relative to: the workspace folder
 * holding the output folder (which may be nested, e.g. docs/aac), else the
 * output folder's parent, else the first workspace folder.
 */
function localProjectFolder(outputUri: vscode.Uri | null): string | null {
  const folder = outputUri ? vscode.workspace.getWorkspaceFolder(outputUri)?.uri : vscode.workspace.workspaceFolders?.[0]?.uri;
  if (folder) return folder.scheme === 'file' ? folder.fsPath : null;
  return outputUri?.scheme === 'file' ? path.dirname(outputUri.fsPath) : null;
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
  setValidationConfig({ rules, fileExists });
}

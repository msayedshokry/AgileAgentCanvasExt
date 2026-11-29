// ─── No API keys in the extension ────────────────────────────────────────────
// The extension keeps no API keys: chat uses VS Code's language models
// (Copilot or another installed one), and the board's agents use the agent
// CLIs installed on the machine (Claude Code, Codex, OpenCode, Pi, …) with
// their own sign-in. Projects from before keep a key in secure storage, key
// settings, or a provider that needed one; on activation they are removed
// once, and the user is told what replaced them.

import * as vscode from 'vscode';
import { REMOVED_PROVIDERS } from './ai-provider';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';

const logger = createLogger('removed-api-keys');

/** Where the key used to be kept (VS Code secure storage). */
export const OLD_SECRET_KEY = 'agileagentcanvas.apiKey';
/** Settings that only served API keys. */
export const OLD_KEY_SETTINGS = ['apiKey', 'modelId', 'baseUrl', 'defaultTemperature'] as const;

export const REMOVED_NOTICE =
  'Agile Agent Canvas no longer keeps API keys, so your saved key and API settings were removed. '
  + "Chat uses VS Code's language models, such as GitHub Copilot; the board's agents use the agent CLIs "
  + 'installed here (Claude Code, Codex, OpenCode, Pi, …) with their own sign-in.';

type Target = vscode.ConfigurationTarget;

/** What was removed, so the user is told only when something was. */
export interface RemovedKeys {
  readonly secret: boolean;
  readonly settings: readonly string[];
  readonly provider: string | undefined;
}

/** Remove a stored key, key settings and a provider that needed one. Never throws. */
export async function removeOldApiKeys(secrets: vscode.SecretStorage): Promise<RemovedKeys> {
  let secret = false;
  try {
    if (await secrets.get(OLD_SECRET_KEY)) {
      await secrets.delete(OLD_SECRET_KEY);
      secret = true;
    }
  } catch (err) {
    logger.warn(`Could not remove the stored API key: ${errMsg(err)}`);
  }
  const cfg = vscode.workspace.getConfiguration('agileagentcanvas');
  const targets: Target[] = [vscode.ConfigurationTarget.Global, vscode.ConfigurationTarget.Workspace];
  const settings: string[] = [];
  for (const key of OLD_KEY_SETTINGS) {
    if (await clearSetting(cfg, key, targets)) settings.push(key);
  }
  const value = cfg.inspect<string>('aiProvider');
  const old = [value?.globalValue, value?.workspaceValue].find((v) => typeof v === 'string' && REMOVED_PROVIDERS.includes(v));
  const provider = old && await clearSetting(cfg, 'aiProvider', targets, (v) => REMOVED_PROVIDERS.includes(String(v))) ? old : undefined;
  return { secret, settings, provider };
}

async function clearSetting(cfg: vscode.WorkspaceConfiguration, key: string, targets: Target[], only?: (value: unknown) => boolean): Promise<boolean> {
  const seen = cfg.inspect(key);
  let cleared = false;
  for (const target of targets) {
    const value = target === vscode.ConfigurationTarget.Global ? seen?.globalValue : seen?.workspaceValue;
    if (value === undefined || value === '' || (only && !only(value))) continue;
    try {
      await cfg.update(key, undefined, target);
      cleared = true;
    } catch (err) {
      logger.warn(`Could not clear agileagentcanvas.${key}: ${errMsg(err)}`);
    }
  }
  return cleared;
}

/** On activation: remove what is left of API keys, and say so once. */
export async function retireApiKeys(context: vscode.ExtensionContext): Promise<void> {
  const removed = await removeOldApiKeys(context.secrets);
  if (!removed.secret && removed.settings.length === 0 && !removed.provider) return;
  logger.info(`Removed API key leftovers: ${JSON.stringify(removed)}`);
  void vscode.window.showInformationMessage(REMOVED_NOTICE);
}

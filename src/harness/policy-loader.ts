// ─── Harness Policy Loader (Epic 4) ─────────────────────────────────────────
// Loads user-defined policies from .agileagentcanvas-context/policies/*.yaml
//
// Supported policy types in YAML:
//   - regex-based: deterministic pattern matching (recommended, safe)
//   - anything else (no regex, or one that does not compile) loads but never
//     runs; the loader reports it so VS Code can warn (unrunnableReason)
//
// ⚠️ SECURITY: User-defined LLM-based policies are a prompt-injection vector.
// Only regex-based policies are supported in v0.5.0. LLM evaluation is
// deferred to a future milestone.

import * as vscode from 'vscode';
import { ArtifactStore } from '../state/artifact-store';
import { HarnessPolicy } from './policy-engine';
import { createLogger } from '../utils/logger';

const logger = createLogger('harness-policy-loader');

import { errMsg } from '../utils/error';

/** A policy file entry that loads but can never block or flag anything. */
export interface SkippedPolicy {
  id: string;
  file: string;
  reason: string;
}

/** Why a policy entry never runs (no regex, or a regex that does not compile); undefined when it runs. */
export function unrunnableReason(entry: unknown): string | undefined {
  const regex = (entry as { regex?: unknown } | null)?.regex;
  if (regex === undefined || regex === null || regex === '') {
    return 'it has no "regex", and policies judged by a model are not supported';
  }
  const patterns = Array.isArray(regex) ? regex : [regex];
  for (const p of patterns) {
    if (typeof p !== 'string') return `its regex ${JSON.stringify(p)} is not a string`;
    try {
      new RegExp(p, 'i');
    } catch (err) {
      return `its regex "${p}" does not compile (${errMsg(err)})`;
    }
  }
  return undefined;
}

/**
 * Load user-defined policies from the workspace's policies/ directory.
 * Returns empty array if no policies directory exists or no .yaml files found.
 * Policies that can never run are still loaded (they pass) and reported
 * through `onSkipped`, so the user learns that nothing enforces them.
 */
export async function loadUserPolicies(
  store: ArtifactStore,
  onSkipped?: (skipped: SkippedPolicy[]) => void,
): Promise<HarnessPolicy[]> {
  const skipped: SkippedPolicy[] = [];
  const policies = await readUserPolicies(store, skipped);
  if (skipped.length) onSkipped?.(skipped);
  return policies;
}

async function readUserPolicies(store: ArtifactStore, skipped: SkippedPolicy[]): Promise<HarnessPolicy[]> {
  const sourceFolder = store.getSourceFolder();
  if (!sourceFolder) return [];

  const policiesDir = vscode.Uri.joinPath(sourceFolder, 'policies');
  try {
    await vscode.workspace.fs.stat(policiesDir);
  } catch {
    return [];
  }

  let files: [string, vscode.FileType][];
  try {
    files = await vscode.workspace.fs.readDirectory(policiesDir);
  } catch (err) {
    logger.debug(`[Harness] Could not read policies directory: ${errMsg(err)}`);
    return [];
  }

  const policies: HarnessPolicy[] = [];

  for (const [fileName, fileType] of files) {
    if (fileType !== vscode.FileType.File) continue;
    if (!fileName.endsWith('.yaml') && !fileName.endsWith('.yml')) continue;

    try {
      const content = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(policiesDir, fileName));
      const yaml = await import('yaml');
      const parsed = yaml.parse(content.toString());

      for (const entry of (parsed?.policies || []).filter((e: unknown) => !!e && typeof e === 'object')) {
        const policyId = entry.id || fileName.replace(/\.(yaml|yml)$/, '') + '-' + policies.length;
        const reason = unrunnableReason(entry);
        if (reason) skipped.push({ id: policyId, file: fileName, reason });
        // Compiled once here, not on every evaluation.
        const compiled = reason ? undefined
          : (Array.isArray(entry.regex) ? entry.regex as string[] : [entry.regex as string]).map(source => ({ source, re: new RegExp(source, 'i') }));

        policies.push({
          id: policyId,
          name: entry.name || fileName,
          description: entry.description || '',
          type: entry.type || 'post-flight',
          artifactType: entry.artifactType,
          severity: entry.severity || 'advisory',
          evaluate: async (ctx) => {
            if (compiled) {
              const content = JSON.stringify(ctx.artifact || '');
              const matches = compiled.filter(c => c.re.test(content));
              return matches.length ? matches.map(c => `Matched forbidden pattern: "${c.source}"`) : null;
            }
            // Reported once at load (unrunnableReason); passing here keeps the board moving.
            return null;
          },
        });

        logger.debug(`[Harness] Loaded user policy: ${policyId}`);
      }
    } catch (err) {
      logger.warn(`[Harness] Failed to load policy file ${fileName}: ${errMsg(err)}`);
    }
  }

  return policies;
}

/** Where the loaded user policies go (the harness engine). */
export interface PolicyRegistry {
  registerPolicy(policy: HarnessPolicy): void;
  unregisterPolicies(ids: readonly string[]): void;
}

/**
 * Keep the project's user policies registered: load them once the project is
 * read from disk, again when you switch projects, and when a policy file is
 * saved. The previous set is removed first, so nothing registers twice.
 */
export function watchUserPolicies(
  context: vscode.ExtensionContext,
  store: ArtifactStore,
  registry: PolicyRegistry,
  onSkipped: (skipped: SkippedPolicy[]) => void,
): void {
  let loadedFor: string | undefined;
  let registered: string[] = [];
  let reloading: Promise<void> = Promise.resolve();

  const reload = () => {
    reloading = reloading.then(async () => {
      const policies = await loadUserPolicies(store, onSkipped);
      registry.unregisterPolicies(registered);
      for (const p of policies) registry.registerPolicy(p);
      registered = policies.map(p => p.id);
      if (policies.length) logger.info(`[Harness] Loaded ${policies.length} user-defined harness policies`);
    }).catch(err => logger.warn(`[Harness] Failed to load user harness policies: ${errMsg(err)}`));
  };

  const onStoreChange = () => {
    if (store.isLoading()) return;
    const folder = store.getSourceFolder()?.toString();
    if (!folder || folder === loadedFor) return;
    loadedFor = folder;
    reload();
  };
  context.subscriptions.push(store.onDidChangeArtifacts(onStoreChange));
  onStoreChange();

  const watcher = vscode.workspace.createFileSystemWatcher('**/policies/*.{yaml,yml}');
  const onFile = (uri: vscode.Uri) => {
    const folder = store.getSourceFolder();
    if (folder && uri.toString().startsWith(vscode.Uri.joinPath(folder, 'policies').toString())) reload();
  };
  watcher.onDidChange(onFile);
  watcher.onDidCreate(onFile);
  watcher.onDidDelete(onFile);
  context.subscriptions.push(watcher);
}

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

      for (const entry of parsed.policies || []) {
        const policyId = entry.id || fileName.replace(/\.(yaml|yml)$/, '') + '-' + policies.length;
        const reason = unrunnableReason(entry);
        if (reason) skipped.push({ id: policyId, file: fileName, reason });

        policies.push({
          id: policyId,
          name: entry.name || fileName,
          description: entry.description || '',
          type: entry.type || 'post-flight',
          artifactType: entry.artifactType,
          severity: entry.severity || 'advisory',
          evaluate: async (ctx) => {
            if (!reason) {
              const patterns: string[] = Array.isArray(entry.regex) ? entry.regex : [entry.regex];
              const content = JSON.stringify(ctx.artifact || '');
              const matches = patterns.filter((r: string) => new RegExp(r, 'i').test(content));
              return matches.length ? matches.map((m: string) => `Matched forbidden pattern: "${m}"`) : null;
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

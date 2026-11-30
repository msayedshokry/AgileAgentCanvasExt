// ─── Validation configuration ───────────────────────────────────────────────
// Per-project choices that change what validation reports:
//   rules       — severity per rule (`error`, `warning` or `off`), from the
//                 setting `agileagentcanvas.validation.rules`
//   fileExists  — whether a path a story lists as changed is in the workspace;
//                 without it the file check is skipped
//
// The extension and the `aac` CLI each set the current config once (from VS
// Code settings, or from .vscode/settings.json), so every caller — Problems
// panel, canvas badges, LM tools, Done gate, git hook — reports the same.

import * as fs from 'fs';
import * as path from 'path';
import type { RuleSetting, ValidationRuleId } from './types';
import type { CommitInfo } from './code-links';

export interface ValidationConfig {
  rules?: Readonly<Partial<Record<ValidationRuleId, RuleSetting>>>;
  /** Does this workspace-relative (or absolute) path exist? */
  fileExists?: (filePath: string) => boolean;
  /** Recent git history: commits naming a story count their files as its code. */
  commits?: readonly CommitInfo[];
  /** The artifacts folder relative to the project (e.g. ".agileagentcanvas-context"): its files are not code. */
  artifactsDir?: string;
  /** Line coverage from lcov reports: project-relative file → lines found / hit (line-coverage.ts). */
  lineCoverage?: ReadonlyMap<string, { found: number; hit: number }>;
  /** `uncovered-story-code` flags done stories below this % (default 80). */
  coverageThreshold?: number;
}

const SETTINGS: ReadonlySet<string> = new Set<RuleSetting>(['error', 'warning', 'off']);

let current: ValidationConfig = {};

export function setValidationConfig(config: ValidationConfig): void {
  current = config;
}

export function getValidationConfig(): ValidationConfig {
  return current;
}

/**
 * Keep only entries with a known rule id and a valid severity. Unknown keys
 * are returned separately so callers can warn about typos.
 */
export function parseRuleSettings(raw: unknown, knownRules: readonly ValidationRuleId[]): {
  rules: Partial<Record<ValidationRuleId, RuleSetting>>;
  ignored: string[];
} {
  const rules: Partial<Record<ValidationRuleId, RuleSetting>> = {};
  const ignored: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { rules, ignored };
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if ((knownRules as readonly string[]).includes(key) && typeof value === 'string' && SETTINGS.has(value)) {
      rules[key as ValidationRuleId] = value as RuleSetting;
    } else {
      ignored.push(key);
    }
  }
  return { rules, ignored };
}

/**
 * The workspace-relative form of a path an artifact lists, or null when it
 * points outside the workspace (absolute, drive, UNC, or climbing out with
 * `..`). Backslashes count as separators, so a path written on Windows
 * resolves the same on a POSIX hook.
 */
export function workspaceRelative(filePath: string): string | null {
  const normalized = filePath.trim().replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
  const rel = path.posix.normalize(normalized);
  return rel === '..' || rel.startsWith('../') ? null : rel;
}

const FILE_CHECK_CACHE_MS = 5000;

/**
 * `fileExists` for a local workspace root. Paths outside the workspace count
 * as missing without touching the disk: artifact data is untrusted, and must
 * not probe other folders or open network (UNC) paths. Results are cached
 * briefly, since the canvas and Done gate validate often.
 */
export function fileExistsUnder(root: string, now: () => number = Date.now): (filePath: string) => boolean {
  const cache = new Map<string, { exists: boolean; at: number }>();
  return (filePath) => {
    const rel = workspaceRelative(filePath);
    if (rel === null) return false;
    const hit = cache.get(rel);
    if (hit && now() - hit.at < FILE_CHECK_CACHE_MS) return hit.exists;
    const exists = fs.existsSync(path.join(root, ...rel.split('/')));
    cache.set(rel, { exists, at: now() });
    return exists;
  };
}


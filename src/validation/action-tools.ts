// ─── Validation actions for agents (Copilot LM tools) ───────────────────────
//   agileagentcanvas_apply_fix              — apply a finding's safe fix
//   agileagentcanvas_import_test_results    — import JUnit XML reports
// The same fixes as the Problems-panel quick fixes and the same import as the
// "Import Test Results" command, so an agent can close a gap it found with
// agileagentcanvas_validate. Inputs come from an LLM: validate them here.

import * as vscode from 'vscode';
import * as path from 'path';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArchitectureDecision } from '../types';
import { validateProject } from './validate';
import { planFix } from './fix-plans';
import { createDraftTestCase, planDraftTest } from './draft-test-case';
import { buildProjectIndex } from './project-index';
import { currentHash } from './suspect-links';
import { workspaceRelative } from './config';
import { describeImport, importResults } from './test-results-import';
import type { ImportSummary } from './test-results-import';
import type { ToolFailure } from './tool-handlers';

export interface ApplyFixInput {
  ruleId?: unknown;
  artifactId?: unknown;
  /** For a broken reference or missing file: the id or path the finding names. */
  target?: unknown;
}

export type ApplyFixOutput = { ok: true; applied: string } | ToolFailure;

const fail = (reason: string, message: string): ToolFailure => ({ ok: false, reason, message });

export async function runApplyFixTool(store: ArtifactStore, input: ApplyFixInput): Promise<ApplyFixOutput> {
  const ruleId = typeof input.ruleId === 'string' ? input.ruleId : '';
  const artifactId = typeof input.artifactId === 'string' ? input.artifactId : '';
  const target = typeof input.target === 'string' && input.target ? input.target : undefined;
  if (!ruleId || !artifactId) return fail('missing_input', 'Provide ruleId and artifactId from a finding of agileagentcanvas_validate.');

  const findings = validateProject(store.getState()).findings
    .filter(f => f.ruleId === ruleId && f.artifactId === artifactId && (!target || f.ref?.target === target));
  if (!findings.length) return fail('not_found', `No current ${ruleId} finding on ${artifactId}${target ? ` for ${target}` : ''}. Run agileagentcanvas_validate again.`);
  if (findings.length > 1 && !target) {
    return fail('ambiguous', `${artifactId} has ${findings.length} ${ruleId} findings; pass target (one of: ${findings.map(f => f.ref?.target ?? '?').join(', ')}).`);
  }
  const ctx = {
    artifact: (id: string) => store.findArtifactById(id)?.artifact as Record<string, unknown> | undefined,
    decisions: () => (store.getState().architecture?.decisions ?? []) as ArchitectureDecision[],
    hashOf: (key: string) => currentHash(buildProjectIndex(store.getState()), key),
  };
  const draft = planDraftTest(findings[0], ctx);
  if (draft) {
    const id = await createDraftTestCase(store, draft);
    if (!id) return fail('in_progress', `A draft test case for ${draft.key} is being created already.`);
    return { ok: true, applied: `Created draft test case ${id} for ${draft.key}` };
  }
  const plan = planFix(findings[0], ctx);
  if (!plan) return fail('no_automatic_fix', `There is no safe automatic fix for ${ruleId}; follow the finding's hint instead.`);
  await store.updateArtifact(plan.storeType, plan.storeId, plan.update);
  return { ok: true, applied: plan.title };
}

export type ImportResultsOutput = ({ ok: true; summary: string } & ImportSummary) | ToolFailure;

/** Import JUnit XML reports named relative to the workspace root (never outside it). */
export async function runImportResultsTool(store: ArtifactStore, root: string | null, input: { paths?: unknown }): Promise<ImportResultsOutput> {
  if (!root) return fail('no_workspace', 'Open a workspace folder first.');
  const raw = Array.isArray(input.paths) ? input.paths.filter((p): p is string => typeof p === 'string') : [];
  if (!raw.length) return fail('missing_paths', 'Provide paths: JUnit XML report files relative to the workspace root, e.g. ["reports/junit.xml"].');
  const files: vscode.Uri[] = [];
  for (const p of raw) {
    const rel = workspaceRelative(p);
    if (!rel) return fail('outside_workspace', `${p} is not a path inside the workspace.`);
    files.push(vscode.Uri.file(path.join(root, ...rel.split('/'))));
  }
  try {
    const summary = await importResults(store, files, undefined, root);
    return { ok: true, summary: describeImport(summary), ...summary };
  } catch (err) {
    return fail('read_failed', `Could not read the reports: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ─── Quick fixes for validation findings (Problems panel / light bulb) ──────
//   dangling-reference      → remove the broken reference (epic, story, test
//                             case, decision, use case)
//   missing-code-file       → remove the entry from the story's changed files
//   status-order            → move the story back to the furthest allowed status
//   unverified-requirement  → create a draft test case for the requirement
// What each fix changes is planned in fix-plans.ts; all go through the
// ArtifactStore (harness checks, file sync), so the artifacts stay valid.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArchitectureDecision } from '../types';
import { errMsg } from '../utils/error';
import { validateProject } from './validate';
import { planFix, storeUpdate } from './fix-plans';
import type { FixContext } from './fix-plans';
import { openArtifactSource } from './artifact-files';
import type { OutputUriGetter } from './artifact-files';
import type { ValidationFinding } from './types';

export { removeReferenceChanges, storeUpdate } from './fix-plans';

const APPLY_COMMAND = 'agileagentcanvas.validation.applyFix';
const CREATE_TEST_COMMAND = 'agileagentcanvas.validation.createTestCase';

/** The Problems-panel text for a finding. */
export function diagnosticMessage(f: ValidationFinding): string {
  return `${f.artifactId}: ${f.message}. ${f.hint}`;
}

/** The finding a Problems-panel diagnostic was made from. */
export function findingForDiagnostic(findings: readonly ValidationFinding[], message: string): ValidationFinding | undefined {
  return findings.find(f => diagnosticMessage(f) === message);
}

/** The findings behind the Problems panel right now (the last refresh). */
export type FindingsGetter = () => readonly ValidationFinding[];

function fixContext(store: ArtifactStore): FixContext {
  return {
    artifact: (id) => store.findArtifactById(id)?.artifact as Record<string, unknown> | undefined,
    decisions: () => (store.getState().architecture?.decisions ?? []) as ArchitectureDecision[],
  };
}

class ValidationQuickFixes implements vscode.CodeActionProvider {
  constructor(private readonly store: ArtifactStore, private readonly shownFindings: FindingsGetter) {}

  provideCodeActions(_doc: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const ours = context.diagnostics.filter(d => d.source === 'aac');
    if (!ours.length) return [];
    const findings = this.shownFindings();
    const ctx = fixContext(this.store);
    return ours.flatMap(diagnostic => {
      const f = findingForDiagnostic(findings, diagnostic.message);
      if (!f) return [];
      if (f.ruleId === 'unverified-requirement') {
        return [action(`Create a draft test case for ${f.artifactId}`, diagnostic,
          { command: CREATE_TEST_COMMAND, title: 'Create test case', arguments: [f.artifactId] })];
      }
      const plan = planFix(f, ctx);
      return plan ? [action(plan.title, diagnostic, { command: APPLY_COMMAND, title: plan.title, arguments: [diagnostic.message] })] : [];
    });
  }
}

function action(title: string, diagnostic: vscode.Diagnostic, command: vscode.Command): vscode.CodeAction {
  const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  a.diagnostics = [diagnostic];
  a.command = command;
  return a;
}

/** Re-plan from the current project (the light bulb can be stale), then apply. */
async function applyFix(store: ArtifactStore, message: string): Promise<void> {
  const finding = findingForDiagnostic(validateProject(store.getState()).findings, message);
  const plan = finding ? planFix(finding, fixContext(store)) : null;
  if (!plan) {
    void vscode.window.showInformationMessage('Already fixed: that problem is no longer reported.');
    return;
  }
  await store.updateArtifact(plan.storeType, plan.storeId, plan.update);
}

/** Requirements a test case is being created for right now (a second click is ignored). */
const creating = new Set<string>();

async function createTestCase(store: ArtifactStore, outputUri: OutputUriGetter, requirementId: string): Promise<void> {
  if (creating.has(requirementId)) return;
  // The light bulb can be stale: only create when the requirement still has no test case.
  const stillUntested = validateProject(store.getState()).findings
    .some(f => f.ruleId === 'unverified-requirement' && f.artifactId === requirementId);
  if (!stillUntested) {
    void vscode.window.showInformationMessage(`${requirementId} already has a test case.`);
    return;
  }
  creating.add(requirementId);
  try {
    const requirement = store.findArtifactById(requirementId)?.artifact as { title?: unknown } | undefined;
    const title = typeof requirement?.title === 'string' && requirement.title ? requirement.title : requirementId;
    const tc = store.createTestCase();
    try {
      await store.updateArtifact('test-case', tc.id,
        storeUpdate('test-case', { title: `Verify ${title}`, status: 'draft', relatedRequirements: [requirementId] }));
    } catch (err) {
      await store.deleteArtifact('test-case', tc.id).catch(() => undefined); // don't leave an empty test case behind
      throw err;
    }
    const choice = await vscode.window.showInformationMessage(`Created draft test case ${tc.id} for ${requirementId}.`, 'Open');
    if (choice === 'Open') await openArtifactSource(outputUri, tc.id);
  } finally {
    creating.delete(requirementId);
  }
}

export function registerQuickFixes(
  context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter, shownFindings: FindingsGetter,
): void {
  const run = (label: string, fn: () => Promise<void>) => fn().catch((err: unknown) => {
    void vscode.window.showErrorMessage(`${label}: ${errMsg(err)}`);
  });
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider([{ language: 'json' }, { language: 'jsonc' }], new ValidationQuickFixes(store, shownFindings), {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
    vscode.commands.registerCommand(APPLY_COMMAND, (message: unknown) =>
      run('Could not apply the fix', () => applyFix(store, String(message ?? '')))),
    vscode.commands.registerCommand(CREATE_TEST_COMMAND, (requirementId: string) =>
      run('Could not create the test case', () => createTestCase(store, outputUri, requirementId))),
  );
}

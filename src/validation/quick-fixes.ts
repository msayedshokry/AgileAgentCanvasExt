// ─── Quick fixes for validation findings (Problems panel / light bulb) ──────
//   dangling-reference      → remove the broken reference (epic, story, test
//                             case, decision, use case)
//   missing-code-file       → remove the entry from the story's changed files
//   status-order            → move the story back to the furthest allowed status
//   unverified-requirement  → create a draft test case for the requirement
//   untested-acceptance-criterion → create a draft test case for the criterion
//   suspect-link            → confirm the test or story still fits the changed text
//   flaky-test-case         → quarantine the test; quarantined-test-case → release it
// What each fix changes is planned in fix-plans.ts; all go through the
// ArtifactStore (harness checks, file sync), so the artifacts stay valid.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArchitectureDecision } from '../types';
import { errMsg } from '../utils/error';
import { validateProject } from './validate';
import { planFix } from './fix-plans';
import { createDraftTestCase, planDraftTest } from './draft-test-case';
import { buildProjectIndex } from './project-index';
import { currentHash } from './suspect-links';
import type { FixContext } from './fix-plans';
import { openArtifact } from './artifact-files';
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

export function fixContext(store: ArtifactStore): FixContext {
  return {
    artifact: (id) => store.findArtifactById(id)?.artifact as Record<string, unknown> | undefined,
    decisions: () => (store.getState().architecture?.decisions ?? []) as ArchitectureDecision[],
    hashOf: (key) => currentHash(buildProjectIndex(store.getState()), key),
  };
}

/** The fix a canvas card can offer for a finding (thread view), or null. */
export function planCardFix(f: ValidationFinding, ctx: FixContext): { kind: 'fix' | 'draft-test'; title: string } | null {
  const draft = planDraftTest(f, ctx);
  if (draft) return { kind: 'draft-test', title: draft.title };
  const plan = planFix(f, ctx);
  return plan ? { kind: 'fix', title: plan.title } : null;
}

/**
 * A fix clicked in the thread view: find the card's finding by its message in
 * the current project and run it the way the light bulb does (which re-plans
 * and says "Already fixed" when it no longer applies).
 */
export async function applyCardFix(store: ArtifactStore, cardId: unknown, message: unknown, kind: unknown): Promise<void> {
  if (typeof cardId !== 'string' || typeof message !== 'string') return;
  const finding = validateProject(store.getState()).findings.find(f => f.artifactId === cardId && f.message === message);
  if (!finding) {
    void vscode.window.showInformationMessage('Already fixed: that problem is no longer reported.');
    return;
  }
  const command = kind === 'draft-test' ? CREATE_TEST_COMMAND : APPLY_COMMAND;
  await vscode.commands.executeCommand(command, diagnosticMessage(finding));
}

/** Coverage problems the traceability matrix shows, and the filter that shows them. */
const TRACEABILITY_RULES: Readonly<Record<string, 'gaps' | 'failing'>> = {
  'unverified-requirement': 'gaps',
  'unimplemented-requirement': 'gaps',
  'unproven-requirement': 'failing',
  'failing-test-case': 'failing',
};

/** For a coverage problem, the traceability filter that lists it with the others like it. */
export function traceabilityFilterFor(ruleId: string): 'gaps' | 'failing' | undefined {
  return TRACEABILITY_RULES[ruleId];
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
      // Coverage problems also open the matrix, where every requirement's gaps sit side by side.
      const filter = traceabilityFilterFor(f.ruleId);
      const trace = filter
        ? [action(`Show ${filter === 'gaps' ? 'coverage gaps' : 'failing requirements'} in the traceability matrix`, diagnostic,
          { command: 'agileagentcanvas.showTraceability', title: 'Show Traceability', arguments: [{ filter }] })]
        : [];
      const draft = planDraftTest(f, ctx);
      if (draft) {
        return [action(draft.title, diagnostic, { command: CREATE_TEST_COMMAND, title: 'Create test case', arguments: [diagnostic.message] }), ...trace];
      }
      const plan = planFix(f, ctx);
      return [...(plan ? [action(plan.title, diagnostic, { command: APPLY_COMMAND, title: plan.title, arguments: [diagnostic.message] })] : []), ...trace];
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

async function createTestCase(store: ArtifactStore, outputUri: OutputUriGetter, message: string): Promise<void> {
  // The light bulb can be stale: only create while the finding is still reported.
  const finding = findingForDiagnostic(validateProject(store.getState()).findings, message);
  const plan = finding ? planDraftTest(finding, fixContext(store)) : null;
  if (!plan) {
    void vscode.window.showInformationMessage('Already fixed: that problem is no longer reported.');
    return;
  }
  const id = await createDraftTestCase(store, plan);
  if (!id) return; // a second click while the first is still creating it
  const choice = await vscode.window.showInformationMessage(`Created draft test case ${id} for ${plan.key}.`, 'Open');
  if (choice === 'Open') await openArtifact(outputUri, id);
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
    vscode.commands.registerCommand(CREATE_TEST_COMMAND, (message: unknown) =>
      run('Could not create the test case', () => createTestCase(store, outputUri, String(message ?? '')))),
  );
}

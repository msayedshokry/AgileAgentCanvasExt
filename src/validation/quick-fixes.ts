// ─── Quick fixes for validation findings (Problems panel / light bulb) ──────
//   dangling-reference      → "Remove the reference to X from Y"
//   unverified-requirement  → "Create a draft test case for FR-x"
// Both go through the ArtifactStore (harness checks, file sync) rather than
// editing JSON text, so the artifact stays valid.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { blockerId } from '../harness/relational-guards';
import { errMsg } from '../utils/error';
import { stringList } from './project-index';
import { validateProject } from './validate';
import { openArtifactSource } from './artifact-files';
import type { OutputUriGetter } from './artifact-files';
import type { ArtifactKind, ValidationFinding } from './types';

const REMOVE_COMMAND = 'agileagentcanvas.validation.removeReference';
const CREATE_TEST_COMMAND = 'agileagentcanvas.validation.createTestCase';
const EPIC_REQUIREMENT_FIELDS = ['functionalRequirements', 'nonFunctionalRequirements', 'additionalRequirements'] as const;

/**
 * The changes that drop `target` from `field` of an artifact, or null when
 * that field cannot be fixed this way (scalar links, decisions).
 */
export function removeReferenceChanges(
  kind: ArtifactKind, artifact: Readonly<Record<string, unknown>>, field: string, target: string,
): Record<string, unknown> | null {
  const without = (value: unknown) => (Array.isArray(value) ? value.filter(v => v !== target) : value);
  if (kind === 'epic' && field === 'requirements') {
    const changes: Record<string, unknown> = {};
    for (const key of EPIC_REQUIREMENT_FIELDS) {
      if (stringList(artifact[key]).includes(target)) changes[key] = without(artifact[key]);
    }
    return Object.keys(changes).length ? changes : null;
  }
  if ((kind === 'story' && field === 'requirementRefs') || (kind === 'test-case' && field === 'relatedRequirements')) {
    return stringList(artifact[field]).includes(target) ? { [field]: without(artifact[field]) } : null;
  }
  if (kind === 'story' && field === 'dependencies.blockedBy') {
    const deps = (artifact.dependencies ?? {}) as Record<string, unknown>;
    const blockedBy = Array.isArray(deps.blockedBy) ? deps.blockedBy : [];
    const kept = blockedBy.filter(ref => blockerId(ref) !== target);
    return kept.length === blockedBy.length ? null : { dependencies: { ...deps, blockedBy: kept } };
  }
  return null;
}

/**
 * The ArtifactStore update for `changes`: the test-case reducer only applies
 * title, status and `metadata`, so other test-case fields go in metadata.
 */
export function storeUpdate(kind: ArtifactKind, changes: Record<string, unknown>): Record<string, unknown> {
  if (kind !== 'test-case') return changes;
  const { title, status, ...rest } = changes;
  return { ...(title !== undefined ? { title } : {}), ...(status !== undefined ? { status } : {}), metadata: rest };
}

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

class ValidationQuickFixes implements vscode.CodeActionProvider {
  constructor(private readonly store: ArtifactStore, private readonly shownFindings: FindingsGetter) {}

  provideCodeActions(_doc: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const ours = context.diagnostics.filter(d => d.source === 'aac');
    if (!ours.length) return [];
    const findings = this.shownFindings();
    return ours.flatMap(diagnostic => {
      const f = findingForDiagnostic(findings, diagnostic.message);
      return f ? this.actionsFor(f, diagnostic) : [];
    });
  }

  private actionsFor(f: ValidationFinding, diagnostic: vscode.Diagnostic): vscode.CodeAction[] {
    if (f.ruleId === 'dangling-reference' && f.ref) {
      const artifact = (this.store.findArtifactById(f.artifactId)?.artifact ?? {}) as Record<string, unknown>;
      if (!removeReferenceChanges(f.artifactType, artifact, f.ref.field, f.ref.target)) return [];
      return [action(`Remove the reference to ${f.ref.target} from ${f.artifactId}`, diagnostic,
        { command: REMOVE_COMMAND, title: 'Remove reference', arguments: [f.artifactType, f.artifactId, f.ref.field, f.ref.target] })];
    }
    if (f.ruleId === 'unverified-requirement') {
      return [action(`Create a draft test case for ${f.artifactId}`, diagnostic,
        { command: CREATE_TEST_COMMAND, title: 'Create test case', arguments: [f.artifactId] })];
    }
    return [];
  }
}

function action(title: string, diagnostic: vscode.Diagnostic, command: vscode.Command): vscode.CodeAction {
  const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  a.diagnostics = [diagnostic];
  a.command = command;
  return a;
}

async function removeReference(store: ArtifactStore, kind: ArtifactKind, id: string, field: string, target: string): Promise<void> {
  const artifact = (store.findArtifactById(id)?.artifact ?? {}) as Record<string, unknown>;
  const changes = removeReferenceChanges(kind, artifact, field, target);
  if (!changes) {
    void vscode.window.showInformationMessage(`${id} no longer refers to ${target}.`);
    return;
  }
  await store.updateArtifact(kind, id, storeUpdate(kind, changes));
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
    await announceCreated(outputUri, tc.id, requirementId);
  } finally {
    creating.delete(requirementId);
  }
}

async function announceCreated(outputUri: OutputUriGetter, testCaseId: string, requirementId: string): Promise<void> {
  const choice = await vscode.window.showInformationMessage(`Created draft test case ${testCaseId} for ${requirementId}.`, 'Open');
  if (choice === 'Open') await openArtifactSource(outputUri, testCaseId);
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
    vscode.commands.registerCommand(REMOVE_COMMAND, (kind: ArtifactKind, id: string, field: string, target: string) =>
      run('Could not remove the reference', () => removeReference(store, kind, id, field, target))),
    vscode.commands.registerCommand(CREATE_TEST_COMMAND, (requirementId: string) =>
      run('Could not create the test case', () => createTestCase(store, outputUri, requirementId))),
  );
}

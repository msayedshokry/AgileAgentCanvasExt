// ─── Record Test Run (manual testing) ───────────────────────────────────────
// A person runs a test case by hand and records the outcome: passed or failed,
// who ran it, a note, and evidence (paths or URLs). It is saved exactly like
// an imported result (status, lastRunAt, runHistory, verifiedAgainst on a
// pass), so stale, flaky and suspect checks treat it the same. The command can
// be started from the palette, the canvas test chip, or with a test case id.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArtifactChanges } from '../types';
import { errMsg } from '../utils/error';
import { buildProjectIndex } from './project-index';
import { storeUpdate } from './fix-plans';
import { resultChanges } from './test-results';
import { passHashes } from './suspect-links';
import { signerName } from './sign-off-command';
import { localProjectFolder } from './vscode-config';
import type { OutputUriGetter } from './artifact-files';

export const RECORD_RUN_COMMAND = 'agileagentcanvas.recordTestRun';
const MAX_NOTE = 2000;
const MAX_EVIDENCE = 10;

export interface ManualRun {
  status: 'passed' | 'failed';
  by: string;
  note?: string;
  evidence?: string[];
}

/** "a.png, https://x/y" → trimmed, non-empty, capped. */
export function parseEvidence(text: string | undefined): string[] {
  return (text ?? '').split(/[,\n]/).map(s => s.trim()).filter(Boolean).slice(0, MAX_EVIDENCE);
}

/** The store update a manual run makes on a test case (null when it is not one). */
export function manualRunChanges(store: Pick<ArtifactStore, 'getState'>, id: string, run: ManualRun, at: Date): Record<string, unknown> | null {
  const index = buildProjectIndex(store.getState());
  const tc = index.testCases.get(id);
  if (!tc) return null;
  const note = run.note?.trim().slice(0, MAX_NOTE);
  const details = { manual: true, by: run.by, ...(note ? { note } : {}), ...(run.evidence?.length ? { evidence: run.evidence } : {}) };
  return storeUpdate('test-case', resultChanges(tc, run.status, at.toISOString(), passHashes(index, tc), details));
}

async function recordRun(store: ArtifactStore, outputUri: OutputUriGetter, preset?: unknown): Promise<void> {
  const index = buildProjectIndex(store.getState());
  let id = typeof preset === 'string' && index.testCases.has(preset) ? preset : undefined;
  if (!id) {
    const pick = await vscode.window.showQuickPick([...index.testCases.values()].map(tc => ({
      label: tc.id, description: String(tc.title ?? ''), detail: `Last result: ${tc.status ?? 'none'}${typeof tc.lastRunAt === 'string' ? ` (${tc.lastRunAt.slice(0, 10)})` : ''}`,
    })), { title: 'Record a test run', placeHolder: 'Which test case did you run?', matchOnDescription: true });
    id = pick?.label;
  }
  if (!id) return;
  const outcome = await vscode.window.showQuickPick(
    [{ label: '$(pass) Passed', status: 'passed' as const }, { label: '$(error) Failed', status: 'failed' as const }],
    { title: `Record a run of ${id}`, placeHolder: 'What happened?' },
  );
  if (!outcome) return;
  const note = await vscode.window.showInputBox({ title: `Record a run of ${id}`, prompt: 'Note (optional): what you did or saw', ignoreFocusOut: true });
  if (note === undefined) return;
  const evidence = await vscode.window.showInputBox({ title: `Record a run of ${id}`, prompt: 'Evidence (optional): file paths or URLs, comma-separated', ignoreFocusOut: true });
  if (evidence === undefined) return;
  const changes = manualRunChanges(store, id, {
    status: outcome.status, by: signerName(localProjectFolder(outputUri())), note, evidence: parseEvidence(evidence),
  }, new Date());
  if (!changes) { void vscode.window.showWarningMessage(`${id} is not a test case of this project.`); return; }
  await store.updateArtifact('test-case', id, changes as ArtifactChanges);
  void vscode.window.showInformationMessage(`Recorded: ${id} ${outcome.status}.`);
}

export function registerManualRuns(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  context.subscriptions.push(vscode.commands.registerCommand(RECORD_RUN_COMMAND, (id?: unknown) =>
    recordRun(store, outputUri, id).catch((err: unknown) => { void vscode.window.showErrorMessage(`Could not record the run: ${errMsg(err)}`); })));
}

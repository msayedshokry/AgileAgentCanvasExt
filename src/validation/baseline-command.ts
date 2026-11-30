// ─── Create Baseline / Compare with Baseline (VS Code) ──────────────────────
// Baselines are files in <artifacts>/baselines/ (baseline.ts). Compare opens
// the differences as Markdown: against now, or against another baseline.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { errMsg } from '../utils/error';
import { buildProjectIndex } from './project-index';
import { getValidationConfig } from './config';
import { BASELINE_DIR, BASELINE_NAME, diffBaselines, diffMarkdown, readBaseline, takeBaseline } from './baseline';
import type { Baseline } from './baseline';
import type { OutputUriGetter } from './artifact-files';
import { markOwnWrite } from '../state/own-writes';

const NOW = '(now)';

async function listBaselines(folder: vscode.Uri): Promise<Baseline[]> {
  const dir = vscode.Uri.joinPath(folder, BASELINE_DIR);
  let entries: [string, vscode.FileType][] = [];
  try { entries = await vscode.workspace.fs.readDirectory(dir); } catch { return []; }
  const out: Baseline[] = [];
  for (const [name] of entries.filter(([n, t]) => t === vscode.FileType.File && n.endsWith('.json'))) {
    const b = readBaseline(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(dir, name))).toString('utf8'));
    if (b) out.push(b);
  }
  return out.sort((a, b) => b.metadata.createdAt.localeCompare(a.metadata.createdAt));
}

async function createBaseline(store: ArtifactStore, outputUri: OutputUriGetter): Promise<void> {
  const folder = outputUri();
  if (!folder) { void vscode.window.showWarningMessage('Open a project first.'); return; }
  const name = await vscode.window.showInputBox({
    title: 'Create Baseline', prompt: 'Name, e.g. the release: v1.2', ignoreFocusOut: true,
    validateInput: v => (BASELINE_NAME.test(v.trim()) ? undefined : 'Letters, digits, dot, dash or underscore (up to 60)'),
  });
  if (!name) return;
  const file = vscode.Uri.joinPath(folder, BASELINE_DIR, `${name.trim()}.json`);
  try {
    await vscode.workspace.fs.stat(file);
    const ok = await vscode.window.showWarningMessage(`Baseline ${name} exists. Replace it?`, { modal: true }, 'Replace');
    if (ok !== 'Replace') return;
  } catch { /* new */ }
  const baseline = takeBaseline(buildProjectIndex(store.getState()), name.trim(), new Date(), getValidationConfig());
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(folder, BASELINE_DIR));
  await vscode.workspace.fs.writeFile(file, Buffer.from(JSON.stringify(baseline, null, 2) + '\n', 'utf8'));
  if (file.scheme === 'file') markOwnWrite(file.fsPath); // not an outside change: no project reload
  void vscode.window.showInformationMessage(`Baseline ${name} saved: ${Object.keys(baseline.snapshot.requirements).length} requirements, ${Object.keys(baseline.snapshot.tests).length} test cases.`);
}

async function compareBaseline(store: ArtifactStore, outputUri: OutputUriGetter): Promise<void> {
  const folder = outputUri();
  if (!folder) { void vscode.window.showWarningMessage('Open a project first.'); return; }
  const baselines = await listBaselines(folder);
  if (!baselines.length) { void vscode.window.showInformationMessage('No baselines yet: run Create Baseline first.'); return; }
  const item = (b: Baseline) => ({ label: b.metadata.name, description: b.metadata.createdAt.slice(0, 10), b });
  const from = await vscode.window.showQuickPick(baselines.map(item), { title: 'Compare: from which baseline?' });
  if (!from) return;
  const to = await vscode.window.showQuickPick([{ label: NOW, description: 'the project as it is', b: undefined }, ...baselines.filter(b => b !== from.b).map(item)],
    { title: `Compare ${from.label} with…` });
  if (!to) return;
  const target = to.b ?? takeBaseline(buildProjectIndex(store.getState()), NOW, new Date(), getValidationConfig());
  const md = diffMarkdown(diffBaselines(from.b.snapshot, target.snapshot), from.label, to.label);
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'markdown', content: md }), { preview: false });
}

export function registerBaselines(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  const run = (label: string, fn: () => Promise<void>) => fn().catch((err: unknown) => { void vscode.window.showErrorMessage(`${label}: ${errMsg(err)}`); });
  context.subscriptions.push(
    vscode.commands.registerCommand('agileagentcanvas.createBaseline', () => run('Could not create the baseline', () => createBaseline(store, outputUri))),
    vscode.commands.registerCommand('agileagentcanvas.compareBaseline', () => run('Could not compare', () => compareBaseline(store, outputUri))),
  );
}

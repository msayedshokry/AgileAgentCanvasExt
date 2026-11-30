// ─── Sign Off / Export Audit Trail (VS Code) ────────────────────────────────
// Sign Off records who approved a requirement or story, when, and its text
// then (sign-off.ts). The name is the workspace's git user.name, else the OS
// user. Export Audit Trail writes audit-trail.md into the artifacts folder.

import * as vscode from 'vscode';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArtifactChanges } from '../types';
import { errMsg } from '../utils/error';
import { buildProjectIndex } from './project-index';
import { addSignOff, auditMarkdown, readArtifactGitLog, readSignOffs, signOffHash, signOffRows, sortAudit } from './sign-off';
import { localProjectFolder } from './vscode-config';
import type { OutputUriGetter } from './artifact-files';

/** The person at the keyboard: git user.name in the workspace, else the OS user. */
export function signerName(root: string | null): string {
  try {
    const name = execFileSync('git', [...(root ? ['-C', root] : []), 'config', 'user.name'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim();
    if (name) return name;
  } catch { /* not a git repo, or no name set */ }
  return os.userInfo().username;
}

type Requirements = { functional?: Array<Record<string, unknown>>; nonFunctional?: Array<Record<string, unknown>>; additional?: Array<Record<string, unknown>> };

/** Save a sign-off on a requirement (any category) or a story. */
export async function signOff(store: ArtifactStore, id: string, by: string, now: Date = new Date()): Promise<boolean> {
  const index = buildProjectIndex(store.getState());
  const hash = signOffHash(index, id);
  if (!hash) return false;
  const entry = { by, at: now.toISOString(), hash };
  const story = index.stories.get(id)?.story as { signOffs?: unknown } | undefined;
  if (story) {
    await store.updateArtifact('story', id, { signOffs: addSignOff(story.signOffs, entry) } as ArtifactChanges);
    return true;
  }
  const reqs = (store.getState().requirements ?? {}) as Requirements;
  for (const category of ['functional', 'nonFunctional', 'additional'] as const) {
    const list = reqs[category] ?? [];
    const at = list.findIndex(r => r.id === id);
    if (at < 0) continue;
    const signOffs = addSignOff(list[at].signOffs, entry);
    // The single-requirement update only covers functional ones; the others go through the bulk update.
    if (category === 'functional') await store.updateArtifact('requirement', id, { metadata: { signOffs } } as ArtifactChanges);
    else await store.updateArtifact('requirements', id, { [category]: list.map((r, i) => (i === at ? { ...r, signOffs } : r)) } as ArtifactChanges);
    return true;
  }
  return false;
}

async function pickAndSignOff(store: ArtifactStore, outputUri: OutputUriGetter, preset?: unknown): Promise<void> {
  const index = buildProjectIndex(store.getState());
  const last = (raw: unknown) => readSignOffs(raw).at(-1);
  const items = [
    ...[...index.requirements.values()].map(r => ({ id: r.id, title: String((r.data as { title?: unknown }).title ?? ''), signed: last((r.data as { signOffs?: unknown }).signOffs) })),
    ...[...index.stories].map(([id, { story }]) => ({ id, title: String(story.title ?? ''), signed: last((story as { signOffs?: unknown }).signOffs) })),
  ];
  let id = typeof preset === 'string' && signOffHash(index, preset) ? preset : undefined;
  if (!id) {
    const pick = await vscode.window.showQuickPick(items.map(i => ({
      label: i.id, description: i.title,
      detail: i.signed ? `Signed off by ${i.signed.by} on ${i.signed.at.slice(0, 10)}${i.signed.hash === signOffHash(index, i.id) ? '' : ' — changed since'}` : 'Not signed off',
    })), { title: 'Sign off a requirement or story', matchOnDescription: true });
    id = pick?.label;
  }
  if (!id) return;
  const by = signerName(localProjectFolder(outputUri()));
  if (preset !== undefined) {
    // From a card chip or button: one click must not record an approval by itself.
    const last = items.find(i => i.id === id)?.signed;
    const changed = last && last.hash !== signOffHash(index, id);
    const ok = await vscode.window.showWarningMessage(
      `Sign off ${id} as ${by}?`,
      { modal: true, detail: changed ? `It changed since ${last.by} signed it off on ${last.at.slice(0, 10)}. Signing off approves the current text.` : 'This records your approval of its current text.' },
      'Sign off',
    );
    if (ok !== 'Sign off') return;
  }
  if (await signOff(store, id, by)) void vscode.window.showInformationMessage(`${id} signed off by ${by}.`);
  else void vscode.window.showWarningMessage(`${id} is not a requirement or story of this project.`);
}

async function exportAudit(store: ArtifactStore, outputUri: OutputUriGetter): Promise<void> {
  const folder = outputUri();
  if (!folder) { void vscode.window.showWarningMessage('Open a project first.'); return; }
  const root = localProjectFolder(folder);
  const rows = sortAudit([
    ...signOffRows(buildProjectIndex(store.getState())),
    ...(root ? readArtifactGitLog(root, path.relative(root, folder.fsPath) || '.') : []),
  ]);
  const file = vscode.Uri.joinPath(folder, 'audit-trail.md');
  await vscode.workspace.fs.writeFile(file, Buffer.from(auditMarkdown(rows), 'utf8'));
  await vscode.window.showTextDocument(file, { preview: false });
}

export function registerSignOff(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  const run = (label: string, fn: () => Promise<void>) => fn().catch((err: unknown) => { void vscode.window.showErrorMessage(`${label}: ${errMsg(err)}`); });
  context.subscriptions.push(
    vscode.commands.registerCommand('agileagentcanvas.signOff', (id?: unknown) => run('Could not sign off', () => pickAndSignOff(store, outputUri, id))),
    vscode.commands.registerCommand('agileagentcanvas.exportAuditTrail', () => run('Could not export the audit trail', () => exportAudit(store, outputUri))),
  );
}

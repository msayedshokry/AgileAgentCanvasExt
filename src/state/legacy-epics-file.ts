// ─── Retire the epics file the project was loaded from ──────────────────────
// Projects written before the one-file-per-story layout keep all epics (and
// inline stories) in one file, often planning/epics.json. The first save
// writes the new layout (root epics.json + epics/epic-N/…) but used to leave
// the old file in place, still holding the old data, and it was read again on
// the next load. Once the new manifest is written, the old file is renamed to
// `<name>.pre-migration.bak` — the backup name the migrator already uses.

import * as vscode from 'vscode';
import * as path from 'path';

/** True when `previous` is a different file inside the output folder than the new manifest. */
export function isLegacyEpicsFile(previous: string | undefined, manifest: string, outputFolder: string): boolean {
  if (!previous) return false;
  const norm = (p: string) => path.resolve(p).toLowerCase();
  if (norm(previous) === norm(manifest)) return false;
  const rel = path.relative(path.resolve(outputFolder), path.resolve(previous));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try { await vscode.workspace.fs.stat(uri); return true; } catch { return false; }
}

/** Rename the old epics file out of the way; returns the backup path, or null when nothing was done. */
export async function retireLegacyEpicsFile(previous: vscode.Uri | undefined, manifest: vscode.Uri, outputFolder: vscode.Uri): Promise<string | null> {
  if (!previous || !isLegacyEpicsFile(previous.fsPath, manifest.fsPath, outputFolder.fsPath)) return null;
  if (!(await exists(previous))) return null;
  let backup = vscode.Uri.file(`${previous.fsPath}.pre-migration.bak`);
  if (await exists(backup)) backup = vscode.Uri.file(`${previous.fsPath}.${Date.now()}.pre-migration.bak`);
  await vscode.workspace.fs.rename(previous, backup, { overwrite: false });
  return backup.fsPath;
}

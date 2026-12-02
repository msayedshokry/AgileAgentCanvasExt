// ─── Artifact JSON files on disk ────────────────────────────────────────────
// Reads the output folder's JSON files and opens the file and line where an
// artifact id is written. Shared by the Problems panel and the Next Up view.

import * as vscode from 'vscode';
import * as path from 'path';
import { locateArtifactIds } from './locate';
import type { FileText } from './locate';

export type OutputUriGetter = () => vscode.Uri | null;

/** Folders searched first when an id appears in several files. */
const PREFERRED_FOLDERS = ['solutioning', 'planning', 'testing'];

/** Files read at once: each read is a round trip to VS Code's file service. */
const READ_CONCURRENCY = 32;

export async function readJsonFiles(root: vscode.Uri): Promise<FileText[]> {
  const files: vscode.Uri[] = [];
  const walk = async (dir: vscode.Uri): Promise<void> => {
    let entries: [string, vscode.FileType][];
    try { entries = await vscode.workspace.fs.readDirectory(dir); } catch { return; }
    for (const [name, type] of entries) {
      const child = vscode.Uri.joinPath(dir, name);
      if (type === vscode.FileType.Directory && !name.startsWith('.') && name !== 'backups') await walk(child);
      else if (type === vscode.FileType.File && name.endsWith('.json')) files.push(child);
    }
  };
  await walk(root);
  // Read concurrently (one at a time took ~8 ms per file: seconds on every refresh of a large project).
  const out: FileText[] = [];
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const uri = files[next++];
      try { out.push({ path: uri.fsPath, text: Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8') }); }
      catch { /* gone meanwhile: nothing to place */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, files.length) }, worker));
  const rank = (p: string) => {
    const rel = path.relative(root.fsPath, p).split(path.sep)[0];
    const i = PREFERRED_FOLDERS.indexOf(rel);
    return i < 0 ? PREFERRED_FOLDERS.length : i;
  };
  return out.sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
}

/** Opens a card's form on the canvas (extension.ts); false when the canvas has no card for the id. */
export const OPEN_ARTIFACT_DETAIL_COMMAND = 'agileagentcanvas.openArtifactDetail';

/**
 * Open an artifact the way a person reads it: its form on the canvas, and
 * only when the canvas has no card for it, the JSON file that defines it.
 */
export async function openArtifact(outputUri: OutputUriGetter, id: string): Promise<boolean> {
  try {
    if (await vscode.commands.executeCommand<boolean>(OPEN_ARTIFACT_DETAIL_COMMAND, id)) return true;
  } catch {
    // The command is not registered (a test host, or before activation ends): the file still opens.
  }
  return openArtifactSource(outputUri, id);
}

/** Open the JSON file that defines `id`, at its line. False when it is not found. */
export async function openArtifactSource(outputUri: OutputUriGetter, id: string): Promise<boolean> {
  const root = outputUri();
  if (!root) return false;
  const loc = locateArtifactIds(await readJsonFiles(root), [id]).get(id);
  if (!loc) return false;
  const position = new vscode.Position(loc.line, loc.column);
  await vscode.window.showTextDocument(vscode.Uri.file(loc.path), { selection: new vscode.Range(position, position) });
  return true;
}

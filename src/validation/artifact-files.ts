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

export async function readJsonFiles(root: vscode.Uri): Promise<FileText[]> {
  const out: FileText[] = [];
  const walk = async (dir: vscode.Uri): Promise<void> => {
    let entries: [string, vscode.FileType][];
    try { entries = await vscode.workspace.fs.readDirectory(dir); } catch { return; }
    for (const [name, type] of entries) {
      const child = vscode.Uri.joinPath(dir, name);
      if (type === vscode.FileType.Directory && !name.startsWith('.') && name !== 'backups') await walk(child);
      else if (type === vscode.FileType.File && name.endsWith('.json')) {
        const bytes = await vscode.workspace.fs.readFile(child);
        out.push({ path: child.fsPath, text: Buffer.from(bytes).toString('utf8') });
      }
    }
  };
  await walk(root);
  const rank = (p: string) => {
    const rel = path.relative(root.fsPath, p).split(path.sep)[0];
    const i = PREFERRED_FOLDERS.indexOf(rel);
    return i < 0 ? PREFERRED_FOLDERS.length : i;
  };
  return out.sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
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

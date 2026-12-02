// ─── vscode module backed by the real file system ───────────────────────────
// For tests that load and save a whole project folder through ArtifactStore:
//   vi.mock('vscode', async () => (await import('../test/real-fs-vscode')).realFsVscode());

import * as nodeFs from 'fs/promises';
import * as nodePath from 'path';

/* eslint-disable @typescript-eslint/no-explicit-any -- a structural stand-in for the vscode API */
export function realFsVscode(): Record<string, unknown> {
  const makeUri = (p: string): any => {
    const fsPath = nodePath.resolve(p);
    const posix = fsPath.split(nodePath.sep).join('/');
    return {
      fsPath, scheme: 'file', path: posix.startsWith('/') ? posix : `/${posix}`,
      with: ({ path: next }: { path: string }) => makeUri(next.replace(/^\/([A-Za-z]:)/, '$1')),
      toString: () => `file://${posix}`,
    };
  };
  const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 };
  const noop = { dispose: () => {} };
  const configuration = { get: (_k: string, d?: unknown) => d, update: async () => {}, has: () => false, inspect: () => undefined };
  return {
    FileType,
    Uri: {
      file: makeUri,
      joinPath: (base: any, ...parts: string[]) => makeUri(nodePath.join(base.fsPath, ...parts)),
    },
    workspace: {
      getConfiguration: () => configuration,
      workspaceFolders: undefined,
      onDidChangeConfiguration: () => noop,
      createFileSystemWatcher: () => ({ onDidCreate: () => noop, onDidChange: () => noop, onDidDelete: () => noop, dispose: () => {} }),
      fs: {
        readFile: async (u: any) => new Uint8Array(await nodeFs.readFile(u.fsPath)),
        writeFile: async (u: any, b: Uint8Array) => nodeFs.writeFile(u.fsPath, b),
        createDirectory: async (u: any) => { await nodeFs.mkdir(u.fsPath, { recursive: true }); },
        delete: async (u: any) => nodeFs.rm(u.fsPath, { recursive: true, force: true }),
        rename: async (from: any, to: any) => nodeFs.rename(from.fsPath, to.fsPath),
        copy: async (from: any, to: any) => nodeFs.cp(from.fsPath, to.fsPath, { recursive: true }),
        stat: async (u: any) => { const s = await nodeFs.stat(u.fsPath); return { type: s.isDirectory() ? 2 : 1, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs }; },
        readDirectory: async (u: any) => (await nodeFs.readdir(u.fsPath, { withFileTypes: true }))
          .map((d) => [d.name, d.isDirectory() ? FileType.Directory : FileType.File]),
      },
    },
    window: {
      showInformationMessage: async () => undefined, showWarningMessage: async () => undefined, showErrorMessage: async () => undefined,
      createOutputChannel: () => ({ appendLine: () => {}, append: () => {}, clear: () => {}, show: () => {}, dispose: () => {} }),
    },
    commands: { registerCommand: () => noop, executeCommand: async () => undefined },
    EventEmitter: class { private l: Array<(e: unknown) => void> = []; event = (f: (e: unknown) => void) => { this.l.push(f); return noop; }; fire = (e: unknown) => this.l.forEach((f) => f(e)); dispose = () => { this.l = []; }; },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  };
}

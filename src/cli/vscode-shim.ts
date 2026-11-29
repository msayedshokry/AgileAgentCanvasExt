// ─── Node stand-in for the `vscode` module ──────────────────────────────────
// Lets the extension's ArtifactStore load a project outside VS Code (the
// `aac` CLI, git hooks, tests). Only what loading needs is real:
// `workspace.fs` reads and writes the actual file system; configuration
// returns defaults plus anything set through `setShimSettings`. Everything
// interactive is a no-op that resolves to "no answer".
//
// The CLI bundle aliases `vscode` to this file (see esbuild.mjs).

import * as fs from 'fs';
import * as path from 'path';

const settings: Record<string, unknown> = {};

/**
 * Read-only by default: loading a project can trigger migrations or repairs
 * that write files, and validation must never change the project. Skipped
 * writes are listed in `skippedWrites` (and on stderr with AAC_VERBOSE=1).
 */
let readOnly = true;
export const skippedWrites: string[] = [];

export function setShimReadOnly(value: boolean): void {
  readOnly = value;
}

function skipWrite(operation: string, target: string): boolean {
  if (!readOnly) return false;
  skippedWrites.push(`${operation} ${target}`);
  if (process.env.AAC_VERBOSE === '1') process.stderr.write(`[aac] read-only: skipped ${operation} ${target}
`);
  return true;
}

/** Override `agileagentcanvas.*` settings seen by the loaded code. */
export function setShimSettings(values: Record<string, unknown>): void {
  Object.assign(settings, values);
}

const noopDisposable = { dispose: (): void => {} };

interface ShimUri {
  scheme: string;
  fsPath: string;
  path: string;
  toString(): string;
  with(change: { path?: string }): ShimUri;
}

function makeUri(fsPath: string): ShimUri {
  const normalized = path.resolve(fsPath);
  const posix = normalized.replace(/\\/g, '/');
  return {
    scheme: 'file',
    fsPath: normalized,
    path: posix.startsWith('/') ? posix : `/${posix}`,
    toString: () => `file://${posix.startsWith('/') ? '' : '/'}${posix}`,
    with: (change) => makeUri(change.path ?? normalized),
  };
}

export const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 } as const;

export const Uri = {
  file: (p: string): ShimUri => makeUri(p),
  parse: (value: string): ShimUri => makeUri(value.replace(/^file:\/\/\/?/, process.platform === 'win32' ? '' : '/')),
  joinPath: (base: { fsPath: string }, ...parts: string[]): ShimUri => makeUri(path.join(base.fsPath, ...parts)),
};

function notFound(p: string): Error {
  const err = new Error(`EntryNotFound (FileSystemError): ${p}`) as Error & { code: string };
  err.code = 'FileNotFound';
  return err;
}

const fileSystem = {
  readFile: async (u: { fsPath: string }): Promise<Uint8Array> => {
    if (!fs.existsSync(u.fsPath)) throw notFound(u.fsPath);
    return new Uint8Array(fs.readFileSync(u.fsPath));
  },
  writeFile: async (u: { fsPath: string }, data: Uint8Array): Promise<void> => {
    if (skipWrite('write', u.fsPath)) return;
    fs.mkdirSync(path.dirname(u.fsPath), { recursive: true });
    fs.writeFileSync(u.fsPath, data);
  },
  createDirectory: async (u: { fsPath: string }): Promise<void> => { if (skipWrite('mkdir', u.fsPath)) return; fs.mkdirSync(u.fsPath, { recursive: true }); },
  delete: async (u: { fsPath: string }): Promise<void> => { if (skipWrite('delete', u.fsPath)) return; fs.rmSync(u.fsPath, { recursive: true, force: true }); },
  readDirectory: async (u: { fsPath: string }): Promise<[string, number][]> => {
    if (!fs.existsSync(u.fsPath)) throw notFound(u.fsPath);
    return fs.readdirSync(u.fsPath, { withFileTypes: true })
      .map(d => [d.name, d.isDirectory() ? FileType.Directory : FileType.File] as [string, number]);
  },
  stat: async (u: { fsPath: string }) => {
    if (!fs.existsSync(u.fsPath)) throw notFound(u.fsPath);
    const s = fs.statSync(u.fsPath);
    return { type: s.isDirectory() ? FileType.Directory : FileType.File, ctime: s.ctimeMs, mtime: s.mtimeMs, size: s.size };
  },
  copy: async (a: { fsPath: string }, b: { fsPath: string }): Promise<void> => { if (skipWrite('copy', b.fsPath)) return; fs.cpSync(a.fsPath, b.fsPath, { recursive: true }); },
  rename: async (a: { fsPath: string }, b: { fsPath: string }): Promise<void> => { if (skipWrite('rename', a.fsPath)) return; fs.renameSync(a.fsPath, b.fsPath); },
};

export const workspace = {
  fs: fileSystem,
  workspaceFolders: undefined,
  getConfiguration: () => ({
    get: <T>(key: string, defaultValue?: T): T | undefined => (key in settings ? settings[key] as T : defaultValue),
    update: async (): Promise<void> => {},
    has: (key: string): boolean => key in settings,
    inspect: () => undefined,
  }),
  getWorkspaceFolder: () => undefined,
  onDidChangeConfiguration: () => noopDisposable,
  onDidChangeWorkspaceFolders: () => noopDisposable,
  onDidSaveTextDocument: () => noopDisposable,
  createFileSystemWatcher: () => ({
    onDidCreate: () => noopDisposable, onDidChange: () => noopDisposable, onDidDelete: () => noopDisposable, dispose: () => {},
  }),
};

const silentChannel = {
  appendLine: (): void => {}, append: (): void => {}, clear: (): void => {}, show: (): void => {}, hide: (): void => {}, dispose: (): void => {},
  trace: (): void => {}, debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {},
};

export const window = {
  showInformationMessage: async (): Promise<undefined> => undefined,
  showWarningMessage: async (): Promise<undefined> => undefined,
  showErrorMessage: async (): Promise<undefined> => undefined,
  showQuickPick: async (): Promise<undefined> => undefined,
  showInputBox: async (): Promise<undefined> => undefined,
  showOpenDialog: async (): Promise<undefined> => undefined,
  createOutputChannel: () => silentChannel,
  createStatusBarItem: () => ({ show: () => {}, hide: () => {}, dispose: () => {}, text: '', tooltip: '' }),
  onDidCloseTerminal: () => noopDisposable,
  onDidOpenTerminal: () => noopDisposable,
  onDidChangeActiveTextEditor: () => noopDisposable,
  activeTextEditor: undefined,
  terminals: [],
};

export const commands = {
  registerCommand: () => noopDisposable,
  executeCommand: async (): Promise<undefined> => undefined,
};

export const languages = {
  createDiagnosticCollection: () => ({ set: () => {}, delete: () => {}, clear: () => {}, dispose: () => {} }),
};

export const extensions = { getExtension: () => undefined };
export const env = { openExternal: async (): Promise<boolean> => false, clipboard: { writeText: async (): Promise<void> => {} } };

export const lm = {
  selectChatModels: async (): Promise<never[]> => [],
  registerTool: () => noopDisposable,
};

export const LanguageModelChatMessage = {
  User: (content: string) => ({ role: 'user', content }),
  Assistant: (content: string) => ({ role: 'assistant', content }),
};

export class EventEmitter<T> {
  private listeners: Array<(e: T) => void> = [];
  event = (listener: (e: T) => void) => { this.listeners.push(listener); return noopDisposable; };
  fire = (e: T): void => { for (const l of this.listeners) l(e); };
  dispose = (): void => { this.listeners = []; };
}

export class CancellationTokenSource {
  token = { isCancellationRequested: false, onCancellationRequested: () => noopDisposable };
  cancel(): void { this.token.isCancellationRequested = true; }
  dispose(): void {}
}

export class Disposable {
  constructor(private readonly onDispose: () => void = () => {}) {}
  static from(...items: { dispose(): unknown }[]): Disposable { return new Disposable(() => items.forEach(i => i.dispose())); }
  dispose(): void { this.onDispose(); }
}

export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 } as const;
export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 } as const;

// ─── Unit tests: which folder is the project (multi-root workspaces) ────────

import { describe, it, expect, vi } from 'vitest';
import * as path from 'path';

const folders = vi.hoisted(() => ({
  list: [] as Array<{ uri: { fsPath: string; scheme: string } }>,
}));

vi.mock('vscode', () => ({
  workspace: {
    get workspaceFolders() { return folders.list; },
    getWorkspaceFolder: (uri: { fsPath: string }) =>
      folders.list.find(f => uri.fsPath === f.uri.fsPath || uri.fsPath.startsWith(f.uri.fsPath + path.sep)),
    getConfiguration: () => ({ get: (_k: string, d?: unknown) => d }),
  },
}));

import { localProjectFolder } from './vscode-config';

const folder = (p: string, scheme = 'file') => ({ uri: { fsPath: path.resolve(p), scheme } });
const uri = (p: string, scheme = 'file') => ({ fsPath: path.resolve(p), scheme }) as never;

describe('localProjectFolder', () => {
  it('is the workspace folder holding the artifacts, not the first folder', () => {
    folders.list = [folder('/ws/docs-site'), folder('/ws/app')];
    expect(localProjectFolder(uri('/ws/app/.agileagentcanvas-context'))).toBe(path.resolve('/ws/app'));
    expect(localProjectFolder(uri('/ws/app/docs/aac'))).toBe(path.resolve('/ws/app'));
  });

  it('falls back to the artifacts folder\'s parent outside the workspace, and the first folder without artifacts', () => {
    folders.list = [folder('/ws/app')];
    expect(localProjectFolder(uri('/elsewhere/proj/.ctx'))).toBe(path.resolve('/elsewhere/proj'));
    expect(localProjectFolder(null)).toBe(path.resolve('/ws/app'));
  });

  it('is null for a remote folder (its files are not on this disk)', () => {
    folders.list = [folder('/remote/app', 'vscode-remote')];
    expect(localProjectFolder(uri('/remote/app/.ctx', 'vscode-remote'))).toBeNull();
  });
});

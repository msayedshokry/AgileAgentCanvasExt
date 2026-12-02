// ─── Unit tests: opening an artifact from Next Up, Traceability and chips ───

import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// A small vscode: the canvas command, an editor, and the file system on disk.
const vs = vi.hoisted(() => ({ executeCommand: vi.fn(), showTextDocument: vi.fn() }));
vi.mock('vscode', () => {
  const uri = (p: string) => ({ fsPath: p, toString: () => p });
  return {
    commands: { executeCommand: vs.executeCommand },
    window: { showTextDocument: vs.showTextDocument },
    Position: class { constructor(public line: number, public character: number) {} },
    Range: class { constructor(public start: unknown, public end: unknown) {} },
    FileType: { File: 1, Directory: 2 },
    Uri: { file: uri, joinPath: (base: { fsPath: string }, ...p: string[]) => uri(path.join(base.fsPath, ...p)) },
    workspace: {
      fs: {
        readDirectory: async (d: { fsPath: string }) => fs.readdirSync(d.fsPath, { withFileTypes: true }).map((e) => [e.name, e.isDirectory() ? 2 : 1]),
        readFile: async (f: { fsPath: string }) => fs.readFileSync(f.fsPath),
      },
    },
  };
});

import { OPEN_ARTIFACT_DETAIL_COMMAND, openArtifact } from './artifact-files';

let root = '';
const outputUri = () => ({ fsPath: root }) as never;

beforeEach(() => {
  vs.executeCommand.mockReset();
  vs.showTextDocument.mockReset();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-open-'));
  fs.writeFileSync(path.join(root, 'requirements.json'), JSON.stringify({ requirements: [{ id: 'FR-2', title: 'Sign in' }] }, null, 2));
});

describe('openArtifact', () => {
  it("opens the card's form on the canvas, not its JSON", async () => {
    vs.executeCommand.mockResolvedValue(true);
    expect(await openArtifact(outputUri, 'FR-2')).toBe(true);
    expect(vs.executeCommand).toHaveBeenCalledWith(OPEN_ARTIFACT_DETAIL_COMMAND, 'FR-2');
    expect(vs.showTextDocument).not.toHaveBeenCalled();
  });

  it('opens the JSON where it is defined when the canvas has no card for it, or no canvas command', async () => {
    for (const canvas of [async () => false, async () => { throw new Error('command not found'); }]) {
      vs.executeCommand.mockImplementation(canvas);
      vs.showTextDocument.mockClear();
      expect(await openArtifact(outputUri, 'FR-2')).toBe(true);
      expect(vs.showTextDocument).toHaveBeenCalledTimes(1);
      expect(vs.showTextDocument.mock.calls[0][0].fsPath).toBe(path.join(root, 'requirements.json'));
    }
  });

  it('says it found nothing when neither has it', async () => {
    vs.executeCommand.mockResolvedValue(false);
    expect(await openArtifact(outputUri, 'FR-404')).toBe(false);
  });
});

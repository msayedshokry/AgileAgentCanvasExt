// What an agent changed, kept per chat or per card for Show and Undo.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { cardChanges, cardKey, setTrackedFile, trackChanges } from './agent-changes';

let ws = '';
let saved = '';
beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-card-changes-'));
  saved = path.join(ws, '..', `${path.basename(ws)}-tracked.json`);
  setTrackedFile(saved);
  fs.mkdirSync(path.join(ws, 'src'));
  fs.writeFileSync(path.join(ws, 'src', 'tasks.js'), 'one');
});
afterEach(() => { fs.rmSync(ws, { recursive: true, force: true }); fs.rmSync(saved, { force: true }); });

describe("a card run's changes", () => {
  it('are kept per card, leaving out what the caller ignores (the board\'s own files)', async () => {
    const end = await trackChanges(cardKey('S-1'), ws, (file) => file.startsWith('.agileagentcanvas-context/'));
    await new Promise((r) => setTimeout(r, 20));
    fs.writeFileSync(path.join(ws, 'src', 'tasks.js'), 'two');
    fs.mkdirSync(path.join(ws, '.agileagentcanvas-context'));
    fs.writeFileSync(path.join(ws, '.agileagentcanvas-context', 'S-1.json'), '{}');
    const result = await end();
    expect(result.changes).toEqual([{ file: 'src/tasks.js', kind: 'modified', after: expect.any(String) }]);
    expect(cardChanges('S-1')).toEqual({ changes: [{ file: 'src/tasks.js', kind: 'modified', after: expect.any(String) }], undoable: true });
    expect(cardChanges('S-2')).toEqual({ changes: [], undoable: false });
  });

  it('say when another agent worked in the same folder at the same time', async () => {
    const end = await trackChanges(cardKey('S-5'), ws);
    await new Promise((r) => setTimeout(r, 20));
    fs.writeFileSync(path.join(ws, 'src', 'tasks.js'), 'mixed');
    await end({ overlapped: true });
    expect(cardChanges('S-5', ws)).toMatchObject({ undoable: true, overlapped: true });
  });

  it('are still there after VS Code reloads, for this project only', async () => {
    const end = await trackChanges(cardKey('S-4'), ws);
    await new Promise((r) => setTimeout(r, 20));
    fs.writeFileSync(path.join(ws, 'src', 'tasks.js'), 'four');
    await end();
    setTrackedFile(saved); // a reload: memory is empty, the saved record is read back
    expect(cardChanges('S-4', ws)).toEqual({ changes: [{ file: 'src/tasks.js', kind: 'modified', after: expect.any(String) }], undoable: true });
    expect(cardChanges('S-4', path.join(ws, 'other-project'))).toEqual({ changes: [], undoable: false });
  });

  it('are cleared by a later run that changed nothing', async () => {
    const first = await trackChanges(cardKey('S-3'), ws);
    await new Promise((r) => setTimeout(r, 20));
    fs.writeFileSync(path.join(ws, 'src', 'tasks.js'), 'three');
    await first();
    expect(cardChanges('S-3').changes).toHaveLength(1);
    await (await trackChanges(cardKey('S-3'), ws))();
    expect(cardChanges('S-3').changes).toEqual([]);
  });
});

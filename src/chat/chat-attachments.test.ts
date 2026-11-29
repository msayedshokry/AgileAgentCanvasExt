// What you attach to a chat message reaches the agent CLI as files it can read.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { toAttachments, withAttachments } from './chat-attachments';

let out = '';
beforeEach(() => { out = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-attach-')); });
afterEach(() => fs.rmSync(out, { recursive: true, force: true }));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

describe('attachments for an agent CLI', () => {
  it('reads #file, a selection, an image and pasted text from the chat', async () => {
    const attachments = await toAttachments([
      { id: 'file', value: { fsPath: 'C:\\ws\\src\\tasks.js' } },
      { id: 'sel', value: { uri: { fsPath: 'C:\\ws\\src\\graph.js' }, range: { start: { line: 9 }, end: { line: 19 } } } },
      { id: 'img', name: 'board.png', value: { mimeType: 'image/png', data: async () => PNG } },
      { id: 'note', name: 'error log', value: 'TypeError: x is undefined' },
      { id: 'unknown', value: 42 },
    ]);
    expect(attachments.map((a) => a.kind)).toEqual(['file', 'file', 'data', 'text']);
    expect(attachments[1]).toEqual({ kind: 'file', path: 'C:\\ws\\src\\graph.js', lines: { start: 10, end: 20 } });
  });

  it('lists them under the message, saving the image where the CLI can open it', async () => {
    const prompt = withAttachments('Why does the graph break?', await toAttachments([
      { id: 'file', value: { fsPath: 'C:\\ws\\src\\tasks.js' } },
      { id: 'img', name: 'board.png', value: { mimeType: 'image/png', data: async () => PNG } },
    ]), out);
    expect(prompt).toMatch(/^Why does the graph break\?\n\n## Attached\n/);
    expect(prompt).toContain('- C:/ws/src/tasks.js\n');
    const saved = prompt.match(/- (.+\.png) \(image\/png, attached by the user\)/)![1];
    expect(fs.readFileSync(saved)).toEqual(Buffer.from(PNG));
    expect(saved.replace(/\\/g, '/')).toContain('_terminal-output/chat/attachments/');
  });

  it('leaves a message with no attachments as it is', () => {
    expect(withAttachments('Hi', [], out)).toBe('Hi');
  });
});

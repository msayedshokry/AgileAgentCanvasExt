// A card's thread file: written by the board and the stream viewer, read by the card page.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { OutputRecorder, readThread, recordRunStart, recordYou, threadPath } from './run-thread';
import { toTranscript } from './harness/run-transcript';

let out = '';
beforeEach(() => { out = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-thread-')); });
afterEach(() => { vi.useRealTimers(); fs.rmSync(out, { recursive: true, force: true }); });

describe("a card's thread file", () => {
  it('keeps one file per card under the board state folder', () => {
    expect(threadPath(out, 'S-1.3')).toBe(path.join(out, '_terminal-output', 'runs', 'S-1.3.jsonl'));
    expect(threadPath(out, '../x y')).toBe(path.join(out, '_terminal-output', 'runs', '.._x_y.jsonl'));
  });

  it('records runs and your messages, and reads only whole new lines', () => {
    const file = recordRunStart(out, 'S-1.3', { sessionId: 's1', harness: 'Claude Code', workflowId: 'dev' });
    recordYou(out, 'S-1.3', '  Plain SVG.  ');
    recordYou(out, 'S-1.3', '   ');
    const first = readThread(file);
    expect(toTranscript(first.lines).map((i) => i.kind)).toEqual(['run', 'you']);
    fs.appendFileSync(file, '{"type":"assistant","message":{"content":[{"type":"text","text":"Hi"}]}}\n{"type":"res');
    const next = readThread(file, first.offset);
    expect(toTranscript(next.lines)).toEqual([{ kind: 'agent', text: 'Hi' }]);
    expect(readThread(file, next.offset).lines).toEqual([]);
    fs.appendFileSync(file, 'ult","subtype":"success"}\n');
    expect(toTranscript(readThread(file, next.offset).lines)).toEqual([{ kind: 'result', ok: true }]);
  });

  it('starts over when the file shrank, and reads nothing from a missing file', () => {
    const file = recordRunStart(out, 'S-1', { sessionId: 's1', harness: 'Codex', workflowId: 'dev' });
    const { offset } = readThread(file);
    fs.writeFileSync(file, '{"type":"aac_you","text":"x","at":""}\n');
    expect(readThread(file, offset)).toMatchObject({ reset: true, lines: ['{"type":"aac_you","text":"x","at":""}'] });
    expect(readThread(path.join(out, 'nope.jsonl'))).toEqual({ lines: [], offset: 0, reset: false });
  });

  it('cuts a long thread back to its recent part when a run starts', () => {
    const file = threadPath(out, 'S-2');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ type: 'aac_output', text: 'x'.repeat(500) })}\n`.repeat(5_000));
    recordRunStart(out, 'S-2', { sessionId: 's2', harness: 'Claude Code', workflowId: 'dev' });
    const size = fs.statSync(file).size;
    expect(size).toBeLessThan(1_100_000);
    const lines = readThread(file).lines;
    expect(() => lines.forEach((l) => JSON.parse(l))).not.toThrow();
    expect(toTranscript(lines).at(-1)?.kind).toBe('run');
  });

  it("records what a CLI without events prints, without colour codes, now and then", () => {
    vi.useFakeTimers();
    const file = recordRunStart(out, 'S-3', { sessionId: 's3', harness: 'OpenCode', workflowId: 'dev' });
    const rec = new OutputRecorder(file);
    rec.add('\x1b[32mBuilding\x1b[0m\r');
    rec.add('done\n');
    expect(toTranscript(readThread(file).lines).map((i) => i.kind)).toEqual(['run']);
    vi.advanceTimersByTime(1_000);
    expect(toTranscript(readThread(file).lines).at(-1)).toEqual({ kind: 'output', text: 'Building\ndone' });
  });
});

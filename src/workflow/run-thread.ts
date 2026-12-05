// ─── A card's thread file ────────────────────────────────────────────────────
// One file per card (_terminal-output/runs/<card>.jsonl) that the card page
// reads as a conversation (see harness/run-transcript.ts): a line when a run
// starts, your messages and answers, and the run's events (the stream viewer
// appends them) or, for CLIs without events, what they print.

import * as fs from 'fs';
import * as path from 'path';
import { THREAD } from './harness/run-transcript';

/** A thread over this size is cut back to its most recent part when a run starts. */
const MAX_THREAD_BYTES = 2_000_000;
const KEEP_BYTES = 1_000_000;
/** Printed output is written at most this often. */
const OUTPUT_FLUSH_MS = 1_000;

const safeName = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, '_');

export function threadPath(outputFolder: string, cardId: string): string {
  return path.join(outputFolder, '_terminal-output', 'runs', `${safeName(cardId)}.jsonl`);
}

function append(file: string, record: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf-8');
}

/** Keep the thread bounded: past the limit, drop its oldest part (at a line start). */
function trim(file: string): void {
  let size: number;
  try { size = fs.statSync(file).size; } catch { return; }
  if (size <= MAX_THREAD_BYTES) return;
  const text = fs.readFileSync(file, 'utf-8');
  const tail = text.slice(-KEEP_BYTES);
  fs.writeFileSync(file, tail.slice(tail.indexOf('\n') + 1), 'utf-8');
}

/** A run started on the card; `cwd` is the folder it works in (the card's own worktree when isolated). */
export function recordRunStart(outputFolder: string, cardId: string, run: { sessionId: string; harness: string; workflowId: string; cwd?: string }): string {
  const file = threadPath(outputFolder, cardId);
  trim(file);
  append(file, { type: THREAD.run, ...run, at: new Date().toISOString() });
  return file;
}

/** The card's verdict for the run that just ended. */
export function recordVerdict(outputFolder: string, cardId: string, verdict: string, summary?: string): void {
  append(threadPath(outputFolder, cardId), { type: THREAD.verdict, verdict, ...(summary ? { summary } : {}), at: new Date().toISOString() });
}

/** Something you told the card's agent (a follow-up, or an answer to its question). */
export function recordYou(outputFolder: string, cardId: string, text: string): void {
  if (text.trim()) append(threadPath(outputFolder, cardId), { type: THREAD.you, text: text.trim(), at: new Date().toISOString() });
}

/** Collects what a CLI without an event stream prints, and writes it to the thread now and then. */
export class OutputRecorder {
  private pending = '';
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly file: string) {}

  add(text: string): void {
    this.pending += text;
    this.timer ??= setTimeout(() => this.flush(), OUTPUT_FLUSH_MS);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    // eslint-disable-next-line no-control-regex -- terminal colour and cursor codes
    const text = this.pending.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '').replace(/\r(?!\n)/g, '\n');
    this.pending = '';
    if (!text.trim()) return;
    try { append(this.file, { type: THREAD.output, text: text.replace(/\n+$/, '') }); } catch { /* the thread is a convenience */ }
  }
}

/**
 * Whole lines added to the thread since `offset` (bytes), and the offset to
 * read from next. A partly written last line waits for the next read. A file
 * that shrank (trimmed) is read again from the start.
 */
export function readThread(file: string, offset = 0): { lines: string[]; offset: number; reset: boolean } {
  let size: number;
  try { size = fs.statSync(file).size; } catch { return { lines: [], offset: 0, reset: offset > 0 }; }
  const reset = size < offset;
  const from = reset ? 0 : offset;
  if (size === from) return { lines: [], offset: from, reset };
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    const end = buf.lastIndexOf(0x0a);
    if (end < 0) return { lines: [], offset: from, reset };
    const lines = buf.subarray(0, end).toString('utf-8').split('\n').filter((l) => l.trim());
    return { lines, offset: from + end + 1, reset };
  } finally {
    fs.closeSync(fd);
  }
}

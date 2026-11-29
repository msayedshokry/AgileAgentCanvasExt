// ─── Files the store wrote itself ────────────────────────────────────────────
// While an agent works, the board keeps saving its card (status, progress) to
// the same artifact files. Those saves are not the agent's edits: an edit
// window (src/chat/agent-edits.ts) leaves out a file whose modification time
// is still the one the store's own last save left.

import * as fs from 'fs';
import * as path from 'path';

const lastOwnWrite = new Map<string, number>();

/** Record that the store just wrote this file (call after the write). */
export function markOwnWrite(filePath: string): void {
  try {
    lastOwnWrite.set(path.resolve(filePath), fs.statSync(filePath).mtimeMs);
  } catch {
    // Not on the local disk (e.g. a virtual file system): nothing to record.
  }
}

/** True when the file is as the store's own last save left it. */
export function isOwnWrite(filePath: string, mtimeMs: number | undefined): boolean {
  return mtimeMs !== undefined && lastOwnWrite.get(path.resolve(filePath)) === mtimeMs;
}

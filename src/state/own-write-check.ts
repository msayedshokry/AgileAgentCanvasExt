// ─── Was this file change the store's own save? ─────────────────────────────
// The file watcher used to ignore every change while a save was in flight or
// had just finished (a time window). An agent or `git pull` writing at that
// moment was then missed: no reload, no badge. A file whose modification
// time is the one the store's own last write left is ours; anything else is
// an outside change, even inside the window.

import * as fs from 'fs';
import { isOwnWrite } from './own-writes';

export type ChangeOrigin = 'own' | 'external' | 'unknown';

export function changeOrigin(filePath: string): ChangeOrigin {
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(filePath).mtimeMs;
  } catch {
    return 'unknown'; // deleted, or not on the local disk
  }
  return isOwnWrite(filePath, mtimeMs) ? 'own' : 'external';
}

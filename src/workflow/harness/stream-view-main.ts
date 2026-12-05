// dist/stream-view.js: a card's terminal pipes the agent CLI's event stream
// through this (on VS Code's own runtime, ELECTRON_RUN_AS_NODE=1) so the run
// shows what the agent is doing as it works. See stream-view.ts.
// `--log <file>` also appends the raw events to the card's thread file, which
// the card page shows as a conversation (see run-transcript.ts).

import * as fs from 'fs';
import { StreamView } from './stream-view';

const logAt = process.argv.indexOf('--log');
const logFile = logAt >= 0 ? process.argv[logAt + 1] : undefined;

const titleAt = process.argv.indexOf('--title');
const title = titleAt >= 0 ? process.argv[titleAt + 1] : undefined;

// The terminal runs in the card's folder: paths inside it print relative to it.
const view = new StreamView({ root: process.cwd() });
const write = (lines: string[]) => { if (lines.length) process.stdout.write(`${lines.join('\n')}\n`); };
// A header naming the card, the agent and the step, then the run as it happens.
if (title) write([`▶ ${title}`, '']);
// Whole lines only, so the board's own lines in the same file never land mid-event.
let partial = '';
const log = (chunk: string, end = false) => {
  if (!logFile) return;
  partial += chunk;
  const cut = end ? partial.length : partial.lastIndexOf('\n') + 1;
  if (cut <= 0) return;
  const whole = partial.slice(0, cut);
  partial = partial.slice(cut);
  try { fs.appendFileSync(logFile, whole.endsWith('\n') ? whole : `${whole}\n`, 'utf-8'); } catch { /* the terminal view still works */ }
};

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => { log(chunk); write(view.feed(chunk)); });
process.stdin.on('end', () => { log('', true); write(view.end()); });

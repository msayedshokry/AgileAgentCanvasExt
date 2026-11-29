// dist/stream-view.js: a card's terminal pipes the agent CLI's event stream
// through this (on VS Code's own runtime, ELECTRON_RUN_AS_NODE=1) so the run
// shows what the agent is doing as it works. See stream-view.ts.

import { StreamView } from './stream-view';

const view = new StreamView();
const write = (lines: string[]) => { if (lines.length) process.stdout.write(`${lines.join('\n')}\n`); };

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => write(view.feed(chunk)));
process.stdin.on('end', () => write(view.end()));

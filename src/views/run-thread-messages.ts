// ─── The card page's conversation, live ─────────────────────────────────────
// The card page asks for a card's thread (kanban:runThreadOpen); it gets every
// line so far, then new lines as the run writes them, until it closes the
// thread or the page goes away. See workflow/run-thread.ts for the file and
// workflow/harness/run-transcript.ts for how the page reads it.

import type * as vscode from 'vscode';
import { getOutputFolder } from '../workflow/kanban-verdict';
import { readThread, threadPath } from '../workflow/run-thread';

/** How often an open thread is checked for new lines. */
const POLL_MS = 700;

const watchers = new Map<string, ReturnType<typeof setInterval>>();

function stop(cardId: string): void {
  const timer = watchers.get(cardId);
  if (timer) clearInterval(timer);
  watchers.delete(cardId);
}

/** Stop following every thread (the board closed). */
export function closeAllRunThreads(): void {
  for (const cardId of [...watchers.keys()]) stop(cardId);
}

/** Returns true when the message was ours. */
export function handleRunThreadMessage(message: { type: string; [key: string]: unknown }, webview?: vscode.Webview): boolean {
  if (message.type !== 'kanban:runThreadOpen' && message.type !== 'kanban:runThreadClose') return false;
  const cardId = typeof message.artifactId === 'string' ? message.artifactId : undefined;
  if (!cardId) return true;
  stop(cardId);
  if (message.type === 'kanban:runThreadClose' || !webview) return true;

  const file = threadPath(getOutputFolder(), cardId);
  const post = (m: Record<string, unknown>) => {
    // A disposed page cannot take messages: stop following for it.
    try { Promise.resolve(webview.postMessage(m)).catch(() => stop(cardId)); } catch { stop(cardId); }
  };
  const first = readThread(file, 0);
  let offset = first.offset;
  post({ type: 'kanban:runThread', artifactId: cardId, lines: first.lines });
  watchers.set(cardId, setInterval(() => {
    const next = readThread(file, offset);
    offset = next.offset;
    if (next.reset) {
      const all = readThread(file, 0);
      offset = all.offset;
      post({ type: 'kanban:runThread', artifactId: cardId, lines: all.lines });
    } else if (next.lines.length) {
      post({ type: 'kanban:runThreadAppend', artifactId: cardId, lines: next.lines });
    }
  }, POLL_MS));
  return true;
}

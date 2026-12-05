// ─── The card page's conversation, live ─────────────────────────────────────
// The card page asks for a card's thread (kanban:runThreadOpen); it gets every
// line so far, then new lines as the run writes them, until it closes the
// thread or the page goes away. See workflow/run-thread.ts for the file and
// workflow/harness/run-transcript.ts for how the page reads it.

import type * as vscode from 'vscode';
import { getOutputFolder } from '../workflow/kanban-verdict';
import { readThread, threadPath } from '../workflow/run-thread';
import { cardChanges, cardKey, onChangesKept, showChange, undoTracked } from '../chat/agent-changes';
import { postToBoardHosts } from './board-hosts';

/** How often an open thread is checked for new lines. */
const POLL_MS = 700;

/** The project folder: the page shows paths inside it relative to it. */
function workspaceRoot(): string | undefined {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const api = require('vscode') as typeof import('vscode');
  return api.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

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

/** What a card's last run in your checkout changed, for the card page (see chat/agent-changes.ts). */
function postCardChanges(cardId: string, webview: vscode.Webview | undefined): void {
  const { changes, undoable, overlapped } = cardChanges(cardId);
  try { void webview?.postMessage({ type: 'kanban:cardChanges', artifactId: cardId, changes, undoable, overlapped: !!overlapped }); } catch { /* page closed */ }
}

let followingChanges = false;
/** A run's changes are recorded after the run (asynchronously): send every board the new list then. */
function followChanges(): void {
  if (followingChanges) return;
  followingChanges = true;
  onChangesKept((key) => {
    if (!key.startsWith('card:')) return;
    const cardId = key.slice('card:'.length);
    const { changes, undoable, overlapped } = cardChanges(cardId);
    postToBoardHosts({ type: 'kanban:cardChanges', artifactId: cardId, changes, undoable, overlapped: !!overlapped });
  });
}

/** Returns true when the message was ours. */
export function handleRunThreadMessage(message: { type: string; [key: string]: unknown }, webview?: vscode.Webview): boolean {
  followChanges();
  const id = typeof message.artifactId === 'string' ? message.artifactId : undefined;
  switch (message.type) {
    case 'kanban:getCardChanges':
      if (id) postCardChanges(id, webview);
      return true;
    case 'kanban:showCardChange':
      if (id && typeof message.file === 'string') void showChange(cardKey(id), message.file);
      return true;
    case 'kanban:undoCardChanges':
      if (id) void undoTracked(cardKey(id)).then(() => postCardChanges(id, webview));
      return true;
    default:
      break;
  }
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
  const root = workspaceRoot();
  const first = readThread(file, 0);
  let offset = first.offset;
  post({ type: 'kanban:runThread', artifactId: cardId, root, lines: first.lines });
  watchers.set(cardId, setInterval(() => {
    const next = readThread(file, offset);
    offset = next.offset;
    if (next.reset) {
      const all = readThread(file, 0);
      offset = all.offset;
      post({ type: 'kanban:runThread', artifactId: cardId, root, lines: all.lines });
    } else if (next.lines.length) {
      post({ type: 'kanban:runThreadAppend', artifactId: cardId, lines: next.lines });
    }
  }, POLL_MS));
  return true;
}

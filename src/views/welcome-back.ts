// ─── Welcome back ────────────────────────────────────────────────────────────
// When a project reopens, say in one line what happened since it was last
// open (runs that finished, cards that wait on you, runs VS Code's closing
// interrupted) with a Continue button that does the next thing. Silent on the
// first open and when nothing happened.

import * as vscode from 'vscode';
import type { RunHistoryEntry } from '../workflow/harness/run-history';
import type { AttentionItem } from './needs-you';

export const LAST_SEEN_KEY = 'agileagentcanvas.lastSeenAt';
export const HEARTBEAT_MS = 5 * 60 * 1000;
export const CONTINUE = 'Continue';
export const SHOW_HISTORY = 'Show history';

export interface AwaySummary {
  readonly finished: number;
  readonly done: number;
  readonly waiting: number;
  readonly interrupted: number;
}

export function summarizeSince(
  lastSeen: number,
  history: readonly RunHistoryEntry[],
  waiting: readonly AttentionItem[],
  interrupted: number,
): AwaySummary {
  const finished = history.filter(e => e.finishedAt > lastSeen);
  return {
    finished: finished.length,
    done: finished.filter(e => e.verdict.toUpperCase() === 'DONE').length,
    waiting: waiting.length,
    interrupted,
  };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The one-line message, or null when there is nothing to say. */
export function awayMessage(s: AwaySummary): string | null {
  const parts: string[] = [];
  if (s.finished) parts.push(`${plural(s.finished, 'run', 'runs')} finished${s.done ? ` (${s.done} done)` : ''}`);
  if (s.waiting) parts.push(`${plural(s.waiting, 'card waits', 'cards wait')} for you`);
  if (s.interrupted) parts.push(`${plural(s.interrupted, 'run was', 'runs were')} interrupted when VS Code closed`);
  return parts.length ? `Welcome back: ${parts.join(', ')}.` : null;
}

export interface WelcomeBackDeps {
  readonly readHistory: () => RunHistoryEntry[];
  readonly waiting: () => AttentionItem[];
}

/**
 * Show the summary for this reopen, then keep the last-seen time fresh so the
 * next reopen counts from about when this window closed.
 */
export async function showWelcomeBack(
  context: vscode.ExtensionContext,
  interrupted: number,
  deps: WelcomeBackDeps,
  now = Date.now(),
): Promise<void> {
  const lastSeen = context.workspaceState.get<number>(LAST_SEEN_KEY);
  await context.workspaceState.update(LAST_SEEN_KEY, now);
  const timer = setInterval(() => { void context.workspaceState.update(LAST_SEEN_KEY, Date.now()); }, HEARTBEAT_MS);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
  if (lastSeen === undefined) return;

  const message = awayMessage(summarizeSince(lastSeen, deps.readHistory(), deps.waiting(), interrupted));
  if (!message) return;
  const choice = await vscode.window.showInformationMessage(message, CONTINUE, SHOW_HISTORY);
  if (choice === CONTINUE) await vscode.commands.executeCommand('agileagentcanvas.doNext');
  else if (choice === SHOW_HISTORY) await vscode.commands.executeCommand('agileagentcanvas.showRunHistory');
}

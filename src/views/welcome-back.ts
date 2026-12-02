// ─── Welcome back ────────────────────────────────────────────────────────────
// When a project reopens, say in one line what is waiting (cards that need
// you, runs VS Code's closing interrupted) with a Continue button that does
// the next thing. Runs that finished while VS Code was closed are reported by
// the run-recovery message (autonomy-lifecycle.ts), which has the same buttons.
// Silent when nothing waits.

import * as vscode from 'vscode';
import type { AttentionItem } from './needs-you';

export const CONTINUE = 'Continue';
export const SHOW_HISTORY = 'Show history';

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The one-line message, or null when nothing waits. */
export function awayMessage(waiting: number, interrupted: number): string | null {
  const parts: string[] = [];
  if (interrupted) parts.push(`${plural(interrupted, 'run was', 'runs were')} interrupted when VS Code closed`);
  const others = waiting - interrupted;
  if (others > 0) parts.push(`${plural(others, interrupted ? 'other card waits' : 'card waits', interrupted ? 'other cards wait' : 'cards wait')} for you`);
  return parts.length ? `Welcome back: ${parts.join(', ')}.` : null;
}

/** Continue → Do Next Thing; Show history → run history. */
export async function offerContinue(message: string): Promise<void> {
  const choice = await vscode.window.showInformationMessage(message, CONTINUE, SHOW_HISTORY);
  if (choice === CONTINUE) await vscode.commands.executeCommand('agileagentcanvas.doNext');
  else if (choice === SHOW_HISTORY) await vscode.commands.executeCommand('agileagentcanvas.showRunHistory');
}

/** Show the line for this reopen, if anything waits. */
export async function showWelcomeBack(interrupted: number, waiting: () => readonly AttentionItem[]): Promise<void> {
  const message = awayMessage(waiting().length, interrupted);
  if (message) await offerContinue(message);
}

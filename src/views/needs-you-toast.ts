// ─── "Needs you" notifications ───────────────────────────────────────────────
// The status-bar count is easy to miss. When a card newly needs the user, pop
// one VS Code notification with the action that unblocks it (Approve for an
// approval checkpoint, Open otherwise). Items arriving together are batched
// into a single "N cards need you" message; an item is announced once until
// it clears. Turned off by `agileagentcanvas.notifications.needsYou`.

import * as vscode from 'vscode';
import type { AttentionItem } from './needs-you';

export const BATCH_MS = 2000;
export const APPROVE = 'Approve';
export const OPEN = 'Open';
export const SHOW = 'Show';

/** Remembers which items were already announced; returns only the new ones. */
export class NewAttentionFilter {
  private readonly seen = new Set<string>();

  next(list: readonly AttentionItem[]): AttentionItem[] {
    const ids = new Set(list.map(i => i.artifactId));
    for (const id of [...this.seen]) if (!ids.has(id)) this.seen.delete(id);
    const fresh = list.filter(i => !this.seen.has(i.artifactId));
    fresh.forEach(i => this.seen.add(i.artifactId));
    return fresh;
  }
}

export interface ToastSpec {
  readonly message: string;
  readonly actions: readonly string[];
}

/** What to say for a batch of newly waiting items. */
export function toastFor(items: readonly AttentionItem[]): ToastSpec | null {
  if (items.length === 0) return null;
  if (items.length > 1) return { message: `${items.length} cards need you.`, actions: [SHOW] };
  const [item] = items;
  const card = item.cardId ?? item.artifactId;
  const question = item.kind === 'question' && item.details?.[0] ? `: “${item.details[0]}”` : '';
  return {
    message: `${card} needs you: ${item.reason}${question}`,
    actions: item.kind === 'approval' ? [APPROVE, OPEN] : [OPEN],
  };
}

export interface ToastDeps {
  readonly focusCard: (artifactId: string) => void;
  readonly approve: (artifactId: string) => Promise<boolean>;
  readonly enabled: () => boolean;
}

/** Returns a function to call with the full list whenever it changes. */
export function createNeedsYouToasts(deps: ToastDeps): { update: (list: readonly AttentionItem[]) => void; dispose: () => void } {
  const filter = new NewAttentionFilter();
  let pending: AttentionItem[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = async (): Promise<void> => {
    timer = undefined;
    const batch = pending;
    pending = [];
    const spec = toastFor(batch);
    if (!spec || !deps.enabled()) return;
    const choice = await vscode.window.showInformationMessage(spec.message, ...spec.actions);
    if (choice === SHOW) {
      await vscode.commands.executeCommand('agileagentcanvas.showNeedsYou');
    } else if (choice === OPEN) {
      await vscode.commands.executeCommand('agileagentcanvas.agenticKanban.focus');
      deps.focusCard(batch[0].cardId ?? batch[0].artifactId);
    } else if (choice === APPROVE) {
      const ok = await deps.approve(batch[0].artifactId);
      if (!ok) void vscode.window.showWarningMessage(`${batch[0].artifactId} is no longer waiting for approval.`);
    }
  };

  return {
    update: (list) => {
      const fresh = filter.next(list);
      // Drop queued items that cleared before the batch went out.
      const ids = new Set(list.map(i => i.artifactId));
      pending = [...pending.filter(i => ids.has(i.artifactId)), ...fresh.filter(i => !i.quiet)];
      if (pending.length && !timer) timer = setTimeout(() => { void flush(); }, BATCH_MS);
    },
    dispose: () => { if (timer) clearTimeout(timer); },
  };
}

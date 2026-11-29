// ─── Scheduler follows the process ──────────────────────────────────────────
// With `agileagentcanvas.harness.schedulerFollowsProcess` on (the default),
// the auto scheduler only starts a story that next-up would offer to a
// developer: its epic past draft and every blocker done. The same order the
// Kanban guards enforce on a manual move, applied before an agent is spent.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { autoScheduler } from '../workflow/auto-scheduler';
import { buildProjectIndex } from './project-index';
import type { ProjectIndex } from './project-index';
import { mayStartStory } from './next-up';

export function registerSchedulerGate(context: vscode.ExtensionContext, store: ArtifactStore): void {
  let cached: ProjectIndex | null = null; // rebuilt after artifacts change, not per story
  const isOn = () => vscode.workspace.getConfiguration('agileagentcanvas').get<boolean>('harness.schedulerFollowsProcess', true);

  autoScheduler.setEligibility(storyId => {
    if (!isOn()) return true;
    cached ??= buildProjectIndex(store.getState());
    return mayStartStory(cached, storyId);
  });
  context.subscriptions.push(
    store.onDidChangeArtifacts(() => { cached = null; }),
    { dispose: () => autoScheduler.setEligibility(null) },
  );
}

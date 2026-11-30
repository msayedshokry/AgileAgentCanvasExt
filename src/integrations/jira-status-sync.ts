// ─── Board → Jira status sync ───────────────────────────────────────────────
// Off by default (`agileagentcanvas.jira.syncStatus`). When a story or epic
// fetched from Jira (id `JIRA:KEY`) changes status on the board, its Jira
// issue takes the workflow transition that leads to the Jira status named in
// `agileagentcanvas.jira.statusMap`. An issue whose Jira status already maps
// to the board status is left alone, so fetching from Jira never echoes back.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import type { BmadArtifacts } from '../types';
import type { JiraClient, JiraTransition } from './jira-client';
import { JIRA_ID_PREFIX, createJiraClientFromSettings, mapStatus } from './jira-importer';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';

const logger = createLogger('jira-status-sync');

export interface StatusChange {
  artifactId: string;
  /** The Jira issue key ("PROJ-12"). */
  key: string;
  to: string;
}

export type SyncOutcome = 'moved' | 'already' | 'unmapped' | 'no-transition';

type SyncClient = Pick<JiraClient, 'getIssueStatus' | 'getTransitions' | 'transitionIssue'>;

/** Board statuses that mean the same thing for comparing with Jira's (mapStatus vocabulary). */
const SAME_AS: Record<string, string> = { review: 'in-review', 'ready-for-dev': 'ready', complete: 'done' };
export const normalizeBoardStatus = (s: string): string => SAME_AS[s] ?? s;

/** Status of every artifact fetched from Jira, keyed by artifact id. */
export function jiraStatuses(state: Readonly<BmadArtifacts>): Map<string, string> {
  const out = new Map<string, string>();
  for (const epic of state.epics ?? []) {
    if (typeof epic?.id === 'string' && epic.id.startsWith(JIRA_ID_PREFIX)) out.set(epic.id, String(epic.status ?? ''));
    for (const story of epic?.stories ?? []) {
      if (typeof story?.id === 'string' && story.id.startsWith(JIRA_ID_PREFIX)) out.set(story.id, String(story.status ?? ''));
    }
  }
  return out;
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

/** Jira artifacts whose status changed since `prev` (new ones are not changes: they came from Jira). */
export function statusChanges(prev: ReadonlyMap<string, string>, next: ReadonlyMap<string, string>): StatusChange[] {
  return [...next].flatMap(([artifactId, to]) => {
    const from = prev.get(artifactId);
    const key = artifactId.slice(JIRA_ID_PREFIX.length);
    // Only real issue keys ("PROJ-12"): the importer's grouping epics (JIRA:__imported__) have none.
    if (from === undefined || from === to || !to || !ISSUE_KEY.test(key)) return [];
    return [{ artifactId, key, to }];
  });
}

/** The transition that leads to `target` (by destination status, then by name), case-insensitive. */
export function pickTransition(transitions: readonly JiraTransition[], target: string): JiraTransition | undefined {
  const want = target.trim().toLowerCase();
  return transitions.find(t => t.to.trim().toLowerCase() === want) ?? transitions.find(t => t.name.trim().toLowerCase() === want);
}

/** The Jira status named for a board status: its own entry, else an equivalent's ("in-review" → "review"). */
export function mappedJiraStatus(statusMap: Readonly<Record<string, string>>, boardStatus: string): string | undefined {
  if (statusMap[boardStatus]) return statusMap[boardStatus];
  const want = normalizeBoardStatus(boardStatus);
  const key = Object.keys(statusMap).find(k => normalizeBoardStatus(k) === want);
  return key ? statusMap[key] : undefined;
}

/** Move one issue to the Jira status mapped from its board status. */
export async function syncIssueStatus(client: SyncClient, change: StatusChange, statusMap: Readonly<Record<string, string>>): Promise<SyncOutcome> {
  const target = mappedJiraStatus(statusMap, change.to);
  if (!target) return 'unmapped';
  const current = await client.getIssueStatus(change.key);
  if (current.trim().toLowerCase() === target.trim().toLowerCase()) return 'already';
  if (normalizeBoardStatus(mapStatus(current)) === normalizeBoardStatus(change.to)) return 'already';
  const transition = pickTransition(await client.getTransitions(change.key), target);
  if (!transition) return 'no-transition';
  await client.transitionIssue(change.key, transition.id);
  return 'moved';
}

/** Watch the store and push status changes of Jira artifacts to Jira while the setting is on. */
export function registerJiraStatusSync(context: vscode.ExtensionContext, store: ArtifactStore): void {
  let known = jiraStatuses(store.getState());
  let folder = store.getSourceFolder()?.toString();
  // One push at a time, so a card moved A → B → C never ends at B in Jira.
  let queue: Promise<void> = Promise.resolve();
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string) => {
    if (warned.has(key)) return;
    warned.add(key);
    void vscode.window.showWarningMessage(message);
  };

  const sub = store.onDidChangeArtifacts(() => {
    // A project being read, or another project, is not a board change: re-seed without pushing.
    if (store.isLoading()) return;
    const next = jiraStatuses(store.getState());
    const nowFolder = store.getSourceFolder()?.toString();
    if (nowFolder !== folder) {
      folder = nowFolder;
      known = next;
      return;
    }
    const changes = statusChanges(known, next);
    known = next;
    const cfg = vscode.workspace.getConfiguration('agileagentcanvas.jira');
    if (!changes.length || !cfg.get<boolean>('syncStatus', false)) return;
    const statusMap = cfg.get<Record<string, string>>('statusMap', {});
    queue = queue.then(() => pushChanges(changes, statusMap, warnOnce, warned, id => known.get(id)));
  });
  context.subscriptions.push(sub);
}

async function pushChanges(
  changes: readonly StatusChange[], statusMap: Readonly<Record<string, string>>,
  warnOnce: (key: string, message: string) => void, warned: Set<string>,
  boardStatus: (artifactId: string) => string | undefined,
): Promise<void> {
  const client = await createJiraClientFromSettings(false);
  if (!client) {
    warnOnce('config', 'Jira status sync is on, but Jira is not configured (base URL, email and API token).');
    return;
  }
  warned.delete('config');
  const problems: string[] = [];
  for (const change of changes) {
    // Moved again since: the newer change is queued behind this one and pushes the latest status.
    if (boardStatus(change.artifactId) !== change.to) continue;
    try {
      const outcome = await syncIssueStatus(client, change, statusMap);
      logger.info(`[Jira] ${change.key} → board "${change.to}": ${outcome}`);
      if (outcome === 'no-transition') problems.push(`${change.key} has no transition to "${mappedJiraStatus(statusMap, change.to)}"`);
    } catch (err) {
      problems.push(`${change.key}: ${errMsg(err)}`);
    }
  }
  if (problems.length) {
    // One message per batch, not one per card.
    const shown = problems.slice(0, 3).join('; ') + (problems.length > 3 ? `; and ${problems.length - 3} more` : '');
    void vscode.window.showWarningMessage(`Jira status sync: ${shown}. Check agileagentcanvas.jira.statusMap against your Jira workflow.`);
  }
}

// ─── Post Results to Jira (VS Code) ─────────────────────────────────────────
// Only on the user's command, never automatically: pick the stories, confirm
// once (issue keys and the Jira site are shown), then one comment per issue.
// What a comment says is built in jira-results.ts.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { errMsg } from '../utils/error';
import { buildProjectIndex } from '../validation/project-index';
import { getJiraConfig } from './jira-importer';
import { JiraClient } from './jira-client';
import { reportComment, storyReports } from './jira-results';
import { linkedStories, statusUpdates, unlinkedIssues } from './jira-sync';
import type { ArtifactChanges } from '../types';

export async function postResultsToJira(store: ArtifactStore): Promise<void> {
  const reports = storyReports(buildProjectIndex(store.getState()));
  if (!reports.length) {
    void vscode.window.showInformationMessage('No story is linked to a Jira issue (imported from Jira, or with a jiraKey).');
    return;
  }
  const config = await getJiraConfig();
  if (!config) {
    void vscode.window.showWarningMessage('Set up Jira first: the agileagentcanvas.jira.baseUrl and email settings, and Set Jira API Token.');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    reports.map(r => ({ label: r.key, description: `${r.storyId} · ${r.title}`, detail: `${r.tests.length} test case(s)${r.dod ? ` · DoD ${r.dod}` : ''}`, picked: true, report: r })),
    { canPickMany: true, title: 'Post results to these Jira issues', placeHolder: 'One comment per issue' },
  );
  if (!picked?.length) return;
  const host = new URL(config.baseUrl).host;
  const ok = await vscode.window.showWarningMessage(
    `Post a comment to ${picked.length} Jira issue${picked.length === 1 ? '' : 's'} on ${host}?`,
    { modal: true, detail: picked.map(p => p.label).join(', ') }, 'Post',
  );
  if (ok !== 'Post') return;

  const client = new JiraClient(config);
  const date = new Date().toISOString().slice(0, 10);
  const failed: string[] = [];
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Posting results to Jira' }, async progress => {
    for (const p of picked) {
      progress.report({ message: p.label, increment: 100 / picked.length });
      try {
        await client.addComment(p.report.key, reportComment(p.report, date));
      } catch (err) {
        failed.push(`${p.label}: ${errMsg(err)}`);
      }
    }
  });
  const posted = picked.length - failed.length;
  if (failed.length) void vscode.window.showErrorMessage(`Posted to ${posted} of ${picked.length} issues. ${failed.join(' · ')}`);
  else void vscode.window.showInformationMessage(`Posted results to ${posted} Jira issue${posted === 1 ? '' : 's'}.`);
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

async function jiraClientOrSay(): Promise<{ client: JiraClient; projectKey?: string } | null> {
  const config = await getJiraConfig();
  if (!config) {
    void vscode.window.showWarningMessage('Set up Jira first: the agileagentcanvas.jira.baseUrl and email settings, and Set Jira API Token.');
    return null;
  }
  return { client: new JiraClient(config), projectKey: config.projectKey };
}

/** Link a story to a Jira issue (sets its jiraKey), picked from the project's issues or typed. */
export async function linkJiraIssue(store: ArtifactStore, preset?: unknown): Promise<void> {
  const index = buildProjectIndex(store.getState());
  let storyId = typeof preset === 'string' && index.stories.has(preset) ? preset : undefined;
  if (!storyId) {
    const linked = new Set(linkedStories(index).map(s => s.storyId));
    const pick = await vscode.window.showQuickPick([...index.stories].filter(([id]) => !linked.has(id))
      .map(([id, { story }]) => ({ label: id, description: String(story.title ?? '') })), { title: 'Link which story to a Jira issue?' });
    storyId = pick?.label;
  }
  if (!storyId) return;
  const jira = await jiraClientOrSay();
  if (!jira) return;
  let key: string | undefined;
  if (jira.projectKey) {
    const issues = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Reading ${jira.projectKey} stories from Jira` },
      () => jira.client.fetchAllStoriesInProject(jira.projectKey!));
    const pick = await vscode.window.showQuickPick([
      ...unlinkedIssues(index, issues).map(i => ({ label: i.key, description: i.summary, detail: i.status })),
      { label: '$(edit) Type an issue key…', description: '' },
    ], { title: `Link ${storyId} to…`, matchOnDescription: true });
    if (!pick) return;
    key = pick.label.startsWith('$(') ? undefined : pick.label;
  }
  if (!key) {
    key = (await vscode.window.showInputBox({ title: `Link ${storyId} to…`, prompt: 'Jira issue key, e.g. PROJ-7', validateInput: v => (ISSUE_KEY.test(v.trim()) ? undefined : 'An issue key like PROJ-7') }))?.trim();
  }
  if (!key) return;
  await store.updateArtifact('story', storyId, { jiraKey: key } as ArtifactChanges);
  void vscode.window.showInformationMessage(`${storyId} is linked to ${key}.`);
}

/** Read the linked issues' status from Jira; update the stories the user picks. Nothing changes without a pick. */
export async function pullJiraStatus(store: ArtifactStore): Promise<void> {
  const index = buildProjectIndex(store.getState());
  const linked = linkedStories(index);
  if (!linked.length) { void vscode.window.showInformationMessage('No story is linked to a Jira issue (Link to Jira Issue).'); return; }
  const jira = await jiraClientOrSay();
  if (!jira) return;
  const status = new Map<string, string>();
  const failed: string[] = [];
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Reading status from Jira' }, async progress => {
    for (const s of linked) {
      progress.report({ message: s.key, increment: 100 / linked.length });
      try {
        const issue = await jira.client.fetchIssue(s.key);
        status.set(s.key, issue.kind === 'story' ? issue.story.status : issue.kind === 'epic' ? issue.epic.status : issue.status);
      } catch (err) {
        failed.push(`${s.key}: ${errMsg(err)}`);
      }
    }
  });
  const updates = statusUpdates(index, status);
  if (failed.length) void vscode.window.showWarningMessage(`Could not read ${failed.length} issue(s). ${failed.slice(0, 3).join(' · ')}`);
  if (!updates.length) { void vscode.window.showInformationMessage(`All ${status.size} linked stories match Jira.`); return; }
  const picked = await vscode.window.showQuickPick(updates.map(u => ({
    label: `${u.storyId}: ${u.from} → ${u.to}`, description: `${u.key} is "${u.jira}" in Jira`, detail: u.title, picked: true, u,
  })), { canPickMany: true, title: 'Update these stories to match Jira?' });
  if (!picked?.length) return;
  const refused: string[] = [];
  for (const p of picked) {
    try { await store.updateArtifact('story', p.u.storyId, { status: p.u.to } as ArtifactChanges); }
    catch (err) { refused.push(`${p.u.storyId}: ${errMsg(err)}`); }
  }
  if (refused.length) void vscode.window.showWarningMessage(`Updated ${picked.length - refused.length} of ${picked.length}. ${refused.join(' · ')}`);
  else void vscode.window.showInformationMessage(`Updated ${picked.length} stor${picked.length === 1 ? 'y' : 'ies'} from Jira.`);
}

export function registerJiraResults(context: vscode.ExtensionContext, store: ArtifactStore): void {
  const run = (label: string, fn: () => Promise<void>) => fn().catch((err: unknown) => { void vscode.window.showErrorMessage(`${label}: ${errMsg(err)}`); });
  context.subscriptions.push(
    vscode.commands.registerCommand('agileagentcanvas.postResultsToJira', () => run('Could not post to Jira', () => postResultsToJira(store))),
    vscode.commands.registerCommand('agileagentcanvas.linkJiraIssue', (id?: unknown) => run('Could not link the issue', () => linkJiraIssue(store, id))),
    vscode.commands.registerCommand('agileagentcanvas.pullJiraStatus', () => run('Could not read Jira', () => pullJiraStatus(store))),
  );
}

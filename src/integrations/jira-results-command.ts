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

export function registerJiraResults(context: vscode.ExtensionContext, store: ArtifactStore): void {
  context.subscriptions.push(vscode.commands.registerCommand('agileagentcanvas.postResultsToJira', () =>
    postResultsToJira(store).catch((err: unknown) => { void vscode.window.showErrorMessage(`Could not post to Jira: ${errMsg(err)}`); })));
}

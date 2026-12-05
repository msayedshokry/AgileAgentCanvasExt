// ─── Turn This Repo into a Board ─────────────────────────────────────────────
// The command, the canvas's "Start from this repo" button and the first-open
// offer all land here. See src/workflow/repo-board.ts for the pure parts.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { askBoardModel, signalFor } from '../workflow/harness/board-ask';
import { REPO_BOARD_WORKFLOW } from '../workflow/harness/one-off-workflows';
import { execTool } from '../workflow/harness/git-cli';
import { createBoard, looksLikeCodeRepo, parseRepoBoard, previewLines, repoBoardPrompt, repoDigest } from '../workflow/repo-board';
import { errMsg } from '../utils/error';

export const OFFER_KEY = 'agileagentcanvas.repoBoardOffer';
const CREATE = 'Create';
const IMPORT_ISSUES = 'Import GitHub issues too';
const YES = 'Yes';
const NOT_NOW = 'Not now';
const NEVER = "Don't ask again";
// A local model behind a CLI with a large prompt (OpenCode with many skills) needs
// about 5-6 minutes for a draft; the progress notification can cancel it sooner.
const TIMEOUT_MS = 10 * 60 * 1000;

type BoardStore = Parameters<typeof createBoard>[0] & Pick<ArtifactStore, 'syncToFiles'>;

const root = (): string | undefined => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

async function gitFacts(cwd: string): Promise<{ gitLog?: string; todos?: string }> {
  const [log, todos] = await Promise.all([
    execTool('git', ['log', '--oneline', '-20'], cwd),
    execTool('git', ['grep', '-n', '-I', '-E', '\\b(TODO|FIXME)\\b', '--', '.'], cwd),
  ]);
  return {
    ...(log.code === 0 ? { gitLog: log.stdout } : {}),
    ...(todos.code === 0 ? { todos: todos.stdout } : {}),
  };
}

export async function repoToBoard(store: BoardStore): Promise<void> {
  const cwd = root();
  if (!cwd) {
    void vscode.window.showWarningMessage('Open a folder with your code first.');
    return;
  }
  const answer = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Reading the repo and drafting a board…', cancellable: true },
    async (_progress, token) => {
      const digest = repoDigest(cwd, await gitFacts(cwd));
      const abort = signalFor(token);
      try {
        return await askBoardModel(repoBoardPrompt(digest), { workflowId: REPO_BOARD_WORKFLOW, json: true, signal: abort.signal, timeoutMs: TIMEOUT_MS });
      } finally {
        abort.dispose();
      }
    });
  if (!answer.ok) {
    void vscode.window.showErrorMessage(`Could not draft a board: ${answer.error}`);
    return;
  }
  const epics = parseRepoBoard(answer.text);
  if (!epics.length) {
    void vscode.window.showErrorMessage(`${answer.via} answered, but with no stories the board could use. Try again, or use Quick Task.`);
    return;
  }
  const count = epics.reduce((n, e) => n + e.stories.length, 0);
  const choice = await vscode.window.showInformationMessage(
    `Create ${count} stor${count === 1 ? 'y' : 'ies'} in ${epics.length} epic${epics.length === 1 ? '' : 's'}?`,
    { modal: true, detail: `Drafted by ${answer.via}. Each story goes to Ready for Dev.\n\n${previewLines(epics)}` },
    CREATE);
  if (choice !== CREATE) return;

  let ids: string[];
  try {
    ids = await createBoard(store, epics);
    await store.syncToFiles();
  } catch (err) {
    void vscode.window.showErrorMessage(`Could not create the board: ${errMsg(err)}`);
    return;
  }
  await vscode.commands.executeCommand('agileagentcanvas.openStoryOnBoard', ids[0]);
  const hasGh = (await execTool('gh', ['--version'], cwd)).code === 0;
  const next = await vscode.window.showInformationMessage(
    `${ids.length} stories are ready. Press Ctrl+Alt+N to start the first one.`,
    ...(hasGh ? [IMPORT_ISSUES] : []));
  if (next === IMPORT_ISSUES) await vscode.commands.executeCommand('agileagentcanvas.syncGitHubIssues');
}

/**
 * On a code folder with no board yet, offer once (until "Don't ask again") to
 * turn the repo into a board. Call only when the artifacts folder is missing.
 */
export async function offerRepoToBoard(context: vscode.ExtensionContext): Promise<void> {
  const cwd = root();
  if (!cwd || context.workspaceState.get<string>(OFFER_KEY) === 'never' || !looksLikeCodeRepo(cwd)) return;
  const choice = await vscode.window.showInformationMessage(
    'Agile Agent Canvas: turn this repo into a board of ready stories your coding agent can pick up?',
    YES, NOT_NOW, NEVER);
  if (choice === NEVER) await context.workspaceState.update(OFFER_KEY, 'never');
  else if (choice === YES) await vscode.commands.executeCommand('agileagentcanvas.repoToBoard');
}

export function registerRepoToBoard(context: vscode.ExtensionContext, store: BoardStore): void {
  context.subscriptions.push(vscode.commands.registerCommand('agileagentcanvas.repoToBoard', () => repoToBoard(store)));
}

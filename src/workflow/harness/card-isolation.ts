// ─── Card isolation, verification and finishing (VS Code side) ──────────────
// Glue between the orchestrator and the pure git/verify modules:
//   prepare  → a git worktree + branch per card (agents.isolation = worktree)
//   verify   → the project's test command after each implement step
//   finish   → on approval, merge the branch back, or push it and open a PR
// Every step degrades to the old in-place behaviour when git or settings say so.

import * as vscode from 'vscode';
import * as path from 'path';
import { execTool } from './git-cli';
import { checkedOutBranch, commitLeftovers, isGitRepo, mergeWorktree, prepareWorktree, removeWorktree, type CardWorktree, type Git } from './card-worktree';
import { runVerifyCommand, verifyCommandProblem, type VerifyResult } from './verify-gate';
import { verifyCommandFromContext } from './project-context';
import { getOutputFolder } from '../kanban-verdict';
import { createLogger } from '../../utils/logger';
import { errMsg } from '../../utils/error';

const logger = createLogger('card-isolation');
const git: Git = (args, cwd) => execTool('git', args, cwd);

function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('agileagentcanvas');
}

/**
 * The branch cards start from and land on (agents.baseBranch), when it is set
 * and exists locally; otherwise undefined, meaning the checked-out branch.
 */
export async function baseBranchFor(root: string): Promise<string | undefined> {
  const name = (cfg().get<string>('agents.baseBranch', '') ?? '').trim();
  if (!name) return undefined;
  const exists = (await git(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], root)).code === 0;
  if (!exists) logger.warn(`[isolation] agents.baseBranch "${name}" does not exist; using the checked-out branch`);
  return exists ? name : undefined;
}

export function workspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

/** A worktree for the card, or undefined to run in the workspace itself. */
export async function prepareCardWorkspace(artifactId: string): Promise<CardWorktree | undefined> {
  let root: string | undefined;
  try {
    root = workspaceRoot();
    if (!root || cfg().get<string>('agents.isolation', 'worktree') !== 'worktree') return undefined;
    if (!(await isGitRepo(git, root))) return undefined;
    const outputFolderName = cfg().get<string>('outputFolder', '.agileagentcanvas-context') ?? '.agileagentcanvas-context';
    const base = await baseBranchFor(root);
    const wt = await prepareWorktree(git, root, artifactId, path.isAbsolute(outputFolderName) ? '.agileagentcanvas-context' : outputFolderName, base);
    logger.info(`[isolation] ${artifactId} runs in ${wt.path} on ${wt.branch}`);
    return wt;
  } catch (err) {
    logger.warn(`[isolation] worktree unavailable for ${artifactId}, running in the workspace: ${errMsg(err)}`);
    // The agent now edits your checkout: say so, rather than only in the log.
    void vscode.window.showWarningMessage(`${artifactId} runs in your checkout: its own worktree could not be created (${errMsg(err)}).`);
    return undefined;
  }
}

/** Run the project's verify command in `cwd`; undefined when disabled or no command is known. */
export async function verifyCard(cwd: string, signal?: AbortSignal): Promise<VerifyResult | undefined> {
  let command: string | undefined;
  let minutes = 15;
  try {
    // Only for a real workspace: never guess a command for an empty window.
    if (!workspaceRoot() || !cfg().get<boolean>('agents.verifyAfterImplement', true)) return undefined;
    command = (cfg().get<string>('agents.verifyCommand', '') ?? '').trim() || verifyCommandFromContext(getOutputFolder());
    minutes = Math.max(1, Number(cfg().get<number>('agents.verifyTimeoutMinutes', 15)) || 15);
  } catch (err) {
    logger.warn(`[verify] settings unavailable, skipping: ${errMsg(err)}`);
    return undefined;
  }
  if (!command) return undefined;
  // A command that cannot run here (npm test without a package.json) would fail every attempt.
  const problem = verifyCommandProblem(command, cwd);
  if (problem) {
    logger.info(`[verify] skipped "${command}" in ${cwd}: ${problem}`);
    return undefined;
  }
  logger.info(`[verify] ${command} in ${cwd}`);
  return runVerifyCommand(command, cwd, minutes * 60_000, signal);
}

export type FinishOutcome =
  | { readonly ok: true; readonly message: string; readonly prUrl?: string }
  | { readonly ok: false; readonly message: string };

/** One card finishes at a time: two merges in one checkout would abort each other. */
let finishing: Promise<unknown> = Promise.resolve();

/** Approved: open a PR (agents.openPullRequests) or merge the card branch into the branch it started from. */
export function finishApprovedCard(wt: CardWorktree, title: string): Promise<FinishOutcome> {
  const run = finishing.then(() => finishOne(wt, title), () => finishOne(wt, title));
  finishing = run.catch(() => undefined);
  return run;
}

async function finishOne(wt: CardWorktree, title: string): Promise<FinishOutcome> {
  const root = workspaceRoot();
  if (!root) return { ok: false, message: 'No workspace folder' };
  const message = `agent: ${title} (${wt.artifactId})`;
  const base = await baseBranchFor(root);
  if (cfg().get<boolean>('agents.openPullRequests', false)) {
    const commitError = await commitLeftovers(git, wt.path, message);
    if (commitError) {
      return { ok: false, message: `Could not commit the agent's work on ${wt.branch} (${commitError}). It is kept in ${wt.path}; commit it there, then approve again.` };
    }
    if ((await execTool('gh', ['--version'])).code !== 0) {
      return { ok: false, message: `Branch ${wt.branch} is ready, but GitHub CLI (gh) is not installed to open the pull request.` };
    }
    const push = await git(['push', '-u', 'origin', wt.branch], root);
    if (push.code !== 0) return { ok: false, message: `Could not push ${wt.branch}: ${(push.stderr || push.stdout).trim().slice(0, 300)}` };
    const pr = await execTool('gh', ['pr', 'create', '--head', wt.branch, ...(base ? ['--base', base] : []), '--title', title, '--body', `Implemented and reviewed by Agile Agent Canvas agents for ${wt.artifactId}.`], root);
    let prUrl = pr.stdout.trim().split('\n').pop() ?? '';
    if (pr.code !== 0) {
      // A re-run after review feedback updates the existing PR (the push did that).
      if (!/already exists/i.test(pr.stderr + pr.stdout)) {
        return { ok: false, message: `Pushed ${wt.branch}, but gh pr create failed: ${(pr.stderr || pr.stdout).trim().slice(0, 300)}` };
      }
      prUrl = (await execTool('gh', ['pr', 'view', wt.branch, '--json', 'url', '--jq', '.url'], root)).stdout.trim();
    }
    await removeWorktree(git, root, wt, false);
    return { ok: true, message: `Opened ${prUrl}`, prUrl };
  }
  // Into the branch the card started from, even if you switched branches meanwhile
  // (another branch than the checked-out one is merged in a temporary worktree).
  const into = base ?? wt.startBranch;
  const outcome = await mergeWorktree(git, root, wt, message, into);
  const target = into ?? 'your current branch';
  if (outcome.kind === 'commit-failed') {
    return { ok: false, message: `Could not commit the agent's work on ${wt.branch} (${outcome.detail}). It is kept in ${wt.path}; commit it there, then approve again.` };
  }
  if (outcome.kind === 'dirty') {
    return { ok: false, message: `Your uncommitted changes on ${target} overlap the agent's, so ${wt.branch} was not merged. Commit or stash them, then approve again; the agent's work is kept on ${wt.branch}.` };
  }
  if (outcome.kind === 'conflict') {
    return { ok: false, message: `Merging ${wt.branch} conflicts with ${target}. The agent's work is kept on that branch and in ${wt.path}; merge it by hand.` };
  }
  if (outcome.kind === 'unavailable') {
    return { ok: false, message: `Could not open ${target} to merge ${wt.branch} into it (${outcome.detail}). If ${target} is checked out in another folder, merge there; the agent's work is kept on ${wt.branch}.` };
  }
  const mergedIntoHead = !into || into === (await checkedOutBranch(git, root));
  await removeWorktree(git, root, wt, mergedIntoHead);
  // `branch -d` only sees merges into HEAD; this one is merged into `into` (checked above).
  if (!mergedIntoHead) await git(['branch', '-D', wt.branch], root);
  return { ok: true, message: outcome.kind === 'merged' ? `Merged ${wt.branch} into ${target} (${outcome.sha.slice(0, 8)})` : 'No changes to merge' };
}

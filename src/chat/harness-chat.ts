// ─── Chat on the board's agent CLI ───────────────────────────────────────────
// When the board's agent chip is a CLI (Claude Code, OpenCode, Pi, Codex, …),
// every @agileagentcanvas turn runs on it, headless in the project, with the
// card runs' permission posture: it reads the code, runs BMAD skills and
// writes artifact files itself (the canvas reloads them). The chat shows
// what it is doing as a progress line, then its reply as markdown. Stop in
// the chat stops the CLI. Each turn is in run history and counts toward the
// budget. The CLI uses its own sign-in and settings: the extension keeps no keys.

import * as fs from 'fs';
import * as path from 'path';
import type * as vscode from 'vscode';
import { failureDetail, runCli, stripAnsi, type CliRun } from '../workflow/harness/cli-ask';
import type { HarnessAdapter, PermissionPosture } from '../workflow/harness/harness-adapters';
import { disposePromptFile, stagePromptFile } from '../workflow/harness/prompt-staging';
import { budgetBlockReason, CHAT_WORKFLOW, recordOneOffRun } from '../workflow/harness/one-off-runs';
import { beginAgentEdits } from './agent-edits';
import { StreamView, streamResult } from '../workflow/harness/stream-view';

/** A long BMAD workflow step can take a while; the user can stop it any time. */
export const CHAT_TURN_TIMEOUT_MS = 30 * 60_000;
/** Each progress call is a new line in the chat: only a changed line, at most this often. */
const PROGRESS_THROTTLE_MS = 2_000;
const PROGRESS_MAX_CHARS = 140;

/** The board's CLI, as a chat model. */
export interface HarnessChatTarget {
  readonly adapter: HarnessAdapter;
  readonly binary: string;
  readonly posture: PermissionPosture;
  /** The project the CLI works in. */
  readonly workspaceDir: string;
  /** The output folder: where the prompt and reply files are kept (inside the project). */
  readonly outputFolder: string;
}

export interface ChatMessageLike {
  readonly role: 'user' | 'assistant' | 'system';
  readonly content: string;
}

/** Chat messages as one prompt: instructions first, then the conversation. */
export function chatPrompt(messages: readonly ChatMessageLike[]): string {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content.trim()).filter(Boolean);
  const turns = messages.filter((m) => m.role !== 'system');
  const last = turns.at(-1);
  const earlier = turns.slice(0, -1);
  return [
    ...(system.length ? ['## Instructions', system.join('\n\n'), ''] : []),
    ...(earlier.length ? ['## Conversation so far', ...earlier.map((m) => `**${m.role === 'user' ? 'User' : 'You'}:** ${m.content.trim()}`), ''] : []),
    '## Request',
    last?.content.trim() ?? '',
  ].join('\n');
}

/** The prompt plus how to answer: work in the project, reply in a file. */
export function withChatReply(prompt: string, replyPath: string): string {
  return [
    prompt,
    '',
    '## How to answer',
    'You are answering in the Agile Agent Canvas chat inside VS Code. Work in this project as needed: read the code, run BMAD skills, and write or edit files (artifacts live in the output folder as JSON that must match their schemas).',
    'If you need the user to decide or answer something, stop and ask in your reply.',
    `When you are done, write your reply to the user, in markdown, to this file (create it): ${replyPath.replace(/\\/g, '/')}`,
  ].join('\n');
}

/** A streamed run's output as the readable lines, for failure messages. */
function readable(run: CliRun, streamed: boolean): CliRun {
  if (!streamed) return run;
  const view = new StreamView();
  return { ...run, stdout: [...view.feed(run.stdout), ...view.end()].join('\n') };
}

/** The last non-empty line a CLI printed, short enough for a progress line. */
export function progressLine(output: string): string {
  const lines = stripAnsi(output).split(/\r?\n|\r/).map((l) => l.trim()).filter(Boolean);
  const last = lines.at(-1) ?? '';
  return last.length > PROGRESS_MAX_CHARS ? `${last.slice(0, PROGRESS_MAX_CHARS - 1)}…` : last;
}

function abortOn(token: vscode.CancellationToken): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController();
  if (token.isCancellationRequested) controller.abort();
  const subscription = token.onCancellationRequested(() => controller.abort());
  return { signal: controller.signal, dispose: () => subscription.dispose() };
}

let turnCounter = 0;

/**
 * One chat turn on the board's CLI. Streams progress into the chat, writes
 * the reply there, and returns it ('' when stopped or failed: the chat says why).
 */
export async function runHarnessChatTurn(
  target: HarnessChatTarget,
  messages: readonly ChatMessageLike[],
  stream: vscode.ChatResponseStream,
  token: vscode.CancellationToken,
): Promise<string> {
  const label = target.adapter.label;
  const overBudget = budgetBlockReason(CHAT_WORKFLOW);
  if (overBudget) {
    stream.markdown(`**${overBudget}**\n`);
    return '';
  }
  const startedAt = Date.now();
  const runId = `${CHAT_WORKFLOW}-${startedAt}-${++turnCounter}`;
  const replyDir = path.join(target.outputFolder, '_terminal-output', 'chat');
  const replyPath = path.join(replyDir, `${runId}.md`);
  const fullPrompt = withChatReply(chatPrompt(messages), replyPath);
  let promptFile: string | undefined;
  const cancel = abortOn(token);
  // The agent may write artifacts: no "reload?" banner meanwhile; checked and reloaded at the end.
  const endEdits = beginAgentEdits(target.outputFolder);
  let output = '';
  // CLIs that stream (Claude Code) report each step as an event; show those readably.
  const streamed = !!target.adapter.streamArgs;
  const view = new StreamView();
  let lastProgress = 0;
  let lastLine = '';
  stream.progress(`${label} is working…`);
  try {
    fs.mkdirSync(replyDir, { recursive: true });
    promptFile = stagePromptFile(target.outputFolder, CHAT_WORKFLOW, runId, fullPrompt);
    const run = await runCli({
      adapter: target.adapter, binary: target.binary, promptFile, resultPath: replyPath,
      workspaceDir: target.workspaceDir, timeoutMs: CHAT_TURN_TIMEOUT_MS, signal: cancel.signal, posture: target.posture,
      stream: streamed,
      onOutput: (text) => {
        const shown = streamed ? view.feed(text).filter(Boolean).join('\n') : text;
        if (!shown) return;
        output = (output + '\n' + shown).slice(-8_000);
        if (Date.now() - lastProgress < PROGRESS_THROTTLE_MS) return;
        lastProgress = Date.now();
        const line = progressLine(output);
        if (!line || line === lastLine) return;
        lastLine = line;
        stream.progress(`${label}: ${line}`);
      },
    });
    const replied = fs.existsSync(replyPath) ? fs.readFileSync(replyPath, 'utf-8').trim() : '';
    const printed = streamed ? (streamResult(run.stdout) ?? '') : stripAnsi(run.stdout);
    const reply = replied || (run.code === 0 && !run.aborted ? printed.trim() : '');
    const verdict = run.aborted ? 'ABORTED' : reply ? 'COMPLETED' : 'FAILED';
    const error = run.aborted ? `Stopped. ${label} was stopped.`
      : run.timedOut ? `${label} did not finish within ${CHAT_TURN_TIMEOUT_MS / 60_000} minutes.`
      : !reply ? `${label} gave no answer${failureDetail(readable(run, streamed)) ? `: ${failureDetail(readable(run, streamed))}` : '.'}` : '';
    recordOneOffRun(target.outputFolder, {
      workflowId: CHAT_WORKFLOW, artifactId: CHAT_WORKFLOW, runId, harness: target.adapter.id, cwd: target.workspaceDir,
      startedAt, finishedAt: Date.now(), verdict, summary: error || undefined,
      promptChars: fullPrompt.length, outputChars: run.stdout.length + run.stderr.length,
    });
    const editNote = await endEdits();
    if (reply) {
      stream.markdown(reply + editNote);
      return reply;
    }
    stream.markdown(`\n**${error}**\n${editNote}`);
    return '';
  } catch (err) {
    stream.markdown(`\n**${label} could not be started: ${err instanceof Error ? err.message : String(err)}**\n`);
    return '';
  } finally {
    void endEdits(); // no-op when already ended
    cancel.dispose();
    disposePromptFile(promptFile);
    try { fs.rmSync(replyPath, { force: true }); } catch { /* best effort */ }
  }
}

// ─── Chat on the board's agent CLI ───────────────────────────────────────────
// When the board's agent chip is a CLI (Claude Code, OpenCode, Pi, Codex, …),
// every @agileagentcanvas turn runs on it, headless in the project, with the
// card runs' permission posture: it reads the code, runs BMAD skills and
// writes artifact files itself (the canvas reloads them). The chat shows
// what it is doing as a progress line, then its reply as markdown. Stop in
// the chat stops the CLI. Each turn is in run history and counts toward the
// budget. The CLI uses its own sign-in and settings: the extension keeps no keys.

import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type * as vscode from 'vscode';
import { failureDetail, runCli, stripAnsi, type CliRun } from '../workflow/harness/cli-ask';
import type { HarnessAdapter, PermissionPosture } from '../workflow/harness/harness-adapters';
import { disposePromptFile, stagePromptFile } from '../workflow/harness/prompt-staging';
import { budgetBlockReason, CHAT_WORKFLOW, recordOneOffRun } from '../workflow/harness/one-off-runs';
import { beginAgentEdits } from './agent-edits';
import { offerChangeActions, trackTurnChanges } from './agent-changes';
import { isBoardStateFile } from '../views/board-state-files';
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

/** Conversations remembered per project; the oldest are forgotten past this. */
const MAX_CHAT_SESSIONS = 200;

/** Where the project keeps which CLI conversation each chat conversation continues (board state). */
export function chatSessionsFile(outputFolder: string): string {
  return path.join(outputFolder, '_terminal-output', 'chat', 'sessions.json');
}

/** The remembered conversations (conversation key → CLI session id), oldest first. */
export function loadChatSessions(outputFolder: string): Map<string, string> {
  try {
    const data: unknown = JSON.parse(fs.readFileSync(chatSessionsFile(outputFolder), 'utf-8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return new Map();
    return new Map(Object.entries(data as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return new Map();
  }
}

/** Remember (or forget, with no id) the CLI conversation a chat conversation continues; survives a reload. */
export function rememberChatSession(outputFolder: string, key: string, sessionId: string | undefined): void {
  const all = loadChatSessions(outputFolder);
  all.delete(key);
  if (sessionId) all.set(key, sessionId);
  const kept = [...all].slice(-MAX_CHAT_SESSIONS);
  try {
    fs.mkdirSync(path.dirname(chatSessionsFile(outputFolder)), { recursive: true });
    fs.writeFileSync(chatSessionsFile(outputFolder), JSON.stringify(Object.fromEntries(kept), null, 2), 'utf-8');
  } catch { /* the next turn sends the whole conversation instead */ }
}

/** A chat conversation, recognised by its first message (the same in every later turn). */
export function conversationKey(adapterId: string, messages: readonly ChatMessageLike[]): string | undefined {
  const first = messages.find((m) => m.role === 'user')?.content.trim();
  return first ? `${adapterId}:${createHash('sha256').update(first).digest('hex').slice(0, 32)}` : undefined;
}

export interface ChatPlan {
  /** What the CLI is sent: the whole conversation, or only the new message when it resumes its own. */
  readonly messages: readonly ChatMessageLike[];
  readonly session?: { readonly id: string; readonly resume: boolean };
  readonly key?: string;
}

/**
 * How a turn runs. CLIs that resume conversations (Claude Code) get one per
 * chat conversation: the first turn starts it, later turns continue it with
 * just the new message. Other CLIs get the whole conversation every turn.
 */
export function chatPlan(adapter: HarnessAdapter, messages: readonly ChatMessageLike[], known: ReadonlyMap<string, string>, newId: () => string): ChatPlan {
  const key = adapter.sessionResume ? conversationKey(adapter.id, messages) : undefined;
  if (!key) return { messages };
  const existing = known.get(key);
  const userTurns = messages.filter((m) => m.role === 'user').length;
  if (existing && userTurns > 1) {
    const latest = [...messages].reverse().find((m) => m.role === 'user');
    const system = messages.filter((m) => m.role === 'system');
    return { messages: [...system, ...(latest ? [latest] : [])], session: { id: existing, resume: true }, key };
  }
  return { messages, session: { id: newId(), resume: false }, key };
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
  let plan = chatPlan(target.adapter, messages, loadChatSessions(target.outputFolder), randomUUID);
  let fullPrompt = withChatReply(chatPrompt(plan.messages), replyPath);
  let promptFile: string | undefined;
  const cancel = abortOn(token);
  // The agent may write artifacts: no "reload?" banner meanwhile; checked and reloaded at the end.
  const endEdits = beginAgentEdits(target.outputFolder);
  // The agent edits files itself: snapshot the project so the turn's changes can be shown and undone.
  // A snapshot that fails only costs Show/Undo for this turn, never the turn itself.
  let endChanges: Awaited<ReturnType<typeof trackTurnChanges>> = async () => ({ changes: [], note: '' });
  try {
    endChanges = await trackTurnChanges(target.workspaceDir, (file) => isBoardStateFile(path.join(target.workspaceDir, file)));
  } catch { /* no Show/Undo this turn */ }
  let output = '';
  // CLIs that stream (Claude Code) report each step as an event; show those readably.
  const streamed = !!target.adapter.streamArgs;
  const view = new StreamView();
  let lastProgress = 0;
  let lastLine = '';
  stream.progress(`${label} is working…`);
  const onOutput = (text: string) => {
    const shown = streamed ? view.feed(text).filter(Boolean).join('\n') : text;
    if (!shown) return;
    output = (output + '\n' + shown).slice(-8_000);
    if (Date.now() - lastProgress < PROGRESS_THROTTLE_MS) return;
    lastProgress = Date.now();
    const line = progressLine(output);
    if (!line || line === lastLine) return;
    lastLine = line;
    stream.progress(`${label}: ${line}`);
  };
  const runOnce = async () => {
    disposePromptFile(promptFile);
    promptFile = stagePromptFile(target.outputFolder, CHAT_WORKFLOW, runId, fullPrompt);
    const run = await runCli({
      adapter: target.adapter, binary: target.binary, promptFile, resultPath: replyPath,
      workspaceDir: target.workspaceDir, timeoutMs: CHAT_TURN_TIMEOUT_MS, signal: cancel.signal, posture: target.posture,
      stream: streamed, ...(plan.session ? { session: plan.session } : {}), onOutput,
    });
    const replied = fs.existsSync(replyPath) ? fs.readFileSync(replyPath, 'utf-8').trim() : '';
    const printed = streamed ? (streamResult(run.stdout) ?? '') : stripAnsi(run.stdout);
    return { run, reply: replied || (run.code === 0 && !run.aborted ? printed.trim() : '') };
  };
  try {
    fs.mkdirSync(replyDir, { recursive: true });
    let { run, reply } = await runOnce();
    // A conversation the CLI no longer has (cleared, another machine): start it over with the whole history.
    // Not after a timeout: that turn already used its whole time, and the session may still be fine.
    if (!reply && !run.aborted && !run.timedOut && plan.session?.resume) {
      if (plan.key) rememberChatSession(target.outputFolder, plan.key, undefined);
      plan = chatPlan(target.adapter, messages, new Map(), randomUUID);
      fullPrompt = withChatReply(chatPrompt(plan.messages), replyPath);
      ({ run, reply } = await runOnce());
    }
    if (reply && plan.key && plan.session) rememberChatSession(target.outputFolder, plan.key, plan.session.id);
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
    const changed = await endChanges();
    if (reply) stream.markdown(reply + editNote + changed.note);
    else stream.markdown(`\n**${error}**\n${editNote}${changed.note}`);
    if (changed.changes.length) offerChangeActions(stream);
    return reply;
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

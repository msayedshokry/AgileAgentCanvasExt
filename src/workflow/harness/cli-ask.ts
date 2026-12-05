// ─── One question to an agent CLI ────────────────────────────────────────────
// Ask the board's agent CLI (Claude Code, Codex, Gemini, …) for one answer and
// get the text back, for features like "Build with AI" that need a reply, not
// a run. The CLI starts in an empty temporary folder with the sandboxed
// posture, so it can only write there, and is told to write its answer to a
// file in it: that works the same for every CLI, whatever it prints.

import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { withStreamArgs, type HarnessAdapter, type PermissionPosture } from './harness-adapters';
import { buildCommandLine, type LaunchSpec, type ShellKind } from './shell-command';

export const CLI_ASK_TIMEOUT_MS = 3 * 60_000;
const ANSWER_FILE = 'answer.json';

export interface CliAskOptions {
  readonly adapter: HarnessAdapter;
  /** Resolved executable for the adapter. */
  readonly binary: string;
  readonly prompt: string;
  readonly timeoutMs?: number;
  /** Stops the CLI (the user pressed Stop); the result is then an error. */
  readonly signal?: AbortSignal;
  /** Called once the CLI ends, before its folder is removed (to record the run). */
  readonly onFinished?: (info: { readonly run: CliRun; readonly workspaceDir: string; readonly promptChars: number }) => void;
  readonly platform?: NodeJS.Platform;
}

export type CliAskResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: string };

/** The prompt plus where to write the answer. */
export function withAnswerFile(prompt: string, answerPath: string): string {
  return `${prompt}\n\nWrite your answer (only the JSON object) to this file, creating it: ${answerPath.replace(/\\/g, '/')}\nDo not create or change any other file. Do not run commands.`;
}

/** The launch for one question, with the prompt delivered the way the adapter expects. */
export function askLaunch(adapter: HarnessAdapter, binary: string, dir: string): LaunchSpec {
  return sandboxedLaunch(adapter, binary, path.join(dir, 'prompt.md'), path.join(dir, ANSWER_FILE), dir);
}

/** The adapter's launch (sandboxed unless told), with the prompt on stdin for stdin CLIs. */
function sandboxedLaunch(adapter: HarnessAdapter, binary: string, promptFile: string, resultPath: string, workspaceDir: string, posture: PermissionPosture = 'sandboxed', stream = false, session?: CliRunOptions['session'], model?: string): LaunchSpec {
  const built = adapter.buildLaunch({ binary, promptFile, resultPath, posture, workspaceDir, ...(session && adapter.sessionResume ? { session } : {}), ...(model ? { model } : {}) });
  const spec = stream && adapter.streamArgs ? { ...built, args: withStreamArgs(built.args, adapter.streamArgs) } : built;
  return adapter.delivery === 'stdin' ? { ...spec, stdinFile: promptFile } : spec;
}

/** Stop the shell and the CLI under it (killing only the shell leaves the CLI running). */
function killTree(child: cp.ChildProcess, platform: NodeJS.Platform): void {
  if (child.pid === undefined) return;
  if (platform === 'win32') {
    // Synchronous, so the tree is gone before the caller moves on.
    cp.spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 10_000 });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

function shellFor(platform: NodeJS.Platform): { kind: ShellKind; exe: string; args: (line: string) => string[] } {
  return platform === 'win32'
    ? { kind: 'powershell', exe: 'powershell.exe', args: (line) => ['-NoProfile', '-NonInteractive', '-Command', line] }
    : { kind: 'posix', exe: '/bin/sh', args: (line) => ['-c', line] };
}

/** How one CLI run ended. */
export interface CliRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  /** Stopped through the signal (a deleted or retried plan, say). */
  readonly aborted: boolean;
}

export interface CliRunOptions {
  readonly adapter: HarnessAdapter;
  readonly binary: string;
  /** Where the prompt is; the adapter decides how the CLI gets it. */
  readonly promptFile: string;
  /** The file the CLI is told to write. */
  readonly resultPath: string;
  /** The folder the CLI runs in, and the only one the sandbox lets it write. */
  readonly workspaceDir: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  /** Everything the CLI prints, as it prints it (stdout and stderr). */
  readonly onOutput?: (text: string) => void;
  /** Card-run permissions for work in the project (chat); sandboxed by default. */
  readonly posture?: PermissionPosture;
  readonly platform?: NodeJS.Platform;
  /**
   * Ask CLIs with `streamArgs` to report each step as a JSON event line
   * (read them with stream-view.ts); others print as usual.
   */
  readonly stream?: boolean;
  /** Conversation to start or continue, for adapters with `sessionResume` (the chat). */
  readonly session?: { readonly id: string; readonly resume: boolean };
  /** The model the user picked for this agent (a team agent's own setting); absent: the CLI's default. */
  readonly model?: string;
  /**
   * The folder is a private scratch folder, not a project: stop git (and CLIs
   * that use it, like OpenCode's snapshots) from taking a repo above it, such
   * as a stray one in the temp folder or a dotfiles home, as the project.
   */
  readonly isolateGit?: boolean;
}

/** Run the CLI once (sandboxed unless told), in the background. Never throws. */
export function runCli(opts: CliRunOptions): Promise<CliRun> {
  const platform = opts.platform ?? process.platform;
  const shell = shellFor(platform);
  const line = buildCommandLine(sandboxedLaunch(opts.adapter, opts.binary, opts.promptFile, opts.resultPath, opts.workspaceDir, opts.posture, opts.stream, opts.session, opts.model), shell.kind);
  return new Promise<CliRun>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child: cp.ChildProcess | undefined;
    const finish = (code: number | null, timedOut: boolean, aborted: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderr, timedOut, aborted });
    };
    // On timeout or abort, answer now: a CLI holding the pipes open would delay 'close'.
    const stop = (timedOut: boolean) => { if (child) killTree(child, platform); finish(null, timedOut, !timedOut); };
    const onAbort = () => stop(false);
    const timer = setTimeout(() => stop(true), opts.timeoutMs);
    if (opts.signal?.aborted) { finish(null, false, true); return; }
    opts.signal?.addEventListener('abort', onAbort);
    try {
      // Its own process group on posix, so a timeout can stop the whole tree.
      const env = opts.isolateGit ? { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(opts.workspaceDir)) } : undefined;
      child = cp.spawn(shell.exe, shell.args(line), { cwd: opts.workspaceDir, windowsHide: true, detached: platform !== 'win32', ...(env ? { env } : {}) });
    } catch (err) {
      stderr = err instanceof Error ? err.message : String(err);
      finish(null, false, false);
      return;
    }
    const output = (text: string) => { try { opts.onOutput?.(text); } catch { /* a listener never stops the run */ } };
    child.stdout?.on('data', (d) => { stdout += String(d); output(String(d)); });
    child.stderr?.on('data', (d) => { stderr += String(d); output(String(d)); });
    child.on('error', (err) => { stderr += err.message; });
    child.on('close', (code) => finish(code, false, false));
  });
}

/** Terminal colour and cursor codes, which CLIs print even into a pipe. */
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g');

/** Text without terminal colour and cursor codes. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, '');
}

/** A log line that starts with an ISO timestamp (`2026-11-28T21:14:24.022Z ERROR …`). */
const TIMESTAMPED_LOG = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * What a failed CLI said, short enough for a message: its first error line
 * (CLIs print a stack trace or more chatter after it), else its last lines.
 * Colour codes, stack frames and timestamped internal log lines (Codex logs
 * its MCP servers' errors that way) are dropped; a JSON error gives its message.
 */
/** Shells' "no such command" messages (PowerShell, cmd, sh). */
const NOT_FOUND = /is not recognized as (?:the name of a cmdlet|an internal or external command)|command not found|No such file or directory.*(?:spawn|exec)|\bENOENT\b/i;

export function failureDetail(run: CliRun): string {
  const all = stripAnsi(run.stderr || run.stdout);
  // The shell could not find the CLI: say that plainly, not PowerShell's CategoryInfo lines.
  if (NOT_FOUND.test(all)) return 'the CLI was not found. Install it, or pick another agent in the board\'s agent chip.';
  const lines = all.split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^at\s/.test(l) && !TIMESTAMPED_LOG.test(l));
  const errorLine = lines.find((l) => /\berror\b/i.test(l));
  const jsonMessage = errorLine?.match(/"message"\s*:\s*"((?:[^"\\]|\\.)+)"/)?.[1];
  return (jsonMessage ?? errorLine ?? lines.slice(-3).join(' ')).slice(0, 300);
}

export interface CliAskInOptions extends CliAskOptions {
  /** The folder the CLI runs in and reads (a card's code). */
  readonly workspaceDir: string;
  /** Where the prompt and answer files go: a folder the CLI may write in that folder's sandbox. */
  readonly answerDir: string;
  readonly model?: string;
}

/**
 * Ask once in a given folder (a teammate reading a card's code). The prompt
 * and answer files are written in `answerDir` and removed afterwards; the
 * caller guards the folder itself. Never throws.
 */
export async function askCliIn(opts: CliAskInOptions): Promise<CliAskResult> {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const answerPath = path.join(opts.answerDir, `consult-${stamp}.json`);
  const promptFile = path.join(opts.answerDir, `consult-${stamp}.md`);
  const timeoutMs = opts.timeoutMs ?? CLI_ASK_TIMEOUT_MS;
  try {
    fs.mkdirSync(opts.answerDir, { recursive: true });
    const fullPrompt = withAnswerFile(opts.prompt, answerPath);
    fs.writeFileSync(promptFile, fullPrompt, 'utf-8');
    const run = await runCli({
      adapter: opts.adapter, binary: opts.binary, promptFile, resultPath: answerPath, workspaceDir: opts.workspaceDir,
      timeoutMs, signal: opts.signal, platform: opts.platform, ...(opts.model ? { model: opts.model } : {}),
    });
    try { opts.onFinished?.({ run, workspaceDir: opts.workspaceDir, promptChars: fullPrompt.length }); } catch { /* recording never fails the answer */ }
    return answerOf(opts.adapter, run, answerPath, timeoutMs, true);
  } catch (err) {
    return { ok: false, error: `${opts.adapter.label} could not be started: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    for (const f of [answerPath, promptFile]) { try { fs.rmSync(f, { force: true }); } catch { /* best effort */ } }
  }
}

/**
 * The answer: the answer file, else (unless `fileOnly`) what the CLI printed.
 * `fileOnly` for consults: a CLI can print an error and still exit 0 (Claude
 * Code on an API refusal), and that must never pass as a teammate's answer.
 */
function answerOf(adapter: HarnessAdapter, run: CliRun, answerPath: string, timeoutMs: number, fileOnly = false): CliAskResult {
  if (run.aborted) return { ok: false, error: `${adapter.label} was stopped.` };
  if (fs.existsSync(answerPath)) return { ok: true, text: fs.readFileSync(answerPath, 'utf-8') };
  if (run.timedOut) return { ok: false, error: `${adapter.label} did not answer within ${Math.round(timeoutMs / 1000)} seconds.` };
  if (!fileOnly && run.code === 0 && run.stdout.trim()) return { ok: true, text: run.stdout };
  const detail = failureDetail(run);
  return { ok: false, error: `${adapter.label} gave no answer${detail ? `: ${detail}` : '.'}` };
}

/** Ask once; resolves with the answer file's text (or what the CLI printed). Never throws. */
export async function askCli(opts: CliAskOptions): Promise<CliAskResult> {
  let dir: string;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-ask-'));
  } catch (err) {
    return { ok: false, error: `${opts.adapter.label} could not be started: ${err instanceof Error ? err.message : String(err)}` };
  }
  const answerPath = path.join(dir, ANSWER_FILE);
  const promptFile = path.join(dir, 'prompt.md');
  const timeoutMs = opts.timeoutMs ?? CLI_ASK_TIMEOUT_MS;
  try {
    const fullPrompt = withAnswerFile(opts.prompt, answerPath);
    fs.writeFileSync(promptFile, fullPrompt, 'utf-8');
    const run = await runCli({ adapter: opts.adapter, binary: opts.binary, promptFile, resultPath: answerPath, workspaceDir: dir, timeoutMs, signal: opts.signal, platform: opts.platform, isolateGit: true });
    try { opts.onFinished?.({ run, workspaceDir: dir, promptChars: fullPrompt.length }); } catch { /* recording never fails the answer */ }
    return answerOf(opts.adapter, run, answerPath, timeoutMs);
  } catch (err) {
    return { ok: false, error: `${opts.adapter.label} could not be started: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    // A just-killed CLI can hold the folder for a moment on Windows; a leftover
    // temp folder is harmless, so cleanup never fails the answer.
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* best effort */ }
  }
}

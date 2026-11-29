// ─── Opening the chat ────────────────────────────────────────────────────────
// Canvas buttons and commands send `@agileagentcanvas …` messages to the
// editor's chat, where the participant runs on the board's agent (the agent
// chip is the one place to choose it). Editors with their own chat (Cursor,
// Windsurf, Antigravity, Oh My Pi) get it there. When nothing can take the
// message, it is copied to the clipboard and the result says so.
//
// Also home to two small helpers other code uses: a PATH probe for agent
// CLIs, and shell quoting for terminal command lines.

import * as cp from 'child_process';
import * as vscode from 'vscode';
import { sendSimplePrompt } from '../antigravity/antigravity-orchestrator';
import { createLogger } from '../utils/logger';

const logger = createLogger('chat-bridge');

/** Where a message can open: the editor's chat, or a host editor's own chat. */
export type ChatProviderId = 'copilot' | 'cursor' | 'windsurf' | 'antigravity' | 'omp';

interface HostChat {
  readonly label: string;
  /** executeCommand arguments that open the chat with the message filled in. */
  readonly withQuery?: (query: string) => [string, ...unknown[]];
  /** executeCommand arguments that only open the chat (the message goes to the clipboard). */
  readonly openOnly?: () => [string, ...unknown[]];
}

const HOST_CHATS: Readonly<Record<ChatProviderId, HostChat>> = {
  copilot: {
    label: 'Chat',
    withQuery: (q) => ['workbench.action.chat.open', { query: q }],
    openOnly: () => ['workbench.action.chat.open'],
  },
  cursor: { label: 'Cursor', openOnly: () => ['cursor.chat.open'] },
  windsurf: { label: 'Windsurf', openOnly: () => ['windsurf.openChat'] },
  antigravity: { label: 'Antigravity' }, // its own path, see openChatWithResult
  omp: { label: 'Oh My Pi (OMP)', withQuery: (q) => ['omp.sendPrompt', q], openOnly: () => ['omp.openPanel'] },
};

// ─── Logger ──────────────────────────────────────────────────────────────────

let _log: (msg: string) => void = (msg) => logger.debug(msg);

/** Set by extension.ts after the output channel exists. */
export function setChatBridgeLogger(fn: (msg: string) => void): void {
  _log = fn;
}

function log(msg: string): void {
  _log(`[chat-bridge] ${msg}`);
}

// ─── Host detection ──────────────────────────────────────────────────────────

const HOST_SENTINELS: ReadonlyArray<[string, ChatProviderId]> = [
  ['antigravity.sendTextToChat', 'antigravity'],
  ['antigravity.prioritized.chat.openNewConversation', 'antigravity'],
  ['cursor.chat.open', 'cursor'],
  ['cursorRules.open', 'cursor'],
  ['windsurf.openChat', 'windsurf'],
  ['windsurf.cascade.focus', 'windsurf'],
  ['omp.openPanel', 'omp'],
  ['omp.sendPrompt', 'omp'],
  ['oh-my-pi.openChat', 'omp'],
];

/** The editor's own chat: Cursor, Windsurf, Antigravity or OMP when present, else VS Code's chat. */
export async function detectHostChat(): Promise<ChatProviderId> {
  try {
    const commands = new Set(await vscode.commands.getCommands(false));
    const hit = HOST_SENTINELS.find(([command]) => commands.has(command));
    if (hit) return hit[1];
  } catch (err) {
    log(`detectHostChat: getCommands() threw: ${err}`);
  }
  const app = (vscode.env.appName ?? '').toLowerCase();
  if (app.includes('cursor')) return 'cursor';
  if (app.includes('windsurf')) return 'windsurf';
  if (app.includes('antigravity')) return 'antigravity';
  return 'copilot';
}

// ─── openChat ────────────────────────────────────────────────────────────────

export interface OpenChatOptions {
  /** A specific chat (the board's plans ask for VS Code's); else the host's. */
  provider?: ChatProviderId;
  /** The message to fill in. */
  query?: string;
}

export interface OpenChatResult {
  ok: boolean;
  provider: ChatProviderId;
  fallback: 'none' | 'clipboard';
  /** Why the message did not land in a chat, or what the user must do. */
  message?: string;
}

/** Open the chat with an optional message; shows `message` when there is one. */
export async function openChat(queryOrOptions?: string | OpenChatOptions): Promise<boolean> {
  const opts: OpenChatOptions = typeof queryOrOptions === 'string' ? { query: queryOrOptions } : (queryOrOptions ?? {});
  const result = await openChatWithResult(opts);
  if (result.message) void vscode.window.showInformationMessage(result.message, 'OK');
  return result.ok;
}

/** Open the chat; never throws. */
export async function openChatWithResult(opts: OpenChatOptions = {}): Promise<OpenChatResult> {
  const provider = opts.provider ?? await detectHostChat();
  const query = opts.query;
  log(`openChat → ${provider}${query ? ` "${query.slice(0, 60)}${query.length > 60 ? '…' : ''}"` : ''}`);
  const host = HOST_CHATS[provider];

  if (provider === 'antigravity' && query) {
    const sent = await sendSimplePrompt(query).catch(() => false);
    return sent
      ? { ok: true, provider, fallback: 'none' }
      : clipboardFallback(query, provider, 'Could not send to Antigravity — the message is on the clipboard.');
  }
  if (query && host.withQuery) {
    try {
      const [id, ...rest] = host.withQuery(query);
      await vscode.commands.executeCommand(id, ...rest);
      return { ok: true, provider, fallback: 'none' };
    } catch (err) {
      log(`[${provider}] could not open with the message: ${err}`);
    }
  }
  if (host.openOnly) {
    try {
      const [id, ...rest] = host.openOnly();
      await vscode.commands.executeCommand(id, ...rest);
      if (!query) return { ok: true, provider, fallback: 'none' };
      await vscode.env.clipboard.writeText(query);
      return { ok: true, provider, fallback: 'clipboard', message: `${host.label} opened — the message is on the clipboard; paste it and press Enter.` };
    } catch (err) {
      log(`[${provider}] could not open: ${err}`);
    }
  }
  return clipboardFallback(query, provider, `Could not open ${host.label} — the message is on the clipboard.`);
}

async function clipboardFallback(query: string | undefined, provider: ChatProviderId, message: string): Promise<OpenChatResult> {
  if (query) await Promise.resolve(vscode.env.clipboard.writeText(query)).catch(() => undefined);
  return { ok: false, provider, fallback: 'clipboard', message };
}

// ─── PATH probing (agent CLIs) ───────────────────────────────────────────────

/** Run a command synchronously; its trimmed stdout on success. */
function spawnSyncTrimmed(command: string, args: string[], extra?: cp.SpawnSyncOptions): string | undefined {
  const base: cp.SpawnSyncOptions = { encoding: 'utf-8', timeout: 5000, windowsHide: true, ...extra };
  const attempts: Array<[string, boolean]> = [[command, false]];
  if (process.platform === 'win32') for (const ext of ['.cmd', '.ps1', '.bat']) attempts.push([command + ext, false]);
  attempts.push([command, true]);
  for (const [cmd, shell] of attempts) {
    try {
      const result = cp.spawnSync(cmd, args, { ...base, shell });
      if (result.status === 0 && result.stdout) return (result.stdout as string).trim();
    } catch { /* next attempt */ }
  }
  return undefined;
}

/** True when the command resolves to an executable on PATH (`where` / `which`). */
export function resolveCliOnPath(command: string): boolean {
  try {
    const found = spawnSyncTrimmed(process.platform === 'win32' ? 'where' : 'which', [command], { shell: true });
    return !!found && found.split(/\r?\n/).some((l) => l.trim());
  } catch (err) {
    log(`resolveCliOnPath(${command}) threw: ${err}`);
    return false;
  }
}

// ─── Shell quoting (terminal command lines) ─────────────────────────────────

/** True when the user's default shell is PowerShell (quoting differs). */
export function isPowerShell(): boolean {
  const shell = (vscode.env.shell ?? '').toLowerCase();
  return shell.includes('powershell') || shell.includes('pwsh');
}

/**
 * One literal argument for the user's shell: safe words pass through; POSIX
 * gets single quotes ('\'' for an embedded quote); PowerShell gets double
 * quotes with `$`, backtick and `"` backtick-escaped.
 */
export function shellQuote(s: string): string {
  if (s === '') return "''";
  if (/^[A-Za-z0-9_\-./:=]+$/.test(s)) return s;
  if (isPowerShell()) return '"' + s.replace(/[$"`]/g, '`$&') + '"';
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

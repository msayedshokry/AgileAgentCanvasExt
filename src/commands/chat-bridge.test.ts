// Opening the chat: canvas buttons and commands go to the editor's chat
// (where @agileagentcanvas runs on the board's agent), or a host editor's own
// chat; shell quoting for terminal command lines.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as vscode from 'vscode';

vi.mock('vscode', () => ({
  window: { showInformationMessage: vi.fn() },
  commands: {
    getCommands: vi.fn().mockResolvedValue([]),
    executeCommand: vi.fn().mockResolvedValue(undefined),
  },
  env: {
    appName: 'Visual Studio Code',
    shell: '/bin/bash',
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  },
}));
vi.mock('../antigravity/antigravity-orchestrator', () => ({ sendSimplePrompt: vi.fn().mockResolvedValue(true) }));

import { sendSimplePrompt } from '../antigravity/antigravity-orchestrator';
import { detectHostChat, isPowerShell, openChat, openChatWithResult, shellQuote } from './chat-bridge';

const commandsAre = (list: string[]) => vi.mocked(vscode.commands.getCommands).mockResolvedValue(list);

beforeEach(() => {
  vi.clearAllMocks();
  commandsAre([]);
  Object.assign(vscode.env, { appName: 'Visual Studio Code', shell: '/bin/bash' });
});

describe('opening the chat', () => {
  it("opens the editor's chat with the message filled in", async () => {
    expect(await openChatWithResult({ query: '@agileagentcanvas /refine S-1.2' })).toEqual({ ok: true, provider: 'copilot', fallback: 'none' });
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('workbench.action.chat.open', { query: '@agileagentcanvas /refine S-1.2' });
  });

  it("uses a host editor's own chat: Cursor opens and the message goes to the clipboard", async () => {
    commandsAre(['cursor.chat.open']);
    const result = await openChatWithResult({ query: '@agileagentcanvas /status' });
    expect(result).toMatchObject({ ok: true, provider: 'cursor', fallback: 'clipboard' });
    expect(result.message).toContain('on the clipboard');
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('cursor.chat.open');
    expect(vscode.env.clipboard.writeText).toHaveBeenCalledWith('@agileagentcanvas /status');
  });

  it('sends to Antigravity through its own prompt API', async () => {
    commandsAre(['antigravity.sendTextToChat']);
    expect(await openChatWithResult({ query: 'hi' })).toEqual({ ok: true, provider: 'antigravity', fallback: 'none' });
    expect(sendSimplePrompt).toHaveBeenCalledWith('hi');
  });

  it("honours an explicit chat (the board asks for VS Code's)", async () => {
    commandsAre(['cursor.chat.open']);
    expect((await openChatWithResult({ provider: 'copilot', query: 'plan it' })).provider).toBe('copilot');
  });

  it('puts the message on the clipboard, and says so, when no chat opens', async () => {
    vi.mocked(vscode.commands.executeCommand).mockRejectedValue(new Error('no chat'));
    const result = await openChatWithResult({ query: 'hello' });
    expect(result).toMatchObject({ ok: false, provider: 'copilot', fallback: 'clipboard' });
    expect(vscode.env.clipboard.writeText).toHaveBeenCalledWith('hello');
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);
  });

  it('openChat shows the note when there is one', async () => {
    commandsAre(['windsurf.openChat']);
    expect(await openChat('@agileagentcanvas /help')).toBe(true);
    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('Windsurf opened'), 'OK');
  });

  it("knows the host from the editor's name when no command gives it away", async () => {
    Object.assign(vscode.env, { appName: 'Cursor' });
    expect(await detectHostChat()).toBe('cursor');
    Object.assign(vscode.env, { appName: 'Visual Studio Code' });
    expect(await detectHostChat()).toBe('copilot');
  });

  it('never sends a message to a CLI in a terminal: there is no such route any more', async () => {
    commandsAre(['claude.openChat', 'claude-code.openChat']);
    expect((await openChatWithResult({ query: '@agileagentcanvas /dev S-1' })).provider).toBe('copilot');
  });
});

describe('shellQuote — cross-shell quoting', () => {
  beforeEach(() => {
    Object.assign(vscode.env, { shell: '/bin/bash' });
  });

  // ── Safe ASCII passes through untouched on both shells ─────────────────
  it('returns safe ASCII identifier unquoted on bash', () => {
    expect(shellQuote('claude')).toBe('claude');
    expect(shellQuote('--permission-mode')).toBe('--permission-mode');
    expect(shellQuote('-p')).toBe('-p');
    expect(shellQuote('json')).toBe('json');
    expect(shellQuote('claude-code/feature/g3')).toBe('claude-code/feature/g3');
  });

  it('returns safe ASCII identifier unquoted on PowerShell', () => {
    Object.assign(vscode.env, { shell: 'pwsh.exe' });
    expect(shellQuote('claude')).toBe('claude');
    expect(shellQuote('--permission-mode')).toBe('--permission-mode');
    expect(shellQuote('json')).toBe('json');
  });

  // ── Strings needing quoting: bash gets '...' ────────────────────────────
  it('wraps with POSIX single quotes on bash for strings with spaces or special chars', () => {
    expect(shellQuote('hello world')).toBe("'hello world'");
    // `a.b/c_d` is wholly in the safe-ASCII regex `[A-Za-z0-9_\\-./:=]`
    // (every char is a class member — letters under `[A-Za-z]` include
    //  uppercase `D`, plus digits, dot, slash, underscore) so it passes through
    // unquoted. This is the over-quoting-drift guard.
    expect(shellQuote('a.b/c_d')).toBe('a.b/c_d');
    // `@` is NOT in the safe-ASCII regex → triggers single-quote wrapping.
    expect(shellQuote('hello @world')).toBe("'hello @world'");
    // POSIX single-quote escape: ' inside '...' needs '\'' pattern
    const quoted = shellQuote("it's");
    expect(quoted[0]).toBe("'");                      // starts with '
    expect(quoted[quoted.length - 1]).toBe("'");      // ends with '
    expect(quoted).toContain("it");                    // contains the text
    expect(quoted).toContain("s");
    expect(quoted.length).toBeGreaterThan(6);           // has shell-escaped form
  });

  // ── Same strings on PowerShell: double quote + backtick escape ──────────
  it('wraps with double quotes on PowerShell for strings with spaces', () => {
    Object.assign(vscode.env, { shell: 'pwsh.exe' });
    expect(shellQuote('hello world')).toBe('"hello world"');
  });

  it('escapes $, " and ` in PowerShell double-quote mode', () => {
    Object.assign(vscode.env, { shell: 'pwsh' });
    // `$` would otherwise expand as a variable inside PowerShell double quotes.
    expect(shellQuote('$abc')).toBe('"`$abc"');
    // `"` would otherwise close the string prematurely.
    expect(shellQuote('a"b')).toBe('"a`"b"');
    // `` ` `` would otherwise be a PowerShell escape-sequence trigger.
    expect(shellQuote('a`b')).toBe('"a``b"');
    // Mixed — `$x "y" \`z` becomes backtick-prefixed per char that needs
    // escape, then wrapped in double quotes. The expected literal contains
    // NO `\\` escapes — the implementation emits a single ` before each
    // `$`, `"`, or `` ` ``, and a literal `\` is treated by PowerShell as
    // a printable character inside double-quoted strings (no escape
    // prose), so emitting `\\` in the cmdLine would be wrong on PowerShell.
    expect(shellQuote('$x "y" `z')).toBe('"`$x `"y`" ``z"');
  });

  it('does NOT escape single quotes inside PowerShell mode (they are literal in "...")', () => {
    Object.assign(vscode.env, { shell: 'pwsh.exe' });
    // PowerShell double quotes treat ' as a literal — no escaping needed,
    // unlike POSIX single quotes where ' inside ' is a problem.
    expect(shellQuote("it's")).toBe('"it\'s"');
  });

  it('handles empty string identically on both shells', () => {
    expect(shellQuote('')).toBe("''");
    Object.assign(vscode.env, { shell: 'pwsh.exe' });
    expect(shellQuote('')).toBe("''");
  });

  it('detects PowerShell from vscode.env.shell for the family of variants', () => {
    expect(isPowerShell()).toBe(false);
    (vscode.env as { shell: string }).shell = '/bin/bash';
    expect(isPowerShell()).toBe(false);
    (vscode.env as { shell: string }).shell = '/usr/bin/zsh';
    expect(isPowerShell()).toBe(false);
    (vscode.env as { shell: string }).shell = 'powershell.exe';
    expect(isPowerShell()).toBe(true);
    (vscode.env as { shell: string }).shell = 'C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe';
    expect(isPowerShell()).toBe(true);
    (vscode.env as { shell: string }).shell = '/usr/local/bin/pwsh';
    expect(isPowerShell()).toBe(true);
    (vscode.env as { shell: string }).shell = 'pwsh.exe';
    expect(isPowerShell()).toBe(true);
  });
});

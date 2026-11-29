// ─── Installed agent CLIs as VS Code language models ─────────────────────────
// VS Code sends no chat message, not even to @agileagentcanvas, unless a
// language model is available ("Language model unavailable"). So the agent
// CLIs installed here (Claude Code, Codex, OpenCode, Pi, …) are offered as
// models in the chat's model picker. Each answers through the same headless
// run as the chat (harness-chat.ts), in the open project, with its own sign-in:
// the extension keeps no keys. They also work in VS Code's own Ask chat, and in
// Agent mode: there the CLI does the work itself, with its own tools, in the
// open project, and replies in text (VS Code's tool list is not used).

import * as vscode from 'vscode';
import { HARNESS_ADAPTERS, type HarnessAdapter } from '../workflow/harness/harness-adapters';
import { agentRunBlockReason, isOnPathCached, resolveEffectivePosture } from '../workflow/harness/board-harness';
import { getOutputFolder } from '../workflow/kanban-verdict';
import { runHarnessChatTurn, type ChatMessageLike } from './harness-chat';
import { saveAttachment } from './chat-attachments';

/** Vendor id, also declared under `languageModelChatProviders` in package.json. */
export const CLI_MODEL_VENDOR = 'agileagentcanvas';
/** Generous: the CLI manages its own context window. */
const MAX_INPUT_TOKENS = 200_000;
const MAX_OUTPUT_TOKENS = 32_000;

interface CliModel extends vscode.LanguageModelChatInformation {
  readonly adapter: HarnessAdapter;
  readonly binary: string;
}

/** The installed agent CLIs, as models. */
export function installedCliModels(onPath: (binary: string) => boolean = isOnPathCached): CliModel[] {
  return HARNESS_ADAPTERS.flatMap((adapter) => {
    const binary = adapter.binaries.find((b) => onPath(b));
    return binary ? [{
      id: adapter.id,
      name: adapter.label,
      family: adapter.id,
      version: '1',
      detail: 'Installed agent',
      tooltip: `${adapter.label}, installed on this machine, answering with its own sign-in and settings. Agile Agent Canvas keeps no API keys.`,
      maxInputTokens: MAX_INPUT_TOKENS,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      // Agent mode lists only models that can call tools; the CLI acts with its own.
      capabilities: { toolCalling: true, imageInput: true },
      adapter,
      binary,
    }] : [];
  });
}

type Part = { value?: unknown; callId?: unknown; content?: unknown; mimeType?: unknown; data?: unknown };

/** Saves an attached image (or other data) where the CLI can open it; returns its path. */
export type SaveData = (mimeType: string, data: Uint8Array) => string | undefined;

/** VS Code's request messages as plain chat messages (text, and tool results as text). */
export function toChatMessages(messages: readonly vscode.LanguageModelChatRequestMessage[], save?: SaveData): ChatMessageLike[] {
  return messages.map((m) => {
    const text = (m.content as readonly Part[]).map((p) => {
      if (typeof p.value === 'string') return p.value;
      if (save && typeof p.mimeType === 'string' && p.data instanceof Uint8Array && !p.mimeType.startsWith('text/') && !p.mimeType.includes('json')) {
        const file = save(p.mimeType, p.data);
        return file ? `[Attached ${p.mimeType}: ${file.replace(/\\/g, '/')}]` : `[An attached ${p.mimeType} was too large to pass on]`;
      }
      if (p.callId !== undefined && Array.isArray(p.content)) {
        return (p.content as Part[]).map((c) => (typeof c.value === 'string' ? c.value : '')).join('\n');
      }
      return '';
    }).filter(Boolean).join('\n');
    const assistant = m.role === vscode.LanguageModelChatMessageRole.Assistant;
    return { role: assistant ? 'assistant' : 'user', content: text };
  });
}

/** Said to the CLI in Agent mode, in place of VS Code's system prompt and tool list. */
export const AGENT_MODE_NOTE = "You are the agent in VS Code's Agent mode, working in the open project. Do the task yourself with your own tools (read, edit, run), then reply in plain text with what you did. VS Code's own tools are not available to you.";

/**
 * The messages the CLI sees. VS Code's system messages (its prompt, and in
 * Agent mode its tool instructions) are left out: the CLI has its own. In
 * Agent mode a short note says how to work instead.
 */
export function cliMessages(messages: readonly vscode.LanguageModelChatRequestMessage[], isAgentMode: boolean, save?: SaveData): ChatMessageLike[] {
  const { User, Assistant } = vscode.LanguageModelChatMessageRole;
  const kept = toChatMessages(messages.filter((m) => m.role === User || m.role === Assistant), save).filter((m) => m.content.trim());
  return isAgentMode ? [{ role: 'user', content: AGENT_MODE_NOTE }, ...kept] : kept;
}

/** Chat output as model output: the reply becomes text parts; progress lines stay out of it. */
function progressStream(progress: vscode.Progress<vscode.LanguageModelResponsePart>): vscode.ChatResponseStream {
  return {
    markdown: (value: string | vscode.MarkdownString) => progress.report(new vscode.LanguageModelTextPart(typeof value === 'string' ? value : value.value)),
    progress: () => undefined,
  } as unknown as vscode.ChatResponseStream;
}

export class CliModelProvider implements vscode.LanguageModelChatProvider<CliModel> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeLanguageModelChatInformation = this.changed.event;

  /** Ask VS Code to list the models again (after a CLI is installed). */
  refresh(): void {
    this.changed.fire();
  }

  provideLanguageModelChatInformation(): CliModel[] {
    return installedCliModels();
  }

  async provideLanguageModelChatResponse(
    model: CliModel,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const workspaceDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceDir) throw new Error(`Open a folder to use ${model.name}: it works in the open project.`);
    const blocked = agentRunBlockReason();
    if (blocked) throw new Error(blocked);
    await runHarnessChatTurn(
      { adapter: model.adapter, binary: model.binary, posture: await resolveEffectivePosture(), workspaceDir, outputFolder: getOutputFolder() },
      cliMessages(messages, (options?.tools?.length ?? 0) > 0, (mimeType, data) => saveAttachment(getOutputFolder(), { kind: 'data', mimeType, data })),
      progressStream(progress),
      token,
    );
  }

  async provideTokenCount(_model: CliModel, text: string | vscode.LanguageModelChatRequestMessage): Promise<number> {
    const chars = typeof text === 'string' ? text.length : toChatMessages([text])[0].content.length;
    return Math.ceil(chars / 4);
  }

  dispose(): void {
    this.changed.dispose();
  }
}

/** Offer the installed CLIs as models, where this VS Code can (1.104 and later). */
export function registerCliModels(context: vscode.ExtensionContext): void {
  const lm = vscode.lm as typeof vscode.lm & { registerLanguageModelChatProvider?: typeof vscode.lm.registerLanguageModelChatProvider };
  if (typeof lm.registerLanguageModelChatProvider !== 'function') return;
  const provider = new CliModelProvider();
  context.subscriptions.push(lm.registerLanguageModelChatProvider(CLI_MODEL_VENDOR, provider), provider);
}

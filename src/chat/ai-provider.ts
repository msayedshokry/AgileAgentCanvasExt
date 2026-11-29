import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { sendSimplePrompt } from '../antigravity/antigravity-orchestrator';
import { compressMessages } from '../integrations/headroom';
import { costTracker, estimateTokens, TokenUsage } from './cost-tracker';
import { errMsg } from '../utils/error';
import { runHarnessChatTurn, type HarnessChatTarget } from './harness-chat';

/**
 * Unified AI provider abstraction for AgileAgentCanvas.
 *
 * Priority order (when provider = 'auto'):
 *   1. VS Code Language Model API (works with Copilot, Continue, and any registered vscode.lm provider)
 *   2. Antigravity native command (if running inside Antigravity IDE)
 *   3. Oh My Pi (OMP) harness (if running inside the OMP-aware host)
 *
 * The extension keeps no API keys; the board's agents run on the installed
 * agent CLIs (src/workflow/harness/board-ask.ts).
 */

/**
 * Where chat answers come from. The extension keeps no API keys: VS Code's own
 * language models (Copilot or any other installed one), Antigravity or OMP.
 * The board's agents run on the installed agent CLIs instead (board-ask.ts).
 */
export type ProviderType = 'auto' | 'copilot' | 'antigravity' | 'omp' | 'harness';

export interface ChatMessage {
    role: 'user' | 'assistant' | 'system';
    content: string;
}

export interface StreamChunk {
    text: string;
    done: boolean;
}

/**
 * Optional parameters for streamChatResponse. Default behaviour is plain-text
 * streaming — the model may respond conversationally.
 */
export interface StreamOptions {
    /** Ask VS Code's model for JSON output (its responseFormat). Default false. */
    forceStructuredOutput?: boolean;
    /** Artifact ID for cost tracking. When set, costTracker.record() is
     *  called after each LLM completion so BudgetEnforcer can enforce caps. */
    artifactId?: string;
    /** Session ID for cost tracking (defaults to 'chat-session'). */
    sessionId?: string;
    /**
     * Workflow name (or ID) for cost tracking — audit gap #20/#42. When set,
     * the entry is tagged with `workflow:<name>` as the sessionId AND a
     * `workflow` field on the CostEntry, so the budget gauge and analytics
     * scripts can break spend down per-workflow instead of grouping every
     * call under the default 'chat-session' bucket. Use the human-readable
     * workflow name (e.g. "dev-story", "create-prd"), not a UUID.
     */
    workflow?: string;
}

/**
 * A unified model handle: a VS Code language model, or Antigravity / OMP,
 * which take the prompt into their own host.
 */
export interface BmadModel {
    /** Which provider backs this model */
    provider: ProviderType;
    /** The native VS Code LM handle (present only when provider is copilot/vscode-lm) */
    vscodeLm?: vscode.LanguageModelChat;
    /** For display / logging */
    label: string;
    /** The board's agent CLI, when the chat runs on it (provider 'harness'). */
    harness?: HarnessChatTarget;
}

// ─────────────────────────────────────────────────────────────────────────────
// Detection helpers
// ─────────────────────────────────────────────────────────────────────────────

function getConfig() {
    return vscode.workspace.getConfiguration('agileagentcanvas');
}

/**
 * Detect Antigravity by checking whether its commands are actually registered.
 * Checks for both the Agent Panel command (preferred) and the legacy chat command.
 */
async function isAntigravity(): Promise<boolean> {
    try {
        const all = await vscode.commands.getCommands(false);
        return all.includes('antigravity.sendPromptToAgentPanel')
            || all.includes('antigravity.sendTextToChat');
    } catch {
        return false;
    }
}
/**
 * Detect the Oh My Pi (OMP) harness by checking for its sentinel commands
 * or by matching the appName.
 */
async function isOmp(): Promise<boolean> {
    try {
        const all = await vscode.commands.getCommands(false);
        if (all.includes('omp.openPanel')
            || all.includes('omp.sendPrompt')
            || all.includes('oh-my-pi.openChat')) {
            return true;
        }
    } catch {
        // getCommands can fail in some test environments — fall through to appName
    }
    const appName = (vscode.env.appName ?? '').toLowerCase();
    return appName.includes('omp')
        || appName.includes('oh my pi')
        || appName.includes('oh-my-pi');
}

async function tryVsCodeLm(): Promise<vscode.LanguageModelChat | null> {
    try {
        const cfg = getConfig();
        const provider = cfg.get<ProviderType>('aiProvider', 'auto');

        // When provider is explicitly 'copilot' use the vendor filter; otherwise try anything.
        const selector: vscode.LanguageModelChatSelector =
            provider === 'copilot'
                ? { vendor: 'copilot' }
                : {};

        const models = await vscode.lm.selectChatModels(selector);
        if (models && models.length > 0) {
            // Prefer a model VS Code provides (Copilot …) over our own installed-agent
            // models (cli-model-provider.ts), which are offered for the chat picker.
            return models.find((m) => m.vendor !== 'agileagentcanvas') ?? models[0];
        }
    } catch {
        // vscode.lm not available in this host
    }
    return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public: select the best available model
// ─────────────────────────────────────────────────────────────────────────────

/** Providers that needed an API key in the extension; they were removed. */
export const REMOVED_PROVIDERS: readonly string[] = ['openai', 'anthropic', 'gemini', 'ollama'];

/** The configured provider, with one removed along with API keys read as auto. */
export function normalizeProvider(value: string | undefined): ProviderType {
    return value === 'copilot' || value === 'antigravity' || value === 'omp' ? value : 'auto';
}

export async function selectModel(): Promise<BmadModel | null> {
    const cfg = getConfig();
    // A provider removed with API keys (openai, anthropic, …) reads as auto.
    const provider = normalizeProvider(cfg.get<string>('aiProvider', 'auto'));

    // ── Explicit provider requested ──────────────────────────────────────────
    if (provider === 'antigravity') {
        return { provider: 'antigravity', label: 'Antigravity (Gemini Agent)' };
    }

    if (provider === 'omp') {
        return { provider: 'omp', label: 'Oh My Pi (OMP)' };
    }

    if (provider === 'copilot') {
        const lm = await tryVsCodeLm();
        if (lm) return { provider: 'copilot', vscodeLm: lm, label: `Copilot (${lm.name})` };
        return null;
    }

    // ── Auto-detect ──────────────────────────────────────────────────────────
    // 1. Try VS Code LM API (works with Copilot, Continue, etc.)
    const lm = await tryVsCodeLm();
    if (lm) return { provider: 'copilot', vscodeLm: lm, label: `VS Code LM (${lm.name})` };

    // 2. Try Antigravity native command
    if (await isAntigravity()) {
        return { provider: 'antigravity', label: 'Antigravity (Gemini Agent)' };
    }

    // 3. Try Oh My Pi (OMP) harness
    if (await isOmp()) {
        return { provider: 'omp', label: 'Oh My Pi (OMP)' };
    }

    return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public: send a request and stream the response
// ─────────────────────────────────────────────────────────────────────────────

export async function streamChatResponse(
    model: BmadModel,
    messages: ChatMessage[],
    stream: vscode.ChatResponseStream,
    token: vscode.CancellationToken,
    options: StreamOptions = {}
): Promise<string> {
    const { forceStructuredOutput = false } = options;

    // ── Headroom compression ────────────────────────────────────────────
    // Transparently compress messages before reaching the LLM.
    // Silently no-ops when Headroom isn't available (compressMessages handles all errors internally).
    const compressed = await compressMessages(messages, model.label);
    if (compressed.saved > 0) {
        messages = compressed.messages as ChatMessage[];
    }
    // ─────────────────────────────────────────────────────────────────────

    let full = '';
    // Audit gap #5/#23 — capture API-reported token usage from each provider.
    // When non-null and non-zero, prefer it over the local `estimateTokens()` heuristic.
    // Uses `Partial<TokenUsage>` so Anthropic's `cacheCreationTokens` flows through cleanly.
    let apiUsage: Partial<TokenUsage> | undefined;
    switch (model.provider) {
        case 'copilot': {
            const r = await streamVsCodeLm(model.vscodeLm!, messages, stream, token, forceStructuredOutput);
            full = r.text;
            apiUsage = r.usage;
            break;
        }
        case 'antigravity': {
            const r = await sendToAntigravity(messages, stream);
            full = r.text;
            // apiUsage stays undefined — work runs inside the Agent panel
            break;
        }
        case 'omp': {
            const r = await sendToOmp(messages, stream);
            full = r.text;
            // apiUsage stays undefined — work runs in the OMP harness
            break;
        }
        case 'harness':
            // The board's agent CLI: it records its run and cost itself.
            return model.harness ? runHarnessChatTurn(model.harness, messages, stream, token) : '';
        default:
            stream.markdown('**Error:** Unknown AI provider.\n');
            break;
    }

    // ── Cost tracking ────────────────────────────────────────────────────
    // Prefer API-reported usage (audit gap #5/#23). Fall back to the local
    // `estimateTokens()` heuristic only when the provider didn't report
    // (VS Code LM vendor without usage, network failure, or cross-process
    // providers like Antigravity / OMP that delegate to a separate host).
    // The `source` flag lets downstream analytics distinguish real vs
    // estimated costs in the budget gauge & cost-tracking.jsonl log.
    const safeInput = apiUsage?.inputTokens ?? 0;
    const safeOutput = apiUsage?.outputTokens ?? 0;
    const haveApiUsage = safeInput > 0 || safeOutput > 0;
    if (full || haveApiUsage) {
        try {
            const inputTokens = haveApiUsage
                ? safeInput
                : messages.reduce((sum, m) => sum + estimateTokens(m.content ?? '', false, model.label), 0);
            const outputTokens = haveApiUsage
                ? safeOutput
                : estimateTokens(full, true, model.label);
            // Audit gap #20/#42 — per-workflow cost breakdown. When the call site
            // names a workflow, use `workflow:<name>` as the sessionId so the
            // budget gauge and cost-tracking.jsonl logs can group spend by
            // workflow. The raw name is also persisted on the CostEntry for
            // downstream analytics.
            const sessionId = options.workflow
                ? `workflow:${options.workflow}`
                : (options.sessionId ?? 'chat-session');
            costTracker.record(
                sessionId,
                model.label,
                {
                    inputTokens,
                    outputTokens,
                    cacheReadTokens: apiUsage?.cacheReadTokens,
                    cacheCreationTokens: apiUsage?.cacheCreationTokens,
                },
                options.artifactId,
                haveApiUsage ? 'api' : 'estimate',
                options.workflow,
            );
        } catch {
            // Best-effort — never block the response on tracking failures
        }
    }

    return full;
}

/**
 * Convenience wrapper used by chat-participant for backward compatibility.
 * Returns a BmadModel or null (same semantics as the old getModel()).
 */
export async function getModel(): Promise<BmadModel | null> {
    return selectModel();
}
// ─────────────────────────────────────────────────────────────────────────────
// VS Code Language Model API (Copilot / Continue / any registered provider)
// ─────────────────────────────────────────────────────────────────────────────

async function streamVsCodeLm(
    lm: vscode.LanguageModelChat,
    messages: ChatMessage[],
    stream: vscode.ChatResponseStream,
    token: vscode.CancellationToken,
    forceStructuredOutput: boolean
): Promise<{ text: string; usage?: { inputTokens?: number; outputTokens?: number } }> {
    const vsMessages = messages.map(m =>
        m.role === 'assistant'
            ? vscode.LanguageModelChatMessage.Assistant(m.content)
            : vscode.LanguageModelChatMessage.User(m.content)
    );

    let full = '';
    let response: vscode.LanguageModelChatResponse;
    if (forceStructuredOutput) {
        try {
            response = await lm.sendRequest(vsMessages, {
                responseFormat: { type: 'json_object' } as unknown as undefined,
            } as vscode.LanguageModelChatRequestOptions, token);
        } catch (e: unknown) {
            const msg = errMsg(e);
            if (msg.includes('Unsupported') || msg.includes('unsupported') ||
                msg.includes('responseFormat') || msg.includes('not supported')) {
                console.warn('[aac] responseFormat not supported, falling back:', e);
                response = await lm.sendRequest(vsMessages, {}, token);
            } else {
                throw e;
            }
        }
    } else {
        response = await lm.sendRequest(vsMessages, {}, token);
    }
    for await (const chunk of response.text) {
        if (token.isCancellationRequested) break;
        stream.markdown(chunk);
        full += chunk;
    }
    // ── Capture API-reported token usage (audit gap #5/#23) ─────────────
    // VS Code LM `LanguageModelChatResponse` does NOT expose `.usage` in the
    // public TS API — some vendors (Copilot, newer Continue) DO attach it at
    // runtime. Duck-type through `unknown` to read it when present; if the
    // vendor doesn't implement it, gracefully fall back to local estimation.
    let usage: { inputTokens?: number; outputTokens?: number } | undefined;
    try {
        const duckResponse = response as unknown as {
            usage?: { promptTokens?: number; completionTokens?: number }
                  | Promise<{ promptTokens?: number; completionTokens?: number }>;
        };
        if (duckResponse.usage) {
            const u = await Promise.resolve(duckResponse.usage);
            usage = {
                inputTokens: u.promptTokens ?? 0,
                outputTokens: u.completionTokens ?? 0,
            };
        }
    } catch {
        // Vendor doesn't implement usage reporting — fallback covers this
    }
    return { text: full, usage };
}

// ─────────────────────────────────────────────────────────────────────────────
// Antigravity — sends the prompt to the Gemini Agent panel
// ─────────────────────────────────────────────────────────────────────────────

async function sendToAntigravity(
    messages: ChatMessage[],
    stream: vscode.ChatResponseStream
): Promise<{ text: string; usage?: undefined }> {
    // Build a combined prompt from all user/system messages
    const prompt = messages
        .filter(m => m.role !== 'assistant')
        .map(m => m.content)
        .join('\n\n---\n\n');

    const success = await sendSimplePrompt(prompt);

    if (success) {
        stream.markdown(
            '> **Firebase Studio mode:** The prompt has been sent to the Gemini Agent panel.\n' +
            '> The conversation will continue there. Output files will be auto-detected by AgileAgentCanvas.\n\n'
        );
    } else {
        stream.markdown(
            '**AntiGravity error:** Could not send to the Gemini Agent panel.\n\n' +
            'Make sure you are running inside Firebase Studio (Google AntiGravity IDE).\n'
        );
    }

    // We cannot stream the response back — the user interacts in the Agent panel.
    // Provider is opaque from this extension's perspective — usage remains unavailable.
    return { text: '', usage: undefined };
}

// ─────────────────────────────────────────────────────────────────────────────
// Oh My Pi (OMP) — sends the prompt to the omp CLI over stdio
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Send a prompt to the Oh My Pi (omp) harness.
 *
 * Strategy:
 *  1. Try the `omp.openPanel` / `omp.sendPrompt` VS Code commands if registered
 *     (when OMP ships a VS Code extension that surfaces its commands).
 *  2. Fall back to writing the prompt to `.omp/inbox.md` and instructing the
 *     user to run `omp` in the terminal — this works with the standalone CLI.
 */
async function sendToOmp(
    messages: ChatMessage[],
    stream: vscode.ChatResponseStream
): Promise<{ text: string; usage?: undefined }> {
    const prompt = messages
        .filter(m => m.role !== 'assistant')
        .map(m => m.content)
        .join('\n\n---\n\n');

    // ── Path 1: try a registered VS Code command from an OMP extension ─────
    try {
        const cmds = await vscode.commands.getCommands(false);
        const cmdSet = new Set(cmds);
        if (cmdSet.has('omp.sendPrompt')) {
            await vscode.commands.executeCommand('omp.sendPrompt', prompt);
            stream.markdown(
                '> **Oh My Pi mode:** Prompt sent to the OMP harness via `omp.sendPrompt`.\n' +
                '> The conversation will continue in the OMP panel. Output files will be auto-detected.\n\n'
            );
            return { text: '', usage: undefined };
        }
        if (cmdSet.has('omp.openPanel')) {
            await vscode.env.clipboard.writeText(prompt);
            await vscode.commands.executeCommand('omp.openPanel');
            stream.markdown(
                '> **Oh My Pi mode:** Prompt copied to clipboard. Run `omp` in the terminal, or paste into the OMP panel.\n\n'
            );
            return { text: '', usage: undefined };
        }
    } catch (e) {
        // Fall through to file-based path
    }

    // ── Path 2: write to .omp/inbox.md for the CLI to pick up ─────────────
    try {
        const folders = vscode.workspace.workspaceFolders;
        if (folders && folders.length > 0) {
            const root = folders[0].uri.fsPath;
            const ompDir = path.join(root, '.omp');
            const inboxPath = path.join(ompDir, 'inbox.md');
            fs.mkdirSync(ompDir, { recursive: true });
            fs.writeFileSync(
                inboxPath,
                `# Agile Agent Canvas → OMP\n\nGenerated: ${new Date().toISOString()}\n\n${prompt}\n`,
                'utf-8'
            );
            stream.markdown(
                '> **Oh My Pi mode:** Prompt written to `.omp/inbox.md`.\n' +
                '> Run `omp` in the terminal to process it. Output files will be auto-detected by AgileAgentCanvas.\n\n'
            );
            return { text: '', usage: undefined };
        }
    } catch (e) {
        // Fall through to clipboard
    }

    // ── Path 3: clipboard fallback ─────────────────────────────────────────
    await vscode.env.clipboard.writeText(prompt);
    stream.markdown(
        '**OMP fallback:** No workspace open. Prompt copied to clipboard — paste it into `omp` or the OMP panel.\n'
    );
    return { text: '', usage: undefined };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: the "no model" message for the configured provider
// ─────────────────────────────────────────────────────────────────────────────

export function getNoModelMessage(): string {
    const provider = normalizeProvider(getConfig().get<string>('aiProvider', 'auto'));
    if (provider === 'antigravity') {
        return `**Antigravity not detected**

Make sure you are running AgileAgentCanvas inside the Google Antigravity IDE.`;
    }
    if (provider === 'omp') {
        return `**Oh My Pi (OMP) not available**

Install the \`omp\` CLI or the OMP VS Code extension.`;
    }
    return `**No AI model available**

Agile Agent Canvas uses what is already installed here; it needs no API key:

- **Chat** uses a VS Code language model: sign in to **GitHub Copilot** (or another extension that provides one).
- **The board's agents** use an installed agent CLI, such as Claude Code, Codex, OpenCode or Pi, with its own sign-in and settings. Pick one in the board's agent chip.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: convert vscode.LanguageModelChatMessage[] → ChatMessage[]
// (used by executeWithTools path which still builds vscode messages first)
// ─────────────────────────────────────────────────────────────────────────────

export function vsMessagesToChatMessages(vsMessages: vscode.LanguageModelChatMessage[]): ChatMessage[] {
    return vsMessages.map(m => ({
        role: m.role === vscode.LanguageModelChatMessageRole.Assistant ? 'assistant' : 'user',
        content: (Array.isArray(m.content) ? m.content : [m.content])
            .map((p) => typeof p === 'string' ? p : (p as { value?: string }).value ?? '')
            .join('')
    }));
}

// ─── A card's runs as a conversation ─────────────────────────────────────────
// Each card keeps one thread file (_terminal-output/runs/<card>.jsonl): the
// board writes a line when a run starts and when you send the agent a message
// or answer, and the run's own event stream follows (copied there by the
// stream viewer). CLIs without an event stream leave plain output lines.
// This reads those lines as chat items, for the card page and, through
// stream-view.ts, for the run's terminal. Pure: no fs, no vscode, so the
// webview imports it too.
//
// Event streams read (field names checked against each CLI's own source):
//   Claude Code  -p --output-format stream-json --verbose: system, assistant, user, result
//   Codex        exec --json: thread.*, turn.*, item.started / item.completed, error
//   Gemini CLI   -o stream-json: init, message (text in pieces), tool_use, tool_result, error, result
//   OpenCode     run --format json: text, tool_use (part.tool, part.state), step_*, error
//   Pi           --mode json: message_end, tool_execution_start / _end, agent_end

/** Board records in the thread file (the agent CLIs' own events have other types). */
export const THREAD = {
  run: 'aac_run',
  you: 'aac_you',
  output: 'aac_output',
  /** The card's verdict for the run (written by the board when it reads the verdict). */
  verdict: 'aac_verdict',
} as const;

export type TranscriptItem =
  | { readonly kind: 'run'; readonly harness: string; readonly workflowId: string; readonly at: string; readonly sessionId: string }
  /** The CLI said it started (and with which model, when it says). */
  | { readonly kind: 'start'; readonly model?: string }
  | { readonly kind: 'agent'; readonly text: string }
  /** The agent asked you something (board_ask) and waits for the answer. */
  | { readonly kind: 'ask'; readonly questions: readonly string[] }
  | { readonly kind: 'tool'; readonly name: string; readonly detail: string; readonly failed?: string; readonly id?: string }
  /** A warning or error the CLI reported outside a tool call. */
  | { readonly kind: 'notice'; readonly text: string; readonly severe: boolean }
  | { readonly kind: 'you'; readonly text: string; readonly at: string }
  | { readonly kind: 'output'; readonly text: string }
  | { readonly kind: 'result'; readonly ok: boolean; readonly seconds?: number; readonly turns?: number; readonly reason?: string }
  /** What the run concluded for the card (COMPLETED, BLOCKED, NEEDS_FIXES, …). */
  | { readonly kind: 'verdict'; readonly verdict: string; readonly summary?: string };

type Tool = Extract<TranscriptItem, { kind: 'tool' }>;

/** Longest tool detail shown on one row. */
const MAX_DETAIL = 160;
/** Longest reason or notice shown. */
const MAX_REASON = 400;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function clip(text: string, max = MAX_DETAIL): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** A provider error is often JSON inside a string: its innermost "message", else the text. */
function errorText(raw: unknown): string {
  const text = str(raw) ?? (isObj(raw) ? str(raw.message) ?? (isObj(raw.data) ? str(raw.data.message) : undefined) ?? str(raw.name) : undefined) ?? '';
  const inner = [...text.matchAll(/"message"\s*:\s*"((?:[^"\\]|\\.)*)"/g)].at(-1)?.[1];
  return clip(inner ? inner.replace(/\\"/g, '"').replace(/\\n/g, ' ') : text, MAX_REASON);
}

/** `mcp__aac_board__board_note` → `board_note`. */
export function shortToolName(name: unknown): string {
  const n = str(name) ?? 'tool';
  return n.startsWith('mcp__') ? n.split('__').slice(2).join('__') || n : n;
}

/** The input field that says what a tool call is about. */
export function toolDetail(input: unknown): string {
  if (!isObj(input)) return '';
  for (const key of ['file_path', 'filePath', 'path', 'absolute_path', 'notebook_path', 'pattern', 'command', 'cmd', 'url', 'query', 'description', 'prompt', 'text', 'question']) {
    const v = input[key];
    if (typeof v === 'string' && v) return clip(v);
    if (Array.isArray(v) && v.every((x) => typeof x === 'string') && v.length) return clip(v.join(' '));
  }
  return '';
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (isObj(c) ? str(c.text) ?? '' : '')).join(' ');
  return '';
}

function blocks(message: unknown): Json[] {
  const content = isObj(message) ? message.content : undefined;
  return Array.isArray(content) ? content.filter(isObj) : [];
}

function askQuestions(input: unknown): string[] {
  const list = isObj(input) && Array.isArray(input.questions) ? input.questions : [];
  return list.map(str).filter((q): q is string => !!q?.trim());
}

/**
 * Reads a thread line by line. Items can still change after they are added:
 * a tool row learns it failed, and a streamed message grows. `changed`
 * collects the indexes touched since the caller last cleared it.
 */
export class TranscriptBuilder {
  readonly items: TranscriptItem[] = [];
  readonly changed = new Set<number>();
  private readonly toolAt = new Map<string, number>();
  /** The last item is agent text that more pieces may join (Gemini deltas). */
  private openText = false;
  /** Pi reports how a run ended on its last assistant message, then agent_end. */
  private piStop: { ok: boolean; reason?: string } | undefined;
  /** The run has reported its own end (a result event). */
  private runEnded = false;
  /**
   * A verdict read while its run was still reporting (the agent wrote the
   * verdict file, then kept talking). It is shown after the run's own end,
   * so the verdict closes the run.
   */
  private heldVerdict: TranscriptItem | undefined;

  /** Show a held verdict now (the thread is read to its end, or a new run starts). */
  flush(): void {
    if (!this.heldVerdict) return;
    const held = this.heldVerdict;
    this.heldVerdict = undefined;
    this.push(held);
  }

  add(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let event: unknown;
    try { event = JSON.parse(trimmed); } catch { this.output(line); return; }
    if (!isObj(event) || typeof event.type !== 'string') { this.output(line); return; }
    this.event(event);
  }

  private push(item: TranscriptItem): void {
    if (item.kind === 'tool' && item.id) this.toolAt.set(item.id, this.items.length);
    this.openText = false;
    this.changed.add(this.items.length);
    this.items.push(item);
  }

  private replace(index: number, item: TranscriptItem): void {
    this.items[index] = item;
    this.changed.add(index);
  }

  private output(text: string): void {
    if (!text.trim()) return;
    const last = this.items.at(-1);
    if (last?.kind === 'output') this.replace(this.items.length - 1, { kind: 'output', text: `${last.text}\n${text}` });
    else this.push({ kind: 'output', text });
  }

  private agent(text: string, piece = false): void {
    if (piece && this.openText) {
      const last = this.items.at(-1) as Extract<TranscriptItem, { kind: 'agent' }>;
      this.replace(this.items.length - 1, { kind: 'agent', text: last.text + text });
      return;
    }
    const t = piece ? text : text.trim();
    if (!t.trim()) return;
    this.push({ kind: 'agent', text: t });
    this.openText = piece;
  }

  private tool(name: unknown, input: unknown, id?: unknown): void {
    const short = shortToolName(name);
    const questions = short === 'board_ask' ? askQuestions(input) : [];
    if (questions.length) { this.push({ kind: 'ask', questions }); return; }
    const toolId = str(id);
    // A tool reported again by id (started, then finished) keeps its one row.
    if (toolId && this.toolAt.has(toolId)) return;
    this.push({ kind: 'tool', name: short, detail: toolDetail(input), ...(toolId ? { id: toolId } : {}) });
  }

  /** Mark a tool row failed; a failure with no row of its own stands alone. */
  private fail(id: unknown, why: string): void {
    const at = str(id) ? this.toolAt.get(str(id)!) : undefined;
    const text = clip(why) || 'the tool failed';
    if (at === undefined) { this.push({ kind: 'tool', name: 'tool', detail: '', failed: text }); return; }
    this.replace(at, { ...(this.items[at] as Tool), failed: text });
  }

  private notice(raw: unknown, severe: boolean): void {
    const text = errorText(raw);
    if (text) this.push({ kind: 'notice', text, severe });
  }

  private result(ok: boolean, opts: { seconds?: number; turns?: number; reason?: string } = {}): void {
    const reason = ok ? undefined : opts.reason ? clip(opts.reason, MAX_REASON) : 'error';
    this.push({ kind: 'result', ok, ...(opts.seconds !== undefined ? { seconds: opts.seconds } : {}), ...(opts.turns !== undefined ? { turns: opts.turns } : {}), ...(reason ? { reason } : {}) });
    this.runEnded = true;
    this.flush();
  }

  private event(e: Json): void {
    switch (e.type) {
      // ── the board's own records ──
      case THREAD.run:
        this.flush();
        this.runEnded = false;
        this.push({ kind: 'run', harness: str(e.harness) ?? 'agent', workflowId: str(e.workflowId) ?? '', at: str(e.at) ?? '', sessionId: str(e.sessionId) ?? '' });
        this.piStop = undefined;
        return;
      case THREAD.you:
        if (str(e.text)?.trim()) this.push({ kind: 'you', text: str(e.text)!.trim(), at: str(e.at) ?? '' });
        return;
      case THREAD.output:
        this.output(str(e.text) ?? '');
        return;
      case THREAD.verdict: {
        const verdict: TranscriptItem = { kind: 'verdict', verdict: str(e.verdict) ?? 'UNKNOWN', ...(str(e.summary)?.trim() ? { summary: clip(str(e.summary)!, MAX_REASON * 2) } : {}) };
        // Before the run's own end: hold it until then (see heldVerdict).
        if (this.runEnded || !this.items.some((i) => i.kind === 'run')) this.push(verdict);
        else this.heldVerdict = verdict;
        return;
      }
      // ── Claude Code ──
      case 'system':
        if (e.subtype === 'init') this.push({ kind: 'start', ...(str(e.model) ? { model: str(e.model) } : {}) });
        return;
      case 'assistant':
        for (const b of blocks(e.message)) {
          if (b.type === 'text' && str(b.text)) this.agent(str(b.text)!);
          else if (b.type === 'tool_use') this.tool(b.name, b.input, b.id);
        }
        return;
      case 'user':
        for (const b of blocks(e.message)) {
          if (b.type === 'tool_result' && b.is_error === true) this.fail(b.tool_use_id, contentText(b.content));
        }
        return;
      case 'result': {
        // Gemini's result has a status; Claude Code's a subtype.
        if (typeof e.status === 'string') {
          const stats = isObj(e.stats) ? e.stats : {};
          const ms = num(stats.duration_ms);
          this.result(e.status === 'success', { ...(ms !== undefined ? { seconds: Math.round(ms / 1000) } : {}), reason: errorText(e.error) });
          return;
        }
        const ms = num(e.duration_ms);
        const ok = e.is_error !== true && (e.subtype === undefined || e.subtype === 'success');
        this.result(ok, { ...(ms !== undefined ? { seconds: Math.round(ms / 1000) } : {}), ...(num(e.num_turns) !== undefined ? { turns: num(e.num_turns) } : {}), reason: str(e.result)?.trim() || str(e.subtype) });
        return;
      }
      // ── Gemini CLI ──
      case 'init':
        this.push({ kind: 'start', ...(str(e.model) ? { model: str(e.model) } : {}) });
        return;
      case 'message':
        if (e.role === 'assistant' && str(e.content)) this.agent(str(e.content)!, e.delta === true);
        return;
      case 'tool_result':
        if (e.status === 'error') this.fail(e.tool_id, errorText(e.error) || str(e.output) || '');
        return;
      // ── Gemini CLI and OpenCode share these names ──
      case 'tool_use': {
        if (isObj(e.part)) {
          const state = isObj(e.part.state) ? e.part.state : {};
          this.tool(e.part.tool, state.input, e.part.id);
          if (state.status === 'error') this.fail(e.part.id, errorText(state.error));
          return;
        }
        this.tool(e.tool_name, e.parameters, e.tool_id);
        return;
      }
      case 'error':
        // Gemini warnings carry a severity; Codex and OpenCode errors are failures.
        this.notice(e.error ?? e.message, e.severity !== 'warning');
        return;
      // ── OpenCode ──
      case 'text':
        if (isObj(e.part) && str(e.part.text)) this.agent(str(e.part.text)!);
        return;
      // ── Codex ──
      case 'item.started':
      case 'item.completed':
        this.codexItem(e.type, isObj(e.item) ? e.item : {});
        return;
      case 'turn.completed':
        this.result(true);
        return;
      case 'turn.failed':
        this.result(false, { reason: errorText(isObj(e.error) ? e.error.message : e.error) });
        return;
      // ── Pi ──
      case 'message_end': {
        const m = isObj(e.message) ? e.message : {};
        if (m.role !== 'assistant') return;
        for (const b of blocks(m)) if (b.type === 'text' && str(b.text)) this.agent(str(b.text)!);
        if (m.stopReason === 'error' || m.stopReason === 'aborted') this.piStop = { ok: false, reason: errorText(m.errorMessage) || String(m.stopReason) };
        return;
      }
      case 'tool_execution_start':
        this.tool(e.toolName, e.args, e.toolCallId);
        return;
      case 'tool_execution_end':
        if (!this.toolAt.has(str(e.toolCallId) ?? '')) this.tool(e.toolName, e.args, e.toolCallId);
        if (e.isError === true) this.fail(e.toolCallId, contentText(isObj(e.result) ? e.result.content : e.result) || errorText(e.result));
        return;
      case 'agent_end':
        this.result(this.piStop?.ok ?? true, { reason: this.piStop?.reason });
        this.piStop = undefined;
        return;
      default:
        return;
    }
  }

  private codexItem(phase: string, item: Json): void {
    const id = str(item.id);
    switch (item.type) {
      case 'agent_message':
        if (phase === 'item.completed' && str(item.text)) this.agent(str(item.text)!);
        return;
      case 'command_execution': {
        this.tool('shell', { command: item.command }, id);
        const code = num(item.exit_code);
        if (phase === 'item.completed' && (item.status === 'failed' || (code !== undefined && code !== 0))) {
          const tail = (str(item.aggregated_output) ?? '').trim().split(/\r?\n/).slice(-2).join(' ');
          this.fail(id, `${code !== undefined ? `exit ${code}` : 'failed'}${tail ? `: ${tail}` : ''}`);
        }
        return;
      }
      case 'file_change': {
        if (phase !== 'item.completed') return;
        const changes = Array.isArray(item.changes) ? item.changes.filter(isObj) : [];
        this.tool('edit', { path: changes.map((c) => `${str(c.kind) ? `${str(c.kind)} ` : ''}${str(c.path) ?? ''}`.trim()).join(', ') }, id);
        if (item.status === 'failed') this.fail(id, 'the change was not applied');
        return;
      }
      case 'mcp_tool_call':
        this.tool(str(item.tool) ?? 'mcp', item.arguments, id);
        if (phase === 'item.completed' && item.status === 'failed') this.fail(id, errorText(item.error) || 'the call failed');
        return;
      case 'web_search':
        this.tool('web_search', { query: item.query }, id);
        return;
      case 'error':
        // Codex reports configuration warnings as error items; the turn goes on.
        this.notice(item.message, false);
        return;
      default:
        return;
    }
  }
}

/** The thread file's lines as chat items, in order. */
export function toTranscript(lines: readonly string[]): TranscriptItem[] {
  const builder = new TranscriptBuilder();
  for (const line of lines) builder.add(line);
  builder.flush();
  return builder.items;
}

/** True while the last run in the thread has not reported how it ended. */
export function isRunOpen(items: readonly TranscriptItem[]): boolean {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === 'result' || items[i].kind === 'verdict') return false;
    if (items[i].kind === 'run') return true;
  }
  return false;
}

/** What the agent said last (a chat turn's answer when it wrote no reply file). */
export function lastAgentText(items: readonly TranscriptItem[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === 'agent') return item.text;
  }
  return undefined;
}

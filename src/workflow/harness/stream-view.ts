// ─── A readable view of an agent CLI's event stream ──────────────────────────
// `claude -p` prints nothing until it is done, so a card's terminal sat blank
// for the whole run. With `--output-format stream-json` Claude Code reports
// each step as a JSON line instead; this turns those lines into what a person
// reads: what it says, each tool it uses, failures, and how the run ended.
// Lines that are not stream events pass through unchanged.

/** Longest tool detail or error shown on one line. */
const MAX_DETAIL = 120;

type Block = { type?: string; text?: unknown; name?: unknown; input?: unknown; is_error?: unknown; content?: unknown };
type StreamEvent = {
  type?: string;
  subtype?: string;
  model?: unknown;
  message?: { content?: unknown };
  is_error?: unknown;
  result?: unknown;
  num_turns?: unknown;
  duration_ms?: unknown;
};

function clip(text: string, max = MAX_DETAIL): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** `mcp__aac_board__board_note` → `board_note`. */
function toolName(name: unknown): string {
  const n = typeof name === 'string' ? name : 'tool';
  return n.startsWith('mcp__') ? n.split('__').slice(2).join('__') || n : n;
}

/** The input field that says what a tool call is about. */
function toolDetail(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const i = input as Record<string, unknown>;
  for (const key of ['file_path', 'path', 'notebook_path', 'pattern', 'command', 'url', 'query', 'description', 'prompt', 'text']) {
    if (typeof i[key] === 'string' && i[key]) return clip(i[key] as string);
  }
  return '';
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (typeof (c as Block)?.text === 'string' ? (c as Block).text : '')).join(' ');
  return '';
}

function blocks(event: StreamEvent): Block[] {
  const content = event.message?.content;
  return Array.isArray(content) ? (content as Block[]) : [];
}

/** What one line of the stream reads as: zero or more display lines. */
export function viewLine(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  let event: StreamEvent;
  try {
    event = JSON.parse(trimmed) as StreamEvent;
  } catch {
    return [line];
  }
  if (!event || typeof event !== 'object' || typeof event.type !== 'string') return [line];
  switch (event.type) {
    case 'system':
      return event.subtype === 'init' ? [`● Claude Code started${typeof event.model === 'string' ? ` (${event.model})` : ''}`] : [];
    case 'assistant':
      return blocks(event).flatMap((b) => {
        if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) return [b.text.trim(), ''];
        if (b.type === 'tool_use') {
          const detail = toolDetail(b.input);
          return [`→ ${toolName(b.name)}${detail ? ` ${detail}` : ''}`];
        }
        return [];
      });
    case 'user':
      return blocks(event)
        .filter((b) => b.type === 'tool_result' && b.is_error === true)
        .map((b) => `  ✗ ${clip(resultText(b.content)) || 'the tool failed'}`);
    case 'result': {
      const secs = typeof event.duration_ms === 'number' ? ` in ${Math.round(event.duration_ms / 1000)}s` : '';
      const turns = typeof event.num_turns === 'number' ? `, ${event.num_turns} turns` : '';
      if (event.is_error === true || (event.subtype && event.subtype !== 'success')) {
        const why = typeof event.result === 'string' && event.result.trim() ? event.result : event.subtype ?? 'error';
        return [`✗ Stopped${secs}: ${clip(String(why), 300)}`];
      }
      return [`✓ Finished${secs}${turns}`];
    }
    default:
      return [];
  }
}

/** The final answer in a stream (the `result` event's text), if it has one. */
export function streamResult(output: string): string | undefined {
  for (const line of output.split(/\r?\n/).reverse()) {
    if (!line.includes('"result"')) continue;
    try {
      const event = JSON.parse(line) as StreamEvent;
      if (event.type === 'result' && typeof event.result === 'string') return event.result;
    } catch { /* not a whole event */ }
  }
  return undefined;
}

/** Feeds chunks as they arrive and returns the display lines of every complete line. */
export class StreamView {
  private pending = '';

  feed(chunk: string): string[] {
    this.pending += chunk;
    const lines = this.pending.split(/\r?\n/);
    this.pending = lines.pop() ?? '';
    return lines.flatMap(viewLine);
  }

  /** The last line, when the stream ends without a newline. */
  end(): string[] {
    const rest = this.pending;
    this.pending = '';
    return viewLine(rest);
  }
}

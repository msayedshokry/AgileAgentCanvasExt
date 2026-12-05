// ─── A readable view of an agent CLI's event stream ──────────────────────────
// Headless agent CLIs print little or nothing until they are done, so a
// card's terminal sat blank for the whole run. With their event-stream flag
// (adapter.streamArgs) they report each step as a JSON line instead; this
// turns those lines into what a person reads, using the same reader as the
// card page's conversation (run-transcript.ts). Lines that are not events
// pass through unchanged.

import { lastAgentText, relativePaths, toTranscript, TranscriptBuilder, type TranscriptItem } from './run-transcript';

/** How one item reads in a terminal. */
function itemLines(item: TranscriptItem): string[] {
  switch (item.kind) {
    case 'start': return [`● Agent started${item.model ? ` (${item.model})` : ''}`];
    case 'agent': return [item.text.trim(), ''];
    case 'ask': return item.questions.map((q) => `? ${q}`);
    case 'tool':
      // A failure reported without its own call reads as the failure alone.
      if (item.name === 'tool' && !item.detail && item.failed) return [`  ✗ ${item.failed}`];
      return [`→ ${item.name}${item.detail ? ` ${item.detail}` : ''}`, ...(item.failed ? [`  ✗ ${item.failed}`] : [])];
    case 'notice': return [`${item.severe ? '✗' : '!'} ${item.text}`];
    case 'you': return [`> ${item.text}`];
    case 'output': return [item.text];
    case 'result': {
      const took = `${item.seconds !== undefined ? ` in ${item.seconds}s` : ''}${item.turns !== undefined ? `, ${item.turns} turns` : ''}`;
      return [item.ok ? `✓ Finished${took}` : `✗ Stopped${took}: ${item.reason ?? 'error'}`];
    }
    default: return [];
  }
}

/**
 * Feeds chunks as they arrive and returns the lines to print. An item is
 * printed once nothing can change it any more (the next item has started),
 * except a tool that fails after it was printed, which gets its own line.
 */
export interface StreamViewOptions {
  /** The project folder: paths inside it print relative to it, so lines stay short. */
  readonly root?: string;
}

/** A thinking block starting, in the event streams the board's CLIs print. */
const THINKING_START = /"thinking_start"|"type":\s*"(?:thinking|reasoning)"/;
export const THINKING_LINE = '· thinking…';

export class StreamView {
  private pending = '';
  private readonly builder = new TranscriptBuilder();
  private printed = 0;
  /** Tool rows printed before they were known to fail. */
  private readonly printedTools = new Set<number>();
  private readonly root: string | undefined;
  /** A thinking line was printed and no step has started since. */
  private thinkingShown = false;
  /** The last line printed, so a thinking line never follows another. */
  private lastLine = '';

  constructor(options: StreamViewOptions = {}) {
    this.root = options.root;
  }

  feed(chunk: string): string[] {
    this.pending += chunk;
    const lines = this.pending.split(/\r?\n/);
    this.pending = lines.pop() ?? '';
    const notes: string[] = [];
    for (const line of lines) {
      if (!this.thinkingShown && THINKING_START.test(line)) {
        notes.push(THINKING_LINE);
        this.thinkingShown = true;
      }
      const before = this.builder.items.length;
      this.builder.add(line);
      if (this.builder.items.length > before) this.thinkingShown = false; // a new step: thinking may show again
    }
    return this.emit([...this.short(this.flush(this.builder.items.length - 1)), ...notes]);
  }

  /** Everything left, when the stream ends. */
  end(): string[] {
    if (this.pending) this.builder.add(this.pending);
    this.pending = '';
    return this.emit(this.short(this.flush(this.builder.items.length)));
  }

  private short(lines: string[]): string[] {
    return this.root ? lines.map((line) => relativePaths(line, this.root)) : lines;
  }

  /** Drops a thinking line right after another; remembers the last line. */
  private emit(lines: string[]): string[] {
    const out: string[] = [];
    for (const line of lines) {
      if (line === THINKING_LINE && this.lastLine === THINKING_LINE) continue;
      out.push(line);
      if (line !== '') this.lastLine = line;
    }
    return out;
  }

  private flush(upTo: number): string[] {
    const { items, changed } = this.builder;
    const out: string[] = [];
    for (const i of changed) {
      const item = items[i];
      if (i < this.printed && this.printedTools.has(i) && item.kind === 'tool' && item.failed) {
        out.push(`  ✗ ${item.failed}`);
        this.printedTools.delete(i);
      }
    }
    changed.clear();
    for (; this.printed < upTo; this.printed++) {
      const item = items[this.printed];
      out.push(...itemLines(item));
      if (item.kind === 'tool' && !item.failed) this.printedTools.add(this.printed);
    }
    return out;
  }
}

/** One line of the stream as it reads (for a quick look; StreamView handles whole runs). */
export function viewLine(line: string): string[] {
  return toTranscript([line]).flatMap(itemLines);
}

/**
 * A card's whole thread as its terminal reads (the card page's Terminal tab):
 * each run opens with the header its terminal printed, and ends with the
 * card's verdict.
 */
export function terminalLines(items: readonly TranscriptItem[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (item.kind === 'run') {
      if (out.length) out.push('');
      out.push(`▶ ${item.harness}${item.workflowId ? ` · ${item.workflowId}` : ''}`, '');
    } else if (item.kind === 'verdict') {
      out.push(`■ ${item.verdict.replace(/_/g, ' ')}${item.summary ? `: ${item.summary}` : ''}`);
    } else {
      out.push(...itemLines(item));
    }
  }
  while (out.at(-1) === '') out.pop();
  return out;
}

/** What the agent said last in a captured stream: a chat turn's answer when it wrote no reply file. */
export function streamResult(output: string): string | undefined {
  return lastAgentText(toTranscript(output.split(/\r?\n/)));
}

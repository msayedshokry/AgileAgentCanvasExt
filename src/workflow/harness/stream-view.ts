// ─── A readable view of an agent CLI's event stream ──────────────────────────
// Headless agent CLIs print little or nothing until they are done, so a
// card's terminal sat blank for the whole run. With their event-stream flag
// (adapter.streamArgs) they report each step as a JSON line instead; this
// turns those lines into what a person reads, using the same reader as the
// card page's conversation (run-transcript.ts). Lines that are not events
// pass through unchanged.

import { lastAgentText, toTranscript, TranscriptBuilder, type TranscriptItem } from './run-transcript';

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
export class StreamView {
  private pending = '';
  private readonly builder = new TranscriptBuilder();
  private printed = 0;
  /** Tool rows printed before they were known to fail. */
  private readonly printedTools = new Set<number>();

  feed(chunk: string): string[] {
    this.pending += chunk;
    const lines = this.pending.split(/\r?\n/);
    this.pending = lines.pop() ?? '';
    for (const line of lines) this.builder.add(line);
    return this.flush(this.builder.items.length - 1);
  }

  /** Everything left, when the stream ends. */
  end(): string[] {
    if (this.pending) this.builder.add(this.pending);
    this.pending = '';
    return this.flush(this.builder.items.length);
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

/** What the agent said last in a captured stream: a chat turn's answer when it wrote no reply file. */
export function streamResult(output: string): string | undefined {
  return lastAgentText(toTranscript(output.split(/\r?\n/)));
}

// A card's terminal shows what Claude Code is doing, read from its event stream.
import { describe, it, expect } from 'vitest';
import { StreamView, streamResult, viewLine } from './stream-view';

const ev = (o: unknown) => JSON.stringify(o);

describe("the agent's event stream, readably", () => {
  it('says the run started, what the agent says, and each tool it uses', () => {
    expect(viewLine(ev({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' }))).toEqual(['● Claude Code started (claude-opus-5-5)']);
    expect(viewLine(ev({ type: 'assistant', message: { content: [
      { type: 'text', text: 'Reading the task model.' },
      { type: 'tool_use', name: 'Read', input: { file_path: 'src/tasks.js' } },
      { type: 'tool_use', name: 'mcp__aac_board__board_note', input: { text: 'Graph logic done' } },
      { type: 'thinking', thinking: 'hidden' },
    ] } }))).toEqual(['Reading the task model.', '', '→ Read src/tasks.js', '→ board_note Graph logic done']);
  });

  it('shows failed tools and how the run ended', () => {
    expect(viewLine(ev({ type: 'user', message: { content: [
      { type: 'tool_result', is_error: true, content: 'This command requires approval' },
      { type: 'tool_result', content: 'fine' },
    ] } }))).toEqual(['  ✗ This command requires approval']);
    expect(viewLine(ev({ type: 'result', subtype: 'success', duration_ms: 42_400, num_turns: 7, result: 'Done.' }))).toEqual(['✓ Finished in 42s, 7 turns']);
    expect(viewLine(ev({ type: 'result', subtype: 'error_max_turns', is_error: true, duration_ms: 1000 }))).toEqual(['✗ Stopped in 1s: error_max_turns']);
  });

  it('passes other lines through and drops events with nothing to show', () => {
    expect(viewLine('Error: not signed in')).toEqual(['Error: not signed in']);
    expect(viewLine(ev({ type: 'stream_event' }))).toEqual([]);
    expect(viewLine('   ')).toEqual([]);
  });

  it('reads events split across chunks, and finds the final answer', () => {
    const view = new StreamView();
    const line = ev({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'src/graph.js' } }] } });
    expect(view.feed(line.slice(0, 20))).toEqual([]);
    expect(view.feed(`${line.slice(20)}\n${ev({ type: 'result', subtype: 'success' }).slice(0, 5)}`)).toEqual(['→ Edit src/graph.js']);
    expect(view.end()).toEqual(['{"typ']);
    expect(streamResult(`${line}\n${ev({ type: 'result', subtype: 'success', result: 'TaskFlow is a task manager.' })}\n`)).toBe('TaskFlow is a task manager.');
    expect(streamResult('plain text')).toBeUndefined();
  });
});

// A card's terminal shows what the agent is doing, read from its event stream.
import { describe, it, expect } from 'vitest';
import { StreamView, streamResult, terminalLines, viewLine } from './stream-view';
import { toTranscript } from './run-transcript';

const ev = (o: unknown) => JSON.stringify(o);
const lines = (...events: unknown[]) => events.map((e) => (typeof e === 'string' ? e : ev(e))).join('\n') + '\n';

describe("the agent's event stream, readably", () => {
  it('prints each step once nothing can change it, and the rest at the end', () => {
    const view = new StreamView();
    const out = view.feed(lines(
      { type: 'system', subtype: 'init', model: 'claude-opus-5-5' },
      { type: 'assistant', message: { content: [
        { type: 'text', text: 'Reading the task model.' },
        { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/tasks.js' } },
        { type: 'tool_use', id: 'b', name: 'mcp__aac_board__board_note', input: { text: 'Graph logic done' } },
      ] } },
    ));
    expect(out).toEqual(['● Agent started (claude-opus-5-5)', 'Reading the task model.', '', '→ Read src/tasks.js']);
    expect(view.end()).toEqual(['→ board_note Graph logic done']);
  });

  it('adds a line for a step that fails after it was printed', () => {
    const view = new StreamView();
    view.feed(lines(
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test' } }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Waiting.' }] } },
    ));
    expect(view.feed(lines({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'This command requires approval' }] } })))
      .toEqual(['  ✗ This command requires approval']);
    expect(view.feed(lines({ type: 'result', subtype: 'error_max_turns', is_error: true, duration_ms: 1000 }))).toEqual(['Waiting.', '']);
    expect(view.end()).toEqual(['✗ Stopped in 1s: error_max_turns']);
  });

  it("joins Gemini's streamed text into one message", () => {
    const view = new StreamView();
    expect(view.feed(lines(
      { type: 'message', role: 'assistant', content: 'The note ', delta: true },
      { type: 'message', role: 'assistant', content: 'says hello.', delta: true },
    ))).toEqual([]);
    expect(view.feed(lines({ type: 'result', status: 'success', stats: { duration_ms: 3_000 } }))).toEqual(['The note says hello.', '']);
    expect(view.end()).toEqual(['✓ Finished in 3s']);
  });

  it('passes other lines through, and reads events split across chunks', () => {
    expect(viewLine('Error: not signed in')).toEqual(['Error: not signed in']);
    expect(viewLine(ev({ type: 'stream_event' }))).toEqual([]);
    const view = new StreamView();
    const line = ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'e', name: 'Edit', input: { file_path: 'src/graph.js' } }] } });
    expect(view.feed(line.slice(0, 20))).toEqual([]);
    expect(view.feed(`${line.slice(20)}\n`)).toEqual([]);
    expect(view.end()).toEqual(['→ Edit src/graph.js']);
  });

  it("finds the agent's last words in a captured stream", () => {
    expect(streamResult(lines(
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Looking.' }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'TaskFlow is a task manager.' }] } },
      { type: 'result', subtype: 'success', result: 'TaskFlow is a task manager.' },
    ))).toBe('TaskFlow is a task manager.');
    expect(streamResult('plain text')).toBeUndefined();
  });
});

describe('the terminal stays short and says when the model is thinking', () => {
  const piTool = (path: string, id = 'c1') => [
    { type: 'tool_execution_start', toolCallId: id, toolName: 'read', args: { path } },
    { type: 'tool_execution_end', toolCallId: id, toolName: 'read', isError: true, result: { content: [{ type: 'text', text: `ENOENT: no such file or directory, access '${path.replace(/\//g, '\\')}'` }] } },
  ];

  it('shows paths inside the project relative to it, in both slash styles', () => {
    const view = new StreamView({ root: 'C:\\Users\\me\\proj' });
    const out = [...view.feed(lines(...piTool('C:/Users/me/proj/src/order.js'))), ...view.end()];
    expect(out.join('\n')).toContain('→ read src/order.js');
    expect(out.join('\n')).toContain("access 'src\\order.js'");
    expect(out.join('\n')).not.toContain('Users');
  });

  it('shows the project folder itself as "."', () => {
    const view = new StreamView({ root: 'C:/Users/me/proj' });
    const out = [...view.feed(lines(...piTool('C:/Users/me/proj'))), ...view.end()];
    expect(out[0]).toBe('→ read .');
  });

  it('never prints two thinking lines in a row, even across an empty message', () => {
    const view = new StreamView();
    const thinking = { type: 'message_update', assistantMessageEvent: { type: 'thinking_start' } };
    const out = view.feed(lines(thinking, { type: 'message_start', message: { role: 'assistant', content: [] } }, thinking));
    expect(out.filter((l) => l === '· thinking…')).toHaveLength(1);
  });

  it('prints one "thinking" line per stretch of thinking', () => {
    const view = new StreamView();
    const thinking = { type: 'message_update', assistantMessageEvent: { type: 'thinking_start' } };
    const out = [
      ...view.feed(lines(thinking, thinking)),
      // A step that gets printed (the next one has started), then thinking again.
      ...view.feed(lines(...piTool('src/a.js', 'c1'), ...piTool('src/b.js', 'c2'))),
      ...view.feed(lines(thinking)),
    ];
    expect(out.filter((l) => l === '· thinking…')).toHaveLength(2);
    expect(out[0]).toBe('· thinking…');
  });
});

describe("a card's thread as its terminal reads", () => {
  it('opens each run with its header, shows each step, and ends with the verdict', () => {
    const items = toTranscript([
      ev({ type: 'aac_run', harness: 'Pi CLI', workflowId: 'aac-kanban-dev-executor', sessionId: 's', at: '' }),
      ev({ type: 'tool_execution_start', toolCallId: 'a', toolName: 'read', args: { path: 'src/a.js' } }),
      ev({ type: 'aac_verdict', verdict: 'NEEDS_FIXES', summary: 'Tests fail' }),
    ]);
    expect(terminalLines(items)).toEqual(['▶ Pi CLI · aac-kanban-dev-executor', '', '→ read src/a.js', '■ NEEDS FIXES: Tests fail']);
  });
});

// A card's thread file read as a conversation for the card page.
import { describe, it, expect } from 'vitest';
import { isRunOpen, THREAD, toTranscript } from './run-transcript';

const ev = (o: unknown) => JSON.stringify(o);
const run = ev({ type: THREAD.run, sessionId: 's1', harness: 'Claude Code', workflowId: 'aac-kanban-dev-executor', at: '2026-11-29T20:18:00Z' });

describe("a card's runs as a conversation", () => {
  it('reads a run: its start, what the agent says, its steps, and how it ended', () => {
    const items = toTranscript([
      run,
      ev({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
      ev({ type: 'assistant', message: { content: [
        { type: 'text', text: 'Reading the task model.' },
        { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/tasks.js' } },
        { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test' } },
      ] } }),
      ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'This command requires approval' }] } }),
      ev({ type: 'result', subtype: 'success', duration_ms: 42_400, num_turns: 7 }),
    ]);
    expect(items).toEqual([
      { kind: 'run', harness: 'Claude Code', workflowId: 'aac-kanban-dev-executor', at: '2026-11-29T20:18:00Z', sessionId: 's1' },
      { kind: 'start', model: 'claude-opus-5-5' },
      { kind: 'agent', text: 'Reading the task model.' },
      { kind: 'tool', name: 'Read', detail: 'src/tasks.js', id: 't1' },
      { kind: 'tool', name: 'Bash', detail: 'npm test', id: 't2', failed: 'This command requires approval' },
      { kind: 'result', ok: true, seconds: 42, turns: 7 },
    ]);
    expect(isRunOpen(items)).toBe(false);
  });

  it("shows the agent's questions and your messages and answers", () => {
    const items = toTranscript([
      run,
      ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'q', name: 'mcp__aac_board__board_ask', input: { questions: ['React or plain SVG?', ' '] } }] } }),
      ev({ type: THREAD.you, text: 'Plain SVG.', at: '2026-11-29T20:20:00Z' }),
    ]);
    expect(items.slice(1)).toEqual([
      { kind: 'ask', questions: ['React or plain SVG?'] },
      { kind: 'you', text: 'Plain SVG.', at: '2026-11-29T20:20:00Z' },
    ]);
    expect(isRunOpen(items)).toBe(true);
  });

  it("joins printed output into one block, and reads a stopped run's reason", () => {
    const items = toTranscript([
      run,
      ev({ type: THREAD.output, text: 'Thinking…' }),
      'not json at all',
      ev({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Credit balance is too low' }),
    ]);
    expect(items.slice(1)).toEqual([
      { kind: 'output', text: 'Thinking…\nnot json at all' },
      { kind: 'result', ok: false, reason: 'Credit balance is too low' },
    ]);
  });

  // Lines below follow each CLI's own event types; the error lines are copies of real output.
  it('reads Codex: commands, file changes, messages, warnings and a failed turn', () => {
    expect(toTranscript([
      ev({ type: 'thread.started', thread_id: 'x' }),
      ev({ type: 'item.completed', item: { id: 'item_0', type: 'error', message: 'Codex is ignoring 1 unrecognized configuration setting.' } }),
      ev({ type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'npm test', status: 'in_progress' } }),
      ev({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: 'npm test', aggregated_output: 'ok 1\nnot ok 2 - graph', exit_code: 1, status: 'failed' } }),
      ev({ type: 'item.completed', item: { id: 'f1', type: 'file_change', changes: [{ path: 'src/graph.js', kind: 'add' }], status: 'completed' } }),
      ev({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Added the graph.' } }),
      ev({ type: 'turn.failed', error: { message: '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6.1-sol\' model is not supported when using Codex with a ChatGPT account."}}' } }),
    ])).toEqual([
      { kind: 'notice', text: 'Codex is ignoring 1 unrecognized configuration setting.', severe: false },
      { kind: 'tool', name: 'shell', detail: 'npm test', id: 'c1', failed: 'exit 1: ok 1 not ok 2 - graph', output: 'ok 1\nnot ok 2 - graph' },
      { kind: 'tool', name: 'edit', detail: 'add src/graph.js', id: 'f1' },
      { kind: 'agent', text: 'Added the graph.' },
      { kind: 'result', ok: false, reason: "The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account." },
    ]);
  });

  it('reads Gemini CLI: its start, tool calls and results, and how it ended', () => {
    expect(toTranscript([
      ev({ type: 'init', session_id: 's', model: 'gemini-3-pro' }),
      ev({ type: 'message', role: 'user', content: 'Read note.txt' }),
      ev({ type: 'tool_use', tool_name: 'read_file', tool_id: 'r1', parameters: { absolute_path: 'C:/ws/note.txt' } }),
      ev({ type: 'tool_result', tool_id: 'r1', status: 'error', error: { type: 'io', message: 'File not found' } }),
      ev({ type: 'error', severity: 'warning', message: 'Loop detected' }),
      ev({ type: 'result', status: 'error', error: { type: 'x', message: 'Quota exceeded' }, stats: { duration_ms: 2_400 } }),
    ])).toEqual([
      { kind: 'start', model: 'gemini-3-pro' },
      { kind: 'tool', name: 'read_file', detail: 'C:/ws/note.txt', id: 'r1', failed: 'File not found' },
      { kind: 'notice', text: 'Loop detected', severe: false },
      { kind: 'result', ok: false, seconds: 2, reason: 'Quota exceeded' },
    ]);
  });

  it('reads OpenCode: text, tool parts and errors', () => {
    expect(toTranscript([
      ev({ type: 'step_start', part: {} }),
      ev({ type: 'tool_use', part: { id: 'p1', tool: 'write', state: { status: 'completed', input: { filePath: 'src/graph.js' } } } }),
      ev({ type: 'tool_use', part: { id: 'p2', tool: 'bash', state: { status: 'error', input: { command: 'npm test' }, error: 'denied by permission' } } }),
      ev({ type: 'text', part: { text: 'Done.' } }),
      ev({ type: 'error', sessionID: 's', error: { name: 'APIError', data: { message: 'This API key has expired.', statusCode: 401 } } }),
    ])).toEqual([
      { kind: 'tool', name: 'write', detail: 'src/graph.js', id: 'p1' },
      { kind: 'tool', name: 'bash', detail: 'npm test', id: 'p2', failed: 'denied by permission' },
      { kind: 'agent', text: 'Done.' },
      { kind: 'notice', text: 'This API key has expired.', severe: true },
    ]);
  });

  it('reads Pi: assistant messages, tool executions, and an errored end', () => {
    expect(toTranscript([
      ev({ type: 'message_end', message: { role: 'user', content: [{ type: 'text', text: 'Read note.txt' }] } }),
      ev({ type: 'tool_execution_start', toolCallId: 'k1', toolName: 'read', args: { path: 'note.txt' } }),
      ev({ type: 'tool_execution_end', toolCallId: 'k1', toolName: 'read', isError: true, result: { content: [{ type: 'text', text: 'ENOENT' }] } }),
      ev({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'I could not read it.' }], stopReason: 'error', errorMessage: '401 {"type":"error","error":{"type":"authentication_error","message":"Invalid credential"}}' } }),
      ev({ type: 'agent_end', messages: [] }),
    ])).toEqual([
      { kind: 'tool', name: 'read', detail: 'note.txt', id: 'k1', failed: 'ENOENT' },
      { kind: 'agent', text: 'I could not read it.' },
      { kind: 'result', ok: false, reason: 'Invalid credential' },
    ]);
  });

  it('shows a verdict read while the agent was still talking after the run ends', () => {
    const items = toTranscript([
      run,
      ev({ type: THREAD.verdict, verdict: 'BLOCKED', summary: 'No task API.', at: '' }),
      ev({ type: 'assistant', message: { content: [{ type: 'text', text: 'I wrote the verdict file.' }] } }),
      ev({ subtype: 'success', duration_ms: 32_000, num_turns: 7, type: 'result' }),
    ]);
    expect(items.slice(1).map((i) => i.kind)).toEqual(['agent', 'result', 'verdict']);
    // A run that never reports its end (no event stream) still shows its verdict.
    expect(toTranscript([run, ev({ type: THREAD.output, text: 'working' }), ev({ type: THREAD.verdict, verdict: 'COMPLETED', at: '' })]).at(-1)).toEqual({ kind: 'verdict', verdict: 'COMPLETED' });
  });

  it("ends a run with the card's verdict", () => {
    const items = toTranscript([run, ev({ type: THREAD.verdict, verdict: 'NEEDS_FIXES', summary: 'Two criteria fail.', at: '' })]);
    expect(items.at(-1)).toEqual({ kind: 'verdict', verdict: 'NEEDS_FIXES', summary: 'Two criteria fail.' });
    expect(isRunOpen(items)).toBe(false);
  });

  it('has nothing open before any run, and ignores events with nothing to show', () => {
    expect(isRunOpen(toTranscript([]))).toBe(false);
    expect(toTranscript([ev({ type: 'stream_event' }), ev({ type: 'system', subtype: 'status' }), '  '])).toEqual([]);
  });
});

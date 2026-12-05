// What each step returned (a grep's matches, a command's output), kept on its
// row so the card page can show it, collapsed, like the step itself.
import { describe, it, expect } from 'vitest';
import { toTranscript, withRelativePaths, MAX_OUTPUT_LINES } from './run-transcript';

const ev = (o: unknown) => JSON.stringify(o);
const tools = (lines: string[]) => toTranscript(lines).filter((i) => i.kind === 'tool');

describe("a step's output", () => {
  it('Claude Code: the tool_result text, lines kept', () => {
    const [step] = tools([
      ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Grep', input: { pattern: 'orderTasks' } }] } }),
      ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'src/order.js:5:function orderTasks\ntest/a.test.js:3:orderTasks(' }] }] } }),
    ]);
    expect(step).toMatchObject({ name: 'Grep', detail: 'orderTasks', output: 'src/order.js:5:function orderTasks\ntest/a.test.js:3:orderTasks(' });
  });

  it('Pi: the result of tool_execution_end', () => {
    const [step] = tools([
      ev({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'npm test' } }),
      ev({ type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash', isError: false, result: { content: [{ type: 'text', text: '# tests 3\n# pass 3' }] } }),
    ]);
    expect(step).toMatchObject({ name: 'bash', detail: 'npm test', output: '# tests 3\n# pass 3' });
  });

  it("Codex: a command's aggregated output", () => {
    const [step] = tools([
      ev({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'ls src', exit_code: 0, status: 'completed', aggregated_output: 'order.js\nindex.js\n' } }),
    ]);
    expect(step).toMatchObject({ name: 'shell', output: 'order.js\nindex.js' });
  });

  it('Gemini CLI and OpenCode: their tool results', () => {
    const [gemini] = tools([
      ev({ type: 'tool_use', tool_name: 'read_file', tool_id: 'g1', parameters: { absolute_path: 'src/a.js' } }),
      ev({ type: 'tool_result', tool_id: 'g1', status: 'success', output: 'module.exports = 1;' }),
    ]);
    expect(gemini).toMatchObject({ output: 'module.exports = 1;' });
    const [opencode] = tools([
      ev({ type: 'tool_use', part: { id: 'o1', tool: 'grep', state: { status: 'completed', input: { pattern: 'x' }, output: 'a.js:1:x' } } }),
    ]);
    expect(opencode).toMatchObject({ name: 'grep', output: 'a.js:1:x' });
  });

  it('a failure keeps its one-line reason, and the full text only when there is more of it', () => {
    const long = Array.from({ length: 6 }, (_, i) => `    at frame ${i} (src/x.js:${i}:1)`).join('\n');
    const [short, full] = tools([
      ev({ type: 'tool_execution_start', toolCallId: 'a', toolName: 'read', args: { path: 'x' } }),
      ev({ type: 'tool_execution_end', toolCallId: 'a', toolName: 'read', isError: true, result: { content: [{ type: 'text', text: 'ENOENT: no such file' }] } }),
      ev({ type: 'tool_execution_start', toolCallId: 'b', toolName: 'bash', args: { command: 'npm test' } }),
      ev({ type: 'tool_execution_end', toolCallId: 'b', toolName: 'bash', isError: true, result: { content: [{ type: 'text', text: `AssertionError: expected 1 to equal 2\n${long}` }] } }),
    ]);
    expect(short).toMatchObject({ failed: 'ENOENT: no such file' });
    expect(short).not.toHaveProperty('output');
    expect(full.failed).toContain('AssertionError');
    expect(full.output).toContain('at frame 5');
  });

  it('a long output keeps its first lines and says how many were left out', () => {
    const text = Array.from({ length: MAX_OUTPUT_LINES + 25 }, (_, i) => `line ${i + 1}`).join('\n');
    const [step] = tools([
      ev({ type: 'tool_execution_start', toolCallId: 'c', toolName: 'bash', args: { command: 'cat big.log' } }),
      ev({ type: 'tool_execution_end', toolCallId: 'c', toolName: 'bash', result: { content: [{ type: 'text', text }] } }),
    ]);
    const lines = step.kind === 'tool' ? (step.output ?? '').split('\n') : [];
    expect(lines).toHaveLength(MAX_OUTPUT_LINES + 1);
    expect(lines.at(-1)).toBe('… 25 more lines');
  });

  it('an empty result adds nothing', () => {
    const [step] = tools([
      ev({ type: 'tool_execution_start', toolCallId: 'd', toolName: 'write', args: { path: 'a.js' } }),
      ev({ type: 'tool_execution_end', toolCallId: 'd', toolName: 'write', result: { content: [{ type: 'text', text: '  \n' }] } }),
    ]);
    expect(step).not.toHaveProperty('output');
  });

  it("reads each run's paths relative to the folder it worked in (a card's own worktree)", () => {
    const items = withRelativePaths(toTranscript([
      ev({ type: 'aac_run', harness: 'Pi', workflowId: 'w', sessionId: 's1', at: '', cwd: '/work/app/.wt/S-1' }),
      ev({ type: 'tool_execution_start', toolCallId: 'a', toolName: 'read', args: { path: '/work/app/.wt/S-1/src/a.js' } }),
      ev({ type: 'aac_run', harness: 'Pi', workflowId: 'w', sessionId: 's2', at: '' }),
      ev({ type: 'tool_execution_start', toolCallId: 'b', toolName: 'read', args: { path: '/work/app/src/b.js' } }),
    ]), '/work/app');
    expect(items.filter((i) => i.kind === 'tool').map((i) => (i.kind === 'tool' ? i.detail : ''))).toEqual(['src/a.js', 'src/b.js']);
  });
});

// The card page's conversation with the agent.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { RunChat, stepKind, useRunThread } from './RunChat';
import type { TranscriptItem } from '@ext-src/workflow/harness/run-transcript';

const postMessage = vi.fn();
vi.mock('./AgentTerminal', () => ({ AgentTerminal: ({ sessionId }: { sessionId: string }) => <div data-testid="live-term" data-sid={sessionId} /> }));
vi.mock('../vscodeApi', () => ({ vscode: { postMessage: (m: unknown) => postMessage(m) } }));

beforeEach(() => { postMessage.mockClear(); cleanup(); });

const run: TranscriptItem = { kind: 'run', harness: 'Claude Code', workflowId: 'aac-kanban-dev-executor', at: '2026-11-29T20:18:00Z', sessionId: 's1' };
const step = (name: string, detail = '', failed?: string): TranscriptItem => ({ kind: 'tool', name, detail, ...(failed ? { failed } : {}) });

describe('the conversation on the card page', () => {
  it("shows the agent's words, your messages, its steps and how the run ended", () => {
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[
      run,
      { kind: 'agent', text: 'Reading `src/tasks.js` first.' },
      step('Read', 'src/tasks.js'),
      step('Bash', 'npm test', 'This command requires approval'),
      { kind: 'you', text: 'Use plain SVG.', at: '' },
      { kind: 'result', ok: true, seconds: 42, turns: 7 },
      { kind: 'verdict', verdict: 'BLOCKED', summary: 'No task API to call yet.' },
    ]} />);
    expect(screen.getByRole('separator').textContent).toContain('Claude Code · dev-executor');
    expect(screen.getByText(/Reading/).querySelector('code')?.textContent).toBe('src/tasks.js');
    expect(screen.getByText('npm test')).toBeTruthy();
    expect(screen.getByText('This command requires approval')).toBeTruthy();
    expect(screen.getByLabelText('You').textContent).toBe('Use plain SVG.');
    expect(screen.getByText(/Claude Code exited after 42s · 7 turns/)).toBeTruthy();
    const verdict = screen.getByText('BLOCKED').closest('p')!;
    expect(verdict.className).toContain('run-chat-result--waiting');
    expect(verdict.textContent).toContain('No task API to call yet.');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it("keeps a step's output collapsed under it, with its size, and opens it on click", () => {
    const grep: TranscriptItem = { kind: 'tool', name: 'Grep', detail: 'orderTasks', output: 'src/order.js:5:function orderTasks\ntest/a.test.js:3:orderTasks(' };
    const plain = step('Read', 'src/tasks.js');
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[run, grep, plain]} />);
    const head = screen.getByText('orderTasks').closest('summary')!;
    expect(head.textContent).toContain('2 lines');
    const more = head.closest('details')!;
    expect(more.open).toBe(false);
    fireEvent.click(head);
    expect(more.open).toBe(true);
    expect(more.querySelector('pre')!.textContent).toBe('src/order.js:5:function orderTasks\ntest/a.test.js:3:orderTasks(');
    // A step with nothing to show stays a plain row.
    expect(screen.getByText('src/tasks.js').closest('summary')).toBeNull();
  });

  it('a failed step keeps its reason in view and its full output one click away', () => {
    const failed: TranscriptItem = { kind: 'tool', name: 'bash', detail: 'npm test', failed: 'AssertionError: expected 1 to equal 2', output: 'AssertionError: expected 1 to equal 2\n    at test/a.test.js:3:1' };
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[run, failed]} />);
    const why = screen.getByTitle('AssertionError: expected 1 to equal 2');
    expect(why.closest('summary')).not.toBeNull();
    expect(screen.getByText('npm test').closest('li')!.className).toContain('run-chat-step--failed');
  });

  it("keeps a long failure on the step's line and the whole of it on hover", () => {
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[run, step('Bash', 'npm test', 'Exit code 1\nnpm ERR! Test failed')]} />);
    const why = screen.getByText('Exit code 1');
    expect(why.getAttribute('title')).toBe('Exit code 1\nnpm ERR! Test failed');
    expect(why.closest('li')!.querySelector('[data-kind="run"]')).not.toBeNull();
  });

  it('gives each kind of step its icon, whatever the CLI calls it', () => {
    expect(['Read', 'read_file', 'view'].map(stepKind)).toEqual(['read', 'read', 'read']);
    expect(['Edit', 'write', 'apply_patch', 'MultiEdit'].map(stepKind)).toEqual(['edit', 'edit', 'edit', 'edit']);
    expect(['Grep', 'glob', 'search_file_content'].map(stepKind)).toEqual(['search', 'search', 'search']);
    expect(['Bash', 'shell', 'command_execution', 'run_shell_command'].map(stepKind)).toEqual(['run', 'run', 'run', 'run']);
    expect(['WebFetch', 'web_search'].map(stepKind)).toEqual(['web', 'web']);
    expect(stepKind('TodoWrite')).toBe('edit');
    expect(stepKind('Task')).toBe('tool');
  });

  it('shows the same runs as their terminal reads, and back as a chat', () => {
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[run, step('Read', 'src/a.js'), step('Bash', 'npm test', 'Exit code 1'), { kind: 'verdict', verdict: 'NEEDS_FIXES', summary: 'Tests fail' }]} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Terminal' }));
    const term = screen.getByLabelText("The run's terminal");
    expect(term.textContent).toContain('▶ Claude Code · aac-kanban-dev-executor');
    expect(term.textContent).toContain('→ Read src/a.js');
    expect(term.querySelector('.run-chat-term-line--bad')?.textContent).toContain('✗ Exit code 1');
    expect(term.textContent).toContain('■ NEEDS FIXES: Tests fail');
    fireEvent.click(screen.getByRole('tab', { name: 'Chat' }));
    expect(screen.queryByLabelText("The run's terminal")).toBeNull();
    expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('true');
  });

  it("shows the live terminal while the card runs, when the embedded terminal is on", async () => {
    render(<RunChat artifactId="S-1" running liveTerminal answerInThread={false} items={[run]} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Terminal' }));
    expect((await screen.findByTestId('live-term')).getAttribute('data-sid')).toBe('S-1');
  });

  it('folds a long run of steps into one line that opens', () => {
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[run, step('Read', 'a'), step('Read', 'b'), step('Edit', 'a'), step('Grep', 'x'), step('Bash', 'y', 'denied')]} />);
    const summary = screen.getByText('5 steps').closest('summary')!;
    expect(summary.textContent).toContain('Read ×2, Edit, Grep, Bash');
    expect(summary.textContent).toContain('· 1 failed: Bash');
  });

  it('shows **bold** from the agent as bold, and nothing else as markup', () => {
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[run, { kind: 'agent', text: '1. **[S]** Allow `node --test`. *not italic*' }]} />);
    const msg = screen.getByText(/Allow/);
    expect(msg.querySelector('strong')?.textContent).toBe('[S]');
    expect(msg.querySelector('code')?.textContent).toBe('node --test');
    expect(msg.textContent).toContain('*not italic*');
  });

  it('shows agent text as text, never as markup', () => {
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[run, { kind: 'agent', text: '<img src=x onerror="alert(1)">' }]} />);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeTruthy();
  });

  it('says the agent is working, and puts the answer box under its open question', () => {
    render(<RunChat artifactId="S-1" running answerInThread items={[run, { kind: 'ask', questions: ['React or plain SVG?'] }]} />);
    expect(screen.getByRole('status').textContent).toContain('Claude Code is working');
    fireEvent.change(screen.getByLabelText('Your answer to the agent'), { target: { value: 'Plain SVG' } });
    fireEvent.click(screen.getByText('Send answer'));
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:answerQuestions', artifactId: 'S-1', answer: 'Plain SVG' });
  });

  it("shows the CLI's warnings and errors as quiet lines", () => {
    render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[run, { kind: 'notice', text: 'This API key has expired.', severe: true }, { kind: 'notice', text: 'Loop detected', severe: false }]} />);
    expect(screen.getByText('This API key has expired.').className).toContain('run-chat-notice--severe');
    expect(screen.getByText('Loop detected').className).not.toContain('severe');
  });

  it('shows nothing for a card that never ran', () => {
    const { container } = render(<RunChat artifactId="S-1" running={false} answerInThread={false} items={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('opens the thread for the card, follows new lines, and closes it', () => {
    const { result, unmount } = renderHook(() => useRunThread('S-1'));
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:runThreadOpen', artifactId: 'S-1' });
    const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
    send({ type: 'kanban:runThread', artifactId: 'S-1', lines: [JSON.stringify({ type: 'aac_you', text: 'Hi', at: '' })] });
    send({ type: 'kanban:runThreadAppend', artifactId: 'S-1', lines: [JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }] } })] });
    send({ type: 'kanban:runThreadAppend', artifactId: 'S-2', lines: ['ignored'] });
    expect(result.current.map((i) => i.kind)).toEqual(['you', 'agent']);
    send({ type: 'kanban:runThread', artifactId: 'S-1', root: '/work/app', lines: [JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'See /work/app/src/order.js' }] } })] });
    expect(result.current[0]).toMatchObject({ kind: 'agent', text: 'See src/order.js' });
    unmount();
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:runThreadClose', artifactId: 'S-1' });
  });
});

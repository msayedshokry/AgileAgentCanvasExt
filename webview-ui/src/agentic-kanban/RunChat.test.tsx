// The card page's conversation with the agent.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { RunChat, useRunThread } from './RunChat';
import type { TranscriptItem } from '@ext-src/workflow/harness/run-transcript';

const postMessage = vi.fn();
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
    unmount();
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:runThreadClose', artifactId: 'S-1' });
  });
});

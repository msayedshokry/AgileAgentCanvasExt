/**
 * Tests for the agent usability surfaces: readiness strip (AgentStatusBar),
 * fix-it panel and run timeline (RunInsights).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const posted = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('../vscodeApi', () => ({ vscode: { postMessage: (m: Record<string, unknown>) => posted.push(m) } }));

import { AgentStatusBar, type AgentStatus } from './AgentStatusBar';
import { RunInsights } from './RunInsights';
import type { AgentFixAction, KanbanItem } from '../components/kanban/KanbanTypes';

function deliver(data: unknown) {
  act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
}

const STATUS: AgentStatus = {
  configured: 'auto',
  posture: 'sandboxed',
  resolved: { kind: 'cli', id: 'claude', label: 'Claude Code', reason: 'first installed harness' },
  blocker: 'Claude Code is not signed in, so board runs will fail.',
  harnesses: [
    { id: 'claude', label: 'Claude Code', installed: true, version: '2.1.294', auth: 'signed-out', authDetail: 'Not signed in', installHint: 'x', canSignIn: true },
    { id: 'codex', label: 'OpenAI Codex CLI', installed: true, version: 'codex-cli 0.163.0', auth: 'ready', authDetail: 'Signed in', installHint: 'x', canSignIn: true },
    { id: 'gemini', label: 'Gemini CLI', installed: false, auth: 'unknown', authDetail: 'Not installed', installHint: 'npm i -g @google/gemini-cli', canSignIn: true },
  ],
};

beforeEach(() => { posted.length = 0; });

describe('AgentStatusBar', () => {
  it('asks for status on mount and shows a loading line until it arrives', () => {
    render(<AgentStatusBar />);
    expect(posted).toContainEqual({ type: 'harness:getStatus' });
    expect(screen.getByRole('status').textContent).toMatch(/Checking/);
  });

  it('explains a signed-out agent with a one-click sign-in', () => {
    render(<AgentStatusBar />);
    deliver({ type: 'harness:status', ...STATUS });
    expect(screen.getByRole('alert').textContent).toMatch(/not signed in/);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Claude Code' }));
    expect(posted).toContainEqual({ type: 'harness:signIn', id: 'claude' });
  });

  it('switches agent and permission posture from the toolbar', () => {
    render(<AgentStatusBar />);
    deliver({ type: 'harness:status', ...STATUS });
    fireEvent.change(screen.getByLabelText('Coding agent that runs the board'), { target: { value: 'codex' } });
    fireEvent.change(screen.getByLabelText('What agents may do without asking'), { target: { value: 'full' } });
    expect(posted).toContainEqual({ type: 'harness:select', id: 'codex' });
    expect(posted).toContainEqual({ type: 'harness:setPosture', posture: 'full' });
  });

  it('lists every agent with install / use actions when expanded', () => {
    render(<AgentStatusBar />);
    deliver({ type: 'harness:status', ...STATUS });
    fireEvent.click(screen.getByRole('button', { name: /All agents \(2\/3\)/ }));
    expect(screen.getByRole('table')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'How to install' }));
    expect(posted).toContainEqual({ type: 'harness:install', id: 'gemini' });
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(posted).toContainEqual({ type: 'harness:select', id: 'codex' });
  });

  it('shows a red state when no agent can run', () => {
    const { container } = render(<AgentStatusBar />);
    deliver({ type: 'harness:status', ...STATUS, resolved: { kind: 'none', label: 'No agent available', reason: 'none' }, blocker: 'No coding-agent harness found.' });
    expect(container.querySelector('.agent-status--error')).not.toBeNull();
    expect(screen.getByText('No agent can run')).toBeTruthy();
  });
});

const ITEM: KanbanItem = {
  id: 'S-1', key: 'S-1', title: 'Story', status: 'ready-for-dev', type: 'story', isEpic: false,
  agentState: {
    status: 'interrupted',
    failure: { kind: 'signed-out', title: 'The agent is signed out or its credentials expired', detail: 'Failed to authenticate: OAuth session expired', actions: ['sign-in', 'switch-agent'] },
  },
};

describe('RunInsights', () => {
  it('shows why the run stopped with the fix actions, primary first', () => {
    render(<RunInsights item={ITEM} />);
    expect(screen.getByRole('alert').textContent).toMatch(/signed out/);
    expect(screen.getByText(/OAuth session expired/)).toBeTruthy();
    const signIn = screen.getByRole('button', { name: 'Sign in' });
    expect(signIn.className).toMatch(/primary/);
    fireEvent.click(signIn);
    expect(posted).toContainEqual({ type: 'kanban:fixAction', artifactId: 'S-1', action: 'sign-in' });
  });

  it('offers the Done gate fixes on an approved card whose move to Done was refused', () => {
    const blocked = { ...ITEM, agentState: { status: 'interrupted' as const, failure: {
      kind: 'done-blocked', title: 'Approved, but Done is blocked',
      detail: 'Requirement NFR-2 ("Concurrent Users") has no test case verifying it', actions: ['draft-tests', 'open-failing-tests', 'retry', 'open-output'] as AgentFixAction[],
    } } };
    render(<RunInsights item={blocked} />);
    expect(screen.getByRole('alert').textContent).toMatch(/Done is blocked/);
    const draft = screen.getByRole('button', { name: 'Draft missing test cases' });
    expect(draft.className).toMatch(/primary/);
    fireEvent.click(draft);
    fireEvent.click(screen.getByRole('button', { name: 'Open failing test cases' }));
    expect(posted).toContainEqual({ type: 'kanban:fixAction', artifactId: 'S-1', action: 'draft-tests' });
    expect(posted).toContainEqual({ type: 'kanban:fixAction', artifactId: 'S-1', action: 'open-failing-tests' });
  });

  it('shows a message you sent in Activity as soon as it is added to the card', () => {
    render(<RunInsights item={{ ...ITEM, agentState: undefined }} />);
    deliver({ type: 'kanban:runTimeline', artifactId: 'S-1', runs: [], commits: [] });
    posted.length = 0;

    deliver({ type: 'kanban:cardNotesChanged', artifactId: 'S-1' });
    expect(posted).toContainEqual({ type: 'kanban:getRunTimeline', artifactId: 'S-1' });
    deliver({ type: 'kanban:runTimeline', artifactId: 'S-1', runs: [], commits: [], notes: [{ author: 'You', text: 'try again', at: '2026-11-27 09:40' }] });
    expect(screen.getByText('try again')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
  });

  it('requests the timeline and renders runs and revertable agent commits', () => {
    render(<RunInsights item={{ ...ITEM, agentState: undefined }} />);
    expect(posted).toContainEqual({ type: 'kanban:getRunTimeline', artifactId: 'S-1' });
    deliver({
      type: 'kanban:runTimeline',
      artifactId: 'S-1',
      runs: [{ runId: 'r1', workflowId: 'aac-kanban-dev-executor', harness: 'codex', verdict: 'COMPLETED', startedAt: 0, finishedAt: 65_000 }],
      commits: [{ sha: 'abcdef1234567890', subject: 'agent: aac-kanban-dev-executor completed S-1', date: '2026-11-19T10:00:00Z' }],
    });
    expect(screen.getByText('Implement')).toBeTruthy();
    expect(screen.getByText('abcdef12')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
    expect(posted).toContainEqual({ type: 'kanban:revertRun', artifactId: 'S-1', sha: 'abcdef1234567890' });
  });

  it('ignores timelines for other cards and offers prompt preview', () => {
    render(<RunInsights item={{ ...ITEM, agentState: undefined }} />);
    deliver({ type: 'kanban:runTimeline', artifactId: 'OTHER', runs: [{ runId: 'x', workflowId: 'w', harness: 'h', verdict: 'BLOCKED', startedAt: 0, finishedAt: 0 }], commits: [] });
    expect(screen.getByText('Loading…')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Preview prompt' }));
    expect(posted).toContainEqual({ type: 'kanban:previewPrompt', artifactId: 'S-1' });
  });
});

describe('RunInsights — activity feed', () => {
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();

  it('shows one dated feed with each run opening to the steps it took', () => {
    render(<RunInsights item={{ ...ITEM, agentState: undefined }} trace={[{ ts: iso(30_000), type: 'tool_call', summary: 'edited login.ts' }]} />);
    deliver({
      type: 'kanban:runTimeline',
      artifactId: 'S-1',
      runs: [{ runId: 'r1', workflowId: 'aac-kanban-dev-executor', harness: 'claude', verdict: 'COMPLETED', summary: 'Login form done.', startedAt: now - 60_000, finishedAt: now - 10_000 }],
      commits: [{ sha: 'abcdef1234567890', subject: 'agent commit', date: iso(5_000) }],
    });
    expect(screen.getByRole('heading', { name: 'Activity' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Today' })).toBeTruthy();
    expect(screen.getByText('Login form done.')).toBeTruthy();
    expect(screen.getByText('1 step')).toBeTruthy();
    expect(screen.getByText('edited login.ts')).toBeTruthy();
    const items = screen.getAllByRole('listitem').filter((li) => li.className.includes('agent-timeline-item'));
    expect(items.map((li) => li.className)).toEqual([
      'agent-timeline-item agent-timeline-item--commit',
      'agent-timeline-item agent-timeline-item--completed',
    ]);
  });

  it('puts the run in progress at the top with its live steps', () => {
    const running = { ...ITEM, agentState: { status: 'running' as const, startedAt: iso(20_000) } };
    render(<RunInsights item={running} trace={[{ ts: iso(10_000), type: 'tool_call', summary: 'running tests' }]} />);
    deliver({ type: 'kanban:runTimeline', artifactId: 'S-1', runs: [], commits: [] });
    expect(screen.getByText('Running')).toBeTruthy();
    expect(screen.getByText('running tests')).toBeTruthy();
  });

  it("shows each run's tokens and the card's total", () => {
    render(<RunInsights item={{ ...ITEM, agentState: undefined }} />);
    deliver({
      type: 'kanban:runTimeline',
      artifactId: 'S-1',
      runs: [{
        runId: 'r1', workflowId: 'aac-kanban-dev-executor', harness: 'claude', agent: 'Dev', verdict: 'COMPLETED',
        startedAt: now - 60_000, finishedAt: now - 10_000, usage: { input: 200, output: 1500, cacheRead: 40_000, cacheWrite: 2000 },
      }],
      commits: [],
    });
    expect(screen.getByText(/Dev \(claude\)/)).toBeTruthy();
    expect(screen.getAllByText(/42k in \/ 1\.5k out/)).toHaveLength(2);
  });

  it('says so when a card has no activity yet', () => {
    render(<RunInsights item={{ ...ITEM, agentState: undefined }} />);
    deliver({ type: 'kanban:runTimeline', artifactId: 'S-1', runs: [], commits: [] });
    expect(screen.getByText('No agent activity yet.')).toBeTruthy();
  });
});

describe('RunInsights — pull request + story ↔ code', () => {
  it('shows PR checks and sends review feedback back to the agent; lists files per agent commit', () => {
    render(<RunInsights item={{ ...ITEM, agentState: undefined }} />);
    deliver({
      type: 'kanban:runTimeline',
      artifactId: 'S-1',
      runs: [],
      commits: [{ sha: 'abcdef1234567890', subject: 'agent: x completed S-1', date: '2026-11-19T10:00:00Z', files: ['src/login.ts', 'src/login.test.ts'] }],
      pr: {
        url: 'https://github.com/o/r/pull/7', number: 7, state: 'OPEN', reviewDecision: 'CHANGES_REQUESTED',
        checks: [{ name: 'test', state: 'fail' }, { name: 'build', state: 'pass' }],
        feedback: [{ author: 'alice', body: 'Handle empty password.' }],
      },
    });
    expect(screen.getByText('PR #7')).toBeTruthy();
    expect(screen.getByText('1 failing: test')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Address 2 review items' }));
    expect(posted).toContainEqual({ type: 'kanban:addressReview', artifactId: 'S-1' });
    expect(screen.getByText('2 files')).toBeTruthy();
    expect(screen.getByText('src/login.ts')).toBeTruthy();
  });
});

describe('RunInsights — board protocol', () => {
  it("shows notes in the feed and what each run asked of the board", () => {
    render(<RunInsights item={{ ...ITEM, agentState: undefined }} />);
    deliver({
      type: 'kanban:runTimeline', artifactId: 'S-1', commits: [],
      runs: [{ runId: 'r1', workflowId: 'aac-kanban-dev-executor', harness: 'claude', verdict: 'BLOCKED', startedAt: 0, finishedAt: 60_000,
        board: { questions: 1, proposals: 2, handoffTo: 'reviewer', notes: true, dropped: ['a handoff to itself'] } }],
      notes: [{ author: 'Chief of Staff', text: 'Assigned to Dev: UI work', at: '2026-11-25 10:00' }],
    });
    expect(screen.getByText('Asked 1 question · Proposed 2 cards · Handed off to reviewer · 1 request ignored')).toBeTruthy();
    expect(screen.getByText('Chief of Staff')).toBeTruthy();
    expect(screen.getByText('Assigned to Dev: UI work')).toBeTruthy();
  });

  it('lets you answer a card that stopped to ask you', () => {
    const waiting = { ...ITEM, agentState: { status: 'interrupted' as const, failure: { kind: 'needs-answer', title: 'Waiting for your answer', detail: '- 8 or 12?', actions: [] } } };
    render(<RunInsights item={waiting} />);
    expect(screen.getByText('Waiting for your answer')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Your answer to the agent' }), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(posted).toContainEqual({ type: 'kanban:answerQuestions', artifactId: 'S-1', answer: '12' });
  });
});

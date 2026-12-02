/**
 * ThreadView: the project home, a card's thread, and the actions it sends.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ThreadView } from './ThreadView';
import type { Artifact } from '../../types';

const postMessage = vi.hoisted(() => vi.fn());
const setState = vi.hoisted(() => vi.fn());
vi.mock('../../vscodeApi', () => ({ vscode: { postMessage, getState: () => ({}), setState } }));

function art(id: string, type: Artifact['type'], parentId?: string, extra: Partial<Artifact> = {}): Artifact {
  return {
    id, type, title: `Title ${id}`, parentId, description: '', status: 'draft',
    position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, dependencies: [], metadata: {},
    ...extra,
  };
}

const items: Artifact[] = [
  art('vision', 'vision', undefined, { title: 'TaskFlow', description: 'Help teams stay in flow.' }),
  art('FR-1', 'requirement', 'vision', { title: 'Boards' }),
  art('E-1', 'epic', 'vision', { status: 'in-progress' }),
  art('S-1', 'story', 'E-1', { status: 'done' }),
  art('S-2', 'story', 'E-1', {
    status: 'in-progress',
    dependencies: ['S-1'],
    tests: { passed: 2, failed: 1, total: 3, failing: [{ id: 'TC-7', title: 'Drag reorders' }] },
    code: { files: 4, commits: 2 },
    validation: { errors: 0, warnings: 1, messages: ['AC-3 has no test case'] },
    nextUp: { rank: 1, step: 'fix', role: 'developer' },
    untestedAcs: ['AC-2'],
    fixes: [
      { message: 'AC-3 has no test case', kind: 'fix', title: 'Remove the broken reference' },
      { message: 'Acceptance criterion AC-2 is not covered by any test case', kind: 'draft-test', title: 'Create a draft test case for AC-2', ac: 'AC-2' },
    ],
    recentCommits: [{ sha: 'abc1234', date: '2026-11-29T10:00:00Z', message: 'S-2: drag between columns' }],
    dod: [{ id: 'DOD-1', item: 'Code reviewed', required: true, confirmed: false }],
    metadata: {
      acceptanceCriteria: [{ id: 'AC-1', criterion: 'Cards move', status: 'verified' }, { id: 'AC-2', criterion: 'Order kept', status: 'draft' }],
      tasks: [{ id: 'T-1', description: 'Wire drag', status: 'todo' }],
      dependencies: { blockedBy: ['S-1'] },
      testCases: [{ id: 'TC-7', title: 'Drag reorders', status: 'failed', relatedRequirements: ['AC-1'], runHistory: [{ status: 'passed', at: 'a' }, { status: 'failed', at: 'b' }] }],
      agentNotes: [{ author: 'Dev', text: 'Used dnd-kit', at: '2026-11-29 10:00' }],
    } as Artifact['metadata'],
  }),
];

beforeEach(() => postMessage.mockClear());

describe('ThreadView — empty', () => {
  it('says no project is loaded rather than showing an empty project page', () => {
    render(<ThreadView artifacts={[]} selectedId={null} onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'No project loaded yet' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Project overview' })).toBeNull();
  });
});

describe('ThreadView — project home', () => {
  it('introduces the project and lists next steps, gaps and epics', () => {
    render(<ThreadView artifacts={items} selectedId={null} onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    const home = screen.getByRole('article', { name: 'Project overview' });
    expect(within(home).getByRole('heading', { name: 'TaskFlow' })).toBeInTheDocument();
    expect(within(home).getByText('Help teams stay in flow.')).toBeInTheDocument();
    expect(within(home).getByText('AC-3 has no test case')).toBeInTheDocument();
    expect(within(home).getByRole('button', { name: /E-1/ })).toBeInTheDocument();
  });

  it('opens the traceability matrix on its gaps from Needs attention', () => {
    render(<ThreadView artifacts={items} selectedId={null} onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show gaps in the traceability matrix' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'showTraceability', filter: 'gaps' });
  });

  it('starts a next step through the extension', () => {
    render(<ThreadView artifacts={items} selectedId={null} onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start fix for S-2' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'next-up' });
  });

  it('shows the home for an unknown selection, and says the card is missing', () => {
    render(<ThreadView artifacts={items} selectedId="gone" onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.getByRole('article', { name: 'Project overview' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('no card “gone” in this project');
  });
});

describe('ThreadView — a card', () => {
  const renderS2 = (onSelect = vi.fn(), onOpenDetail = vi.fn()) =>
    render(<ThreadView artifacts={items} selectedId="S-2" onSelect={onSelect} onOpenDetail={onOpenDetail} />);

  it('shows where the card sits and walks back up the path', () => {
    const onSelect = vi.fn();
    renderS2(onSelect);
    const path = screen.getByRole('navigation', { name: 'Where this card sits' });
    fireEvent.click(within(path).getByRole('button', { name: 'E-1' }));
    expect(onSelect).toHaveBeenCalledWith('E-1');
    fireEvent.click(within(path).getByRole('button', { name: 'Project' }));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it('shows proof tiles that act on the card', () => {
    renderS2();
    fireEvent.click(screen.getByRole('button', { name: /Tests\s*1 failing/ }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'tests' });
    fireEvent.click(screen.getByRole('button', { name: /Code\s*4 files/ }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'code' });
  });

  it('lists failing tests and gaps under Needs attention', () => {
    renderS2();
    fireEvent.click(screen.getByRole('button', { name: /TC-7 fails: Drag reorders/ }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'tests' });
    fireEvent.click(screen.getByRole('button', { name: /AC-3 has no test case/ }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'source' });
  });

  it('follows a dependency, opens the card and starts its next step', () => {
    const onSelect = vi.fn();
    const onOpenDetail = vi.fn();
    renderS2(onSelect, onOpenDetail);
    fireEvent.click(screen.getByRole('button', { name: /^S-1\s*Title S-1/ }));
    expect(onSelect).toHaveBeenCalledWith('S-1');
    fireEvent.click(screen.getByRole('button', { name: 'Open card' }));
    expect(onOpenDetail).toHaveBeenCalledWith('S-2');
    fireEvent.click(screen.getByRole('button', { name: 'Start fix' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'next-up' });
  });
});

/** Mirrors Canvas: selection lives outside the view. */
function Live({ start = 'S-2', onUpdate = vi.fn(), statuses, attention, cards = items }: {
  start?: string | null; onUpdate?: (id: string, u: Partial<Artifact>) => void; statuses?: Map<string, string>;
  attention?: Map<string, { kind: string; reason: string; details: string[] }>; cards?: Artifact[];
}) {
  const [sel, setSel] = useState<string | null>(start);
  // Edits land in the cards, as App's optimistic update does (metadata merged).
  const [live, setLive] = useState(cards);
  const update = (id: string, u: Partial<Artifact>) => {
    onUpdate(id, u);
    setLive(prev => prev.map(a => (a.id === id
      ? { ...a, ...u, ...(u.metadata ? { metadata: { ...(a.metadata ?? {}), ...u.metadata } as Artifact['metadata'] } : {}) }
      : a)));
  };
  return <ThreadView artifacts={live} selectedId={sel} onSelect={setSel} onOpenDetail={vi.fn()} onUpdate={update} agentStatuses={statuses} attention={attention} />;
}

describe('ThreadView — working from the thread', () => {
  it('goes back to the card you came from', () => {
    render(<Live />);
    expect(screen.queryByRole('button', { name: /Back/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^S-1\s*Title S-1/ }));
    expect(screen.getByRole('article', { name: 'Thread for S-1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(screen.getByRole('article', { name: 'Thread for S-2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Back/ })).toBeNull();
  });

  it('goes back with Backspace, and S goes to Start without starting it', () => {
    render(<Live />);
    fireEvent.click(screen.getByRole('button', { name: /^S-1\s*Title S-1/ }));
    fireEvent.keyDown(document.querySelector('.thread-view')!, { key: 'Backspace' });
    expect(screen.getByRole('article', { name: 'Thread for S-2' })).toBeInTheDocument();
    fireEvent.keyDown(document.querySelector('.thread-view')!, { key: 's' });
    // A stray key must not launch an agent run: S only focuses Start; Enter runs it.
    expect(postMessage).not.toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'next-up' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start fix' }));
  });

  it('moves focus between links with the arrow keys', () => {
    render(<Live />);
    const view = document.querySelector('.thread-view') as HTMLElement;
    fireEvent.keyDown(view, { key: 'ArrowDown' });
    const first = document.activeElement;
    fireEvent.keyDown(first!, { key: 'ArrowDown' });
    expect(document.activeElement).not.toBe(first);
    expect(view.contains(document.activeElement)).toBe(true);
  });

  it('ticks acceptance criteria and tasks in place, and marks untested criteria', () => {
    const onUpdate = vi.fn();
    render(<Live onUpdate={onUpdate} />);
    const criteria = screen.getByRole('heading', { name: /Acceptance criteria/ }).closest('section')!;
    expect(within(criteria).getByText('no test')).toBeInTheDocument();
    fireEvent.click(within(criteria).getByRole('checkbox', { name: /AC-2/ }));
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { metadata: ({
      acceptanceCriteria: [{ id: 'AC-1', criterion: 'Cards move', status: 'verified' }, { id: 'AC-2', criterion: 'Order kept', status: 'verified' }],
    }) });
    fireEvent.click(screen.getByRole('checkbox', { name: /T-1/ }));
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { metadata: ({ tasks: [{ id: 'T-1', description: 'Wire drag', status: 'done' }] }) });
  });

  it('confirms Definition of Done items and changes the status', () => {
    const onUpdate = vi.fn();
    render(<Live onUpdate={onUpdate} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Code reviewed/ }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:setDodConfirmed', artifactId: 'S-2', id: 'DOD-1', checked: true });
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'in-review' } });
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { status: 'in-review' });
  });

  it('shows a live agent run and opens it on the board', () => {
    render(<Live statuses={new Map([['S-2', 'running']])} />);
    expect(screen.getByRole('status')).toHaveTextContent('Agent running');
    fireEvent.click(screen.getByRole('button', { name: 'See on board' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'board' });
  });

  it('expands a long description', () => {
    const long = 'word '.repeat(80).trim();
    render(<ThreadView artifacts={[art('E-9', 'epic', undefined, { description: long })]} selectedId="E-9" onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.getByText(/…/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByText(long)).toBeInTheDocument();
  });

  it('lists every next step behind Show all', () => {
    const many = Array.from({ length: 5 }, (_, i) => art(`S-${i + 10}`, 'story', undefined, { nextUp: { rank: i + 1, step: 'implement', role: 'developer' } }));
    render(<ThreadView artifacts={many} selectedId={null} onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: /^Start implement/ })).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5 steps' }));
    expect(screen.getAllByRole('button', { name: /^Start implement/ })).toHaveLength(5);
  });
});

describe('ThreadView — fixing and linking from the thread', () => {
  it('fixes a gap and drafts a test for an untested criterion', () => {
    render(<Live />);
    const gap = screen.getByRole('button', { name: /AC-3 has no test case/ }).closest('li')!;
    fireEvent.click(within(gap).getByRole('button', { name: 'Fix' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'applyCardFix', id: 'S-2', message: 'AC-3 has no test case', kind: 'fix' });
    fireEvent.click(screen.getByRole('button', { name: 'Draft test' }));
    expect(postMessage).toHaveBeenCalledWith({
      type: 'applyCardFix', id: 'S-2', message: 'Acceptance criterion AC-2 is not covered by any test case', kind: 'draft-test',
    });
  });

  it('removes and adds dependencies and trace links on a story', () => {
    const onUpdate = vi.fn();
    render(<Live onUpdate={onUpdate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove S-1 from Depends on' }));
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { metadata: ({ dependencies: { blockedBy: [] } }) });
    fireEvent.change(screen.getByRole('combobox', { name: 'Add a requirement it implements' }), { target: { value: 'FR-1' } });
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { metadata: ({ requirementRefs: ['FR-1'] }) });
  });

  it('adds a child card under an epic', () => {
    render(<Live start="E-1" />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add story' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'addArtifact', artifactType: 'story', parentId: 'E-1' });
  });

  it('adds a test case under a story from its Test cases section', () => {
    render(<Live start="S-1" />);
    const tests = screen.getByRole('heading', { name: 'Test cases' }).closest('section')!;
    expect(within(tests).getByText('No test cases yet.')).toBeInTheDocument();
    fireEvent.click(within(tests).getByRole('button', { name: '+ Add test case' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'addArtifact', artifactType: 'test-case', parentId: 'S-1' });
    expect(screen.queryByRole('heading', { name: 'Made of' })).toBeNull();
  });

  it('shows test cases with their last runs, agent notes and commits', () => {
    render(<Live />);
    const tests = screen.getByRole('heading', { name: 'Test cases' }).closest('section')!;
    expect(within(tests).getByRole('img', { name: 'Last 2 runs: 1 passed, 1 failed' })).toBeInTheDocument();
    expect(within(tests).getByText('covers AC-1')).toBeInTheDocument();
    const work = screen.getByRole('heading', { name: 'Latest work' }).closest('section')!;
    expect(within(work).getByText('Used dnd-kit')).toBeInTheDocument();
    expect(within(work).getByText('S-2: drag between columns')).toBeInTheDocument();
  });

  it('jumps to the terminal of a running agent', () => {
    render(<Live statuses={new Map([['S-2', 'running']])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:jumpToTerminal', artifactId: 'S-2' });
  });

  it('shows running agents and recent commits on the project page', () => {
    render(<Live start={null} statuses={new Map([['S-2', 'running']])} />);
    const activity = screen.getByRole('heading', { name: 'Recent activity' }).closest('section')!;
    expect(within(activity).getByText('Agent running')).toBeInTheDocument();
    expect(within(activity).getByText(/drag between columns/)).toBeInTheDocument();
  });

  it('keeps the way back across reloads', () => {
    render(<Live />);
    fireEvent.click(screen.getByRole('button', { name: /^S-1\s*Title S-1/ }));
    expect(setState).toHaveBeenLastCalledWith(expect.objectContaining({ threadHistory: ['S-2'] }));
  });
});

describe('ThreadView — sharing, waiting and filtering', () => {
  it('copies the thread as Markdown', () => {
    render(<Live />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'copyText', label: 'Copied the thread of S-2 as Markdown.', text: expect.stringContaining('## S-2: Title S-2'),
    }));
  });

  it('ticks a Definition of Done item at once, before the extension answers', () => {
    render(<Live />);
    const box = screen.getByRole('checkbox', { name: /Code reviewed/ });
    fireEvent.click(box);
    expect(box).toBeChecked();
  });

  it('shows what an agent asks and sends you to the board to answer', () => {
    render(<Live attention={new Map([['S-2', { kind: 'question', reason: 'Dev asks a question', details: ['8 or 12 columns?'] }]])} />);
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent('Dev asks a question');
    expect(banner).toHaveTextContent('8 or 12 columns?');
    fireEvent.click(within(banner).getByRole('button', { name: 'Answer on board' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'board' });
  });

  it('shows the last note of a finished run', () => {
    render(<Live statuses={new Map([['S-2', 'completed']])} />);
    expect(screen.getByRole('status')).toHaveTextContent('Used dnd-kit');
  });

  it('links a story to a requirement from the requirement', () => {
    const onUpdate = vi.fn();
    render(<Live start="FR-1" onUpdate={onUpdate} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Add a story that implements it' }), { target: { value: 'S-1' } });
    expect(onUpdate).toHaveBeenLastCalledWith('S-1', { metadata: { requirementRefs: ['FR-1'] } });
  });

  it('filters the project page by epic', () => {
    const cards = [...items, art('E-2', 'epic', 'vision'), art('S-9', 'story', 'E-2', { nextUp: { rank: 2, step: 'implement', role: 'developer' } })];
    render(<Live start={null} cards={cards} />);
    fireEvent.change(screen.getByRole('combobox', { name: /Epic/ }), { target: { value: 'E-2' } });
    expect(screen.getByRole('button', { name: 'Start implement for S-9' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start fix for S-2' })).toBeNull();
  });
});

describe('ThreadView — undo, rename and safe links', () => {
  it('undoes a status change with the Undo button and with Ctrl+Z', () => {
    const onUpdate = vi.fn();
    render(<Live onUpdate={onUpdate} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'in-review' } });
    fireEvent.click(screen.getByRole('button', { name: 'Undo status of S-2' }));
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { status: 'in-progress' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'done' } });
    fireEvent.keyDown(document.querySelector('.thread-view')!, { key: 'z', ctrlKey: true });
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { status: 'in-progress' });
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
  });

  it('undoes a Definition of Done tick', () => {
    render(<Live />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Code reviewed/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo Definition of Done item of S-2' }));
    expect(postMessage).toHaveBeenLastCalledWith({ type: 'kanban:setDodConfirmed', artifactId: 'S-2', id: 'DOD-1', checked: false });
  });

  it('renames the card from its title', () => {
    const onUpdate = vi.fn();
    render(<Live onUpdate={onUpdate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Title S-2' }));
    const input = screen.getByRole('textbox', { name: 'Title' });
    fireEvent.change(input, { target: { value: 'Drag between columns' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { title: 'Drag between columns' });
  });

  it('will not offer a dependency that makes a cycle', () => {
    render(<Live start="S-1" />);
    const picker = screen.getByRole('combobox', { name: 'Add a story it depends on' });
    const option = within(picker).getByRole('option', { name: /S-2 — Title S-2 \(would make a cycle\)/ }) as HTMLOptionElement;
    expect(option.disabled).toBe(true);
  });
});

describe('ThreadView — sign-off, suspect links, quarantine and manual runs', () => {
  const traced = (extra: Partial<Artifact>) => items.map(a => (a.id === 'S-2' ? { ...a, ...extra } : a));

  it('shows who signed the story off, and offers to sign off again when it is outdated', () => {
    const { rerender } = render(<ThreadView artifacts={traced({ signOff: { by: 'Ana', at: '2026-11-20T10:00:00Z', outdated: false } })} selectedId="S-2" onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.getByText('Signed off by Ana · 2026-11-20')).toBeInTheDocument();
    rerender(<ThreadView artifacts={traced({ signOff: { by: 'Ana', at: '2026-11-20T10:00:00Z', outdated: true } })} selectedId="S-2" onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.getByText('Sign-off by Ana is outdated: the text changed since')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign off again' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'sign-off' });
  });

  it('asks for a sign-off on a requirement that has none, but not on an epic', () => {
    const { rerender } = render(<ThreadView artifacts={items} selectedId="FR-1" onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.getByText('Not signed off')).toBeInTheDocument();
    rerender(<ThreadView artifacts={items} selectedId="E-1" onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.queryByText('Not signed off')).toBeNull();
  });

  it('lists links that changed since the card was checked, with Confirm', () => {
    render(<ThreadView artifacts={traced({ suspect: ['FR-1'] })} selectedId="S-2" onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(screen.getByText(/Changed since this card was checked: FR-1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'suspect' });
  });

  it('marks quarantined test cases and records a manual run', () => {
    render(<ThreadView artifacts={traced({ quarantined: ['TC-7'] })} selectedId="S-2" onSelect={vi.fn()} onOpenDetail={vi.fn()} />);
    const tests = screen.getByRole('heading', { name: 'Test cases' }).closest('section')!;
    expect(within(tests).getByText('quarantined')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Tests/ })).toHaveTextContent('1 quarantined');
    fireEvent.click(within(tests).getByRole('button', { name: 'Record run' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'TC-7', signal: 'run' });
  });
});

describe('ThreadView — review fixes', () => {
  it('keeps undo per card: another card offers nothing, coming back offers it again', () => {
    render(<Live />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'done' } });
    expect(screen.getByRole('button', { name: 'Undo status of S-2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^S-1\s*Title S-1/ }));
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(screen.getByRole('button', { name: 'Undo status of S-2' })).toBeInTheDocument();
  });

  it('refuses to undo an edit that changed since, and says so', () => {
    const onUpdate = vi.fn();
    const { rerender } = render(<ThreadView artifacts={items} selectedId="S-2" onSelect={vi.fn()} onOpenDetail={vi.fn()} onUpdate={onUpdate} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'done' } });
    // Someone else moved it on before the undo.
    const moved = items.map(a => (a.id === 'S-2' ? { ...a, status: 'in-review' as const } : a));
    rerender(<ThreadView artifacts={moved} selectedId="S-2" onSelect={vi.fn()} onOpenDetail={vi.fn()} onUpdate={onUpdate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo status of S-2' }));
    expect(screen.getByRole('status')).toHaveTextContent("Can't undo status of S-2: it changed since, so it was removed from undo.");
    expect(onUpdate).toHaveBeenCalledTimes(1);
    // A stale entry can never succeed, so it no longer blocks older ones.
    expect(screen.queryByRole('button', { name: 'Undo status of S-2' })).toBeNull();
  });

  it('undoes with Ctrl+Z while a checkbox has focus', () => {
    const onUpdate = vi.fn();
    render(<Live onUpdate={onUpdate} />);
    const box = screen.getByRole('checkbox', { name: /T-1/ });
    fireEvent.click(box);
    fireEvent.keyDown(box, { key: 'z', ctrlKey: true });
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { metadata: { tasks: [{ id: 'T-1', description: 'Wire drag', status: 'todo' }] } });
  });

  it('puts back the status a task had before it was ticked', () => {
    const onUpdate = vi.fn();
    const cards = items.map(a => (a.id === 'S-2'
      ? { ...a, metadata: { ...a.metadata, tasks: [{ id: 'T-1', description: 'Wire drag', status: 'in-progress' }] } as Artifact['metadata'] }
      : a));
    render(<Live onUpdate={onUpdate} cards={cards} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /T-1/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /T-1/ }));
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { metadata: { tasks: [{ id: 'T-1', description: 'Wire drag', status: 'in-progress' }] } });
  });

  it('pops the way back when a deferred Back completes later (after Discard)', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<ThreadView artifacts={items} selectedId="S-2" onSelect={onSelect} onOpenDetail={vi.fn()} />);
    rerender(<ThreadView artifacts={items} selectedId="S-1" onSelect={onSelect} onOpenDetail={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    // The move waits on the card page; the user discards, and the selection arrives later.
    rerender(<ThreadView artifacts={items} selectedId="S-2" onSelect={onSelect} onOpenDetail={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Back/ })).toBeNull();
  });

  it('forgets a cancelled Back, so following a link to that card later records history', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<ThreadView artifacts={items} selectedId="S-2" onSelect={onSelect} onOpenDetail={vi.fn()} />);
    rerender(<ThreadView artifacts={items} selectedId="S-1" onSelect={onSelect} onOpenDetail={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Back/ })); // "Keep editing": no move
    fireEvent.pointerDown(screen.getByRole('article', { name: 'Thread for S-1' })); // the user carries on
    rerender(<ThreadView artifacts={items} selectedId="S-2" onSelect={onSelect} onOpenDetail={vi.fn()} />); // a link to S-2
    expect(screen.getByRole('button', { name: /Back/ })).toBeInTheDocument();
  });

  it('keeps an undo while the project is still loading, even if the card is missing for now', () => {
    const onUpdate = vi.fn();
    const props = { selectedId: 'S-2', onSelect: vi.fn(), onOpenDetail: vi.fn(), onUpdate };
    const { rerender, container } = render(<ThreadView artifacts={items} {...props} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'done' } });
    const edited = items.map(a => (a.id === 'S-2' ? { ...a, status: 'done' as const } : a));
    rerender(<ThreadView artifacts={edited.filter(a => a.id !== 'S-2')} loading {...props} />); // partial reload
    fireEvent.keyDown(container.querySelector('.thread-view')!, { key: 'z', ctrlKey: true });
    expect(screen.getByText(/right now: the project is still loading/)).toBeInTheDocument();
    rerender(<ThreadView artifacts={edited} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo status of S-2' }));
    expect(onUpdate).toHaveBeenLastCalledWith('S-2', { status: 'in-progress' });
  });

  it('drops an undo once its card is gone and the project has finished loading', () => {
    const onUpdate = vi.fn();
    const props = { selectedId: 'S-2', onSelect: vi.fn(), onOpenDetail: vi.fn(), onUpdate };
    const { rerender, container } = render(<ThreadView artifacts={items} {...props} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'done' } });
    onUpdate.mockClear();
    rerender(<ThreadView artifacts={items.filter(a => a.id !== 'S-2')} {...props} />);
    fireEvent.keyDown(container.querySelector('.thread-view')!, { key: 'z', ctrlKey: true });
    expect(screen.getByText(/S-2 no longer exists, so it was removed from undo/)).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('takes focus back after a move that left it nowhere, but not from a field', () => {
    const props = { onSelect: vi.fn(), onOpenDetail: vi.fn() };
    const { rerender, container } = render(<><input aria-label="outside" /><ThreadView artifacts={items} selectedId="S-2" {...props} /></>);
    const view = container.querySelector('.thread-view') as HTMLElement;
    (document.activeElement as HTMLElement).blur();
    rerender(<><input aria-label="outside" /><ThreadView artifacts={items} selectedId="S-1" {...props} /></>);
    expect(document.activeElement).toBe(view);
    const outside = screen.getByLabelText('outside');
    outside.focus();
    rerender(<><input aria-label="outside" /><ThreadView artifacts={items} selectedId="S-2" {...props} /></>);
    expect(document.activeElement).toBe(outside);
  });

  it('keeps the way back when a move is refused', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<ThreadView artifacts={items} selectedId="S-2" onSelect={onSelect} onOpenDetail={vi.fn()} />);
    rerender(<ThreadView artifacts={items} selectedId="S-1" onSelect={onSelect} onOpenDetail={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(onSelect).toHaveBeenLastCalledWith('S-2');
    // The card page had unsaved changes: the move didn't happen, Back is still there.
    expect(screen.getByRole('button', { name: /Back/ })).toBeInTheDocument();
  });
});

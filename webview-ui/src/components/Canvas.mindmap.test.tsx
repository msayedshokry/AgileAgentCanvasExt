/**
 * Mind-map interactions inside the real Canvas: folding, keyboard tree
 * navigation, hover branches, progress/trace chips, zoomed-out detail,
 * pinned headers and the "Other artifacts" group.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { Canvas } from './Canvas';
import type { Artifact } from '../types';

vi.mock('html2canvas', () => ({ default: vi.fn() }));
// The 3D view is WebGL; the mock exposes what Canvas wires into it.
vi.mock('./Corpus3DView', () => ({
  Corpus3DView: (p: { problemsOnly?: boolean; onToggleProblems?: () => void; problemIds?: Set<string> | null }) => (
    <div data-testid="corpus3d" className="corpus-3d-canvas-host">
      <canvas width={8} height={6} />
      <button type="button" onClick={p.onToggleProblems}>corpus problems</button>
      <span data-testid="corpus-problem-ids">{p.problemIds ? [...p.problemIds].sort().join(',') : 'off'}</span>
    </div>
  ),
}));

// In-memory webview state + message spy (folds persist through vscode.setState).
const vscodeMock = vi.hoisted(() => {
  const store: { state: Record<string, unknown> } = { state: {} };
  return {
    store,
    api: {
      postMessage: vi.fn(),
      getState: () => store.state,
      setState: (s: Record<string, unknown>) => { store.state = s; },
    },
  };
});
vi.mock('../vscodeApi', () => ({ vscode: vscodeMock.api }));

beforeEach(() => {
  vscodeMock.store.state = {};
  vscodeMock.api.postMessage.mockClear();
});

function art(id: string, type: Artifact['type'], parentId?: string, extra: Partial<Artifact> = {}): Artifact {
  return {
    id, type, title: `Title ${id}`, parentId, description: '', status: 'draft',
    position: { x: 0, y: 0 }, size: { width: 200, height: 80 }, dependencies: [], metadata: {},
    ...extra,
  };
}

const artifacts: Artifact[] = [
  art('prd', 'prd'),
  art('FR-1', 'requirement', 'prd'),
  art('FR-2', 'requirement', 'prd'),
  art('E-1', 'epic', 'FR-1', { metadata: { functionalRequirements: ['FR-1', 'FR-2'] } }),
  art('S-1', 'story', 'E-1', { status: 'done' }),
  art('S-2', 'story', 'E-1'),
  art('R-1', 'research'),
];

interface HarnessProps {
  items?: Artifact[];
  onOpenDetail?: (id: string) => void;
  onUpdate?: (id: string, updates: Partial<Artifact>) => void;
  onRefineWithAI?: (a: Artifact) => void;
  onElicit?: (a: Artifact) => void;
  mode?: 'mindmap' | 'corpus3d';
  initialSelected?: string | null;
  screenshotTrigger?: number;
  onScreenshotReady?: (dataUrl: string, format: 'png' | 'pdf') => void;
}

function Harness({
  items = artifacts, onOpenDetail = vi.fn(), onUpdate = vi.fn(), onRefineWithAI = vi.fn(), onElicit = vi.fn(),
  mode = 'mindmap', initialSelected = null, screenshotTrigger, onScreenshotReady,
}: HarnessProps) {
  const [selected, setSelected] = useState<string | null>(initialSelected);
  return (
    <Canvas
      artifacts={items}
      selectedId={selected}
      onSelect={setSelected}
      onOpenDetail={onOpenDetail}
      onUpdate={onUpdate}
      onToggleExpand={vi.fn()}
      expandedIds={new Set()}
      expandedCategories={new Map()}
      onToggleCategoryExpand={vi.fn()}
      onRefineWithAI={onRefineWithAI}
      onElicit={onElicit}
      onExpandLane={vi.fn()}
      onCollapseLane={vi.fn()}
      initialLayoutMode={mode}
      screenshotTrigger={screenshotTrigger}
      screenshotFormat="png"
      onScreenshotReady={onScreenshotReady}
    />
  );
}

const card = (id: string) => document.querySelector(`.mindmap-card[data-id="${id}"]`) as HTMLElement | null;
const canvas = () => document.querySelector('.canvas') as HTMLElement;

describe('Canvas mind map', () => {
  it('renders mind-map cards with column headers and an Other artifacts group', () => {
    render(<Harness />);
    expect(card('E-1')).not.toBeNull();
    expect(document.querySelectorAll('.mindmap-column-header:not(.mindmap-group-header)').length).toBeGreaterThan(0);
    expect(document.querySelector('.mindmap-group-header .mindmap-column-label')).toHaveTextContent('Other artifacts');
    expect(card('R-1')).not.toBeNull();
  });

  it('folds and unfolds a subtree from the toggle on the card edge', () => {
    render(<Harness />);
    fireEvent.click(within(card('E-1')!).getByRole('button', { name: 'Fold children' }));
    expect(card('S-1')).toBeNull();
    const unfold = within(card('E-1')!).getByRole('button', { name: 'Show 2 hidden cards' });
    expect(unfold).toHaveTextContent('+2');
    expect(unfold).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.mindmap-mode-count')).toHaveTextContent('2 folded');
    fireEvent.click(unfold);
    expect(card('S-1')).not.toBeNull();
  });

  it('shows story progress and the other requirements an epic traces to', () => {
    render(<Harness />);
    expect(within(card('E-1')!).getByLabelText('1 of 2 stories done')).toBeInTheDocument();
    const chip = within(card('E-1')!).getByText('+1 FR');
    expect(chip).toHaveAttribute('title', 'Also traces to FR-2');
  });

  it('walks the tree with arrow keys once a card is selected', () => {
    const onOpenDetail = vi.fn();
    render(<Harness onOpenDetail={onOpenDetail} />);
    fireEvent.click(card('E-1')!);
    expect(card('E-1')).toHaveClass('selected');

    fireEvent.keyDown(canvas(), { key: 'ArrowRight' });
    expect(card('S-1')).toHaveClass('selected');
    fireEvent.keyDown(canvas(), { key: 'ArrowDown' });
    expect(card('S-2')).toHaveClass('selected');
    fireEvent.keyDown(canvas(), { key: 'ArrowLeft' });
    expect(card('E-1')).toHaveClass('selected');

    fireEvent.keyDown(canvas(), { key: ' ' });
    expect(card('S-1')).toBeNull();
    fireEvent.keyDown(canvas(), { key: 'ArrowRight' });
    expect(card('S-1')).not.toBeNull();

    fireEvent.keyDown(canvas(), { key: 'Enter' });
    expect(onOpenDetail).toHaveBeenCalledWith('E-1');
  });

  it('keeps arrow keys panning when nothing is selected', () => {
    render(<Harness />);
    const content = document.querySelector('.canvas-content') as HTMLElement;
    const before = content.style.transform;
    fireEvent.keyDown(canvas(), { key: 'ArrowDown' });
    expect(content.style.transform).not.toBe(before);
  });

  it('highlights the hovered card’s branch', () => {
    render(<Harness />);
    fireEvent.mouseEnter(card('E-1')!);
    for (const id of ['prd', 'FR-1', 'E-1', 'S-1', 'S-2']) expect(card(id)).toHaveClass('in-branch');
    expect(card('FR-2')).not.toHaveClass('in-branch');
    fireEvent.mouseLeave(card('E-1')!);
    expect(card('E-1')).not.toHaveClass('in-branch');
  });

  it('switches to the low-detail look when zoomed far out', () => {
    render(<Harness />);
    expect(canvas()).not.toHaveClass('mindmap-lod-far');
    for (let i = 0; i < 4; i++) fireEvent.keyDown(canvas(), { key: '-' });
    expect(canvas()).toHaveClass('mindmap-lod-far');
  });

  it('pins column headers below the toolbar once they scroll away', () => {
    render(<Harness />);
    expect(document.querySelector('.mindmap-pinned-headers')).toBeNull();
    for (let i = 0; i < 4; i++) fireEvent.keyDown(canvas(), { key: 'ArrowDown' });
    expect(document.querySelector('.mindmap-pinned-headers')).not.toBeNull();
    const inContent = document.querySelector('.canvas-content .mindmap-column-header:not(.mindmap-group-header)') as HTMLElement;
    expect(inContent.style.visibility).toBe('hidden');
  });

  it('shows validation gaps on the card, with the findings as a tooltip', () => {
    const items = artifacts.map(a => (a.id === 'S-2'
      ? { ...a, validation: { errors: 1, warnings: 1, messages: ['No acceptance criteria', 'No tests'] } }
      : a));
    render(<Harness items={items} />);
    const badge = within(card('S-2')!).getByLabelText('1 validation error, 1 warning');
    expect(badge).toHaveClass('has-errors');
    expect(badge).toHaveAttribute('title', 'No acceptance criteria\nNo tests');
  });

  it('offers the lane card actions on mind-map cards', () => {
    const onRefineWithAI = vi.fn();
    const onElicit = vi.fn();
    const onOpenDetail = vi.fn();
    render(<Harness onRefineWithAI={onRefineWithAI} onElicit={onElicit} onOpenDetail={onOpenDetail} />);
    const e1 = within(card('E-1')!);
    fireEvent.click(e1.getByRole('button', { name: 'Refine with AI' }));
    expect(onRefineWithAI).toHaveBeenCalledWith(expect.objectContaining({ id: 'E-1' }));
    fireEvent.click(e1.getByRole('button', { name: 'Elicit with method' }));
    expect(onElicit).toHaveBeenCalledWith(expect.objectContaining({ id: 'E-1' }));
    fireEvent.click(e1.getByRole('button', { name: 'View details' }));
    expect(onOpenDetail).toHaveBeenCalledWith('E-1');
    fireEvent.click(e1.getByRole('button', { name: 'Write documentation' }));
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'startDocumentation' }));
  });

  it('renames a selected card inline', () => {
    const onUpdate = vi.fn();
    render(<Harness onUpdate={onUpdate} />);
    fireEvent.click(card('E-1')!);
    fireEvent.click(within(card('E-1')!).getByText('Title E-1'));
    const input = within(card('E-1')!).getByLabelText('Card title');
    fireEvent.change(input, { target: { value: 'Checkout epic' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onUpdate).toHaveBeenCalledWith('E-1', { title: 'Checkout epic' });
  });

  it('folds everything, unfolds everything, and shows down to a level', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Fold all' }));
    expect(card('FR-1')).toBeNull();
    expect(card('prd')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Unfold all' }));
    expect(card('S-1')).not.toBeNull();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '4' } });
    expect(card('E-1')).not.toBeNull();
    expect(card('S-1')).toBeNull();
  });

  it('narrows the tree to problem paths', () => {
    const items = artifacts.map(a => (a.id === 'S-2' ? { ...a, status: 'blocked' as const } : a));
    render(<Harness items={items} />);
    const toggle = screen.getByRole('button', { name: 'Problems only' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    for (const id of ['prd', 'FR-1', 'E-1', 'S-2']) expect(card(id)).not.toBeNull();
    for (const id of ['FR-2', 'S-1', 'R-1']) expect(card(id)).toBeNull();
    expect(screen.getByRole('button', { name: 'Fold all' })).toBeDisabled();
    // Folding still works inside the problem view.
    fireEvent.click(within(card('E-1')!).getByRole('button', { name: 'Fold children' }));
    expect(card('S-2')).toBeNull();
    fireEvent.click(toggle);
    expect(card('S-1')).not.toBeNull();
  });

  it('says so when there are no problems', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Problems only' }));
    expect(document.querySelector('.mindmap-mode-count')).toHaveTextContent('No problems found');
  });

  it('exposes the map as an ARIA tree that follows the selection', () => {
    render(<Harness />);
    expect(canvas()).toHaveAttribute('role', 'tree');
    const e1 = card('E-1')!;
    expect(e1).toHaveAttribute('role', 'treeitem');
    expect(e1).toHaveAttribute('aria-level', '3');
    expect(e1).toHaveAttribute('aria-expanded', 'true');
    expect(card('S-2')).toHaveAttribute('aria-posinset', '2');
    expect(card('S-2')).toHaveAttribute('aria-setsize', '2');
    fireEvent.click(e1);
    expect(e1).toHaveAttribute('aria-selected', 'true');
    expect(canvas()).toHaveAttribute('aria-activedescendant', e1.id);
  });

  it('remembers folds across a reload', () => {
    const first = render(<Harness />);
    fireEvent.click(within(card('E-1')!).getByRole('button', { name: 'Fold children' }));
    expect(vscodeMock.store.state.mindmapFolds).toEqual(['E-1']);
    first.unmount();
    render(<Harness />);
    expect(card('E-1')).not.toBeNull();
    expect(card('S-1')).toBeNull();
  });

  it('hides the 2D zoom controls and shows 3D key hints in the corpus', () => {
    render(<Harness mode="corpus3d" />);
    expect(screen.queryByText('Reset')).toBeNull();
    expect(screen.queryByText(/\d+%/)).toBeNull();
    expect(screen.getByText('Rotate')).toBeInTheDocument();
  });

  it('shows tests, code, UX and Next Up on cards', () => {
    const items = artifacts.map(a => (a.id === 'S-2'
      ? {
        ...a, tests: { passed: 2, failed: 1, total: 4 }, code: { files: 3 }, ux: ['UJ-1'],
        nextUp: { rank: 1, step: 'implement', role: 'developer' },
      }
      : a));
    render(<Harness items={items} />);
    const s2 = within(card('S-2')!);
    expect(s2.getByRole('button', { name: /^Tests: 2 passed, 1 failed, 1 not run/ })).toHaveTextContent('✗1/4');
    expect(s2.getByRole('button', { name: /^Code: 3 files implement this story/ })).toBeInTheDocument();
    expect(s2.getByRole('button', { name: /^UX: covered by UJ-1/ })).toHaveTextContent('UX 1');
    const next = s2.getByRole('button', { name: /^Next up #1: implement \(developer\)/ });
    expect(next).toHaveTextContent('Next: implement');

    // Each chip asks the extension to act on it (pick list, or start the step).
    fireEvent.click(next);
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'next-up' });
    fireEvent.click(s2.getByRole('button', { name: /^Tests:/ }));
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-2', signal: 'tests' });
    expect(card('S-2')).not.toHaveClass('selected'); // chip clicks don't select the card
  });

  it('counts failing tests as a problem', () => {
    const items = artifacts.map(a => (a.id === 'S-1' ? { ...a, tests: { passed: 0, failed: 2, total: 2 } } : a));
    render(<Harness items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'Problems only' }));
    expect(card('S-1')).not.toBeNull();
    expect(card('S-2')).toBeNull();
  });

  it('runs card actions from the keyboard on the selected card', () => {
    const onRefineWithAI = vi.fn();
    const onElicit = vi.fn();
    render(<Harness onRefineWithAI={onRefineWithAI} onElicit={onElicit} />);
    fireEvent.click(card('E-1')!);
    fireEvent.keyDown(canvas(), { key: 'r' });
    expect(onRefineWithAI).toHaveBeenCalledWith(expect.objectContaining({ id: 'E-1' }));
    fireEvent.keyDown(canvas(), { key: 'e' });
    expect(onElicit).toHaveBeenCalledWith(expect.objectContaining({ id: 'E-1' }));
    fireEvent.keyDown(canvas(), { key: 'd' });
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'startDocumentation' }));
  });

  it('moves a dragged story to the epic it is dropped on, with the other picked stories', () => {
    const items = [
      ...artifacts,
      art('FR-3', 'requirement', 'prd'),
      art('E-2', 'epic', 'FR-3'),
      art('S-3', 'story', 'E-2'),
    ];
    render(<Harness items={items} />);
    // Ctrl-click picks S-1 and S-2 (multi-select); Esc would clear them.
    fireEvent.click(card('S-1')!, { ctrlKey: true });
    fireEvent.click(card('S-2')!, { ctrlKey: true });
    expect(card('S-1')).toHaveClass('picked');
    expect(card('S-2')).toHaveClass('picked');

    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (t: string, v: string) => data.set(t, v),
      getData: (t: string) => data.get(t) ?? '',
      get types() { return [...data.keys()]; },
      effectAllowed: '', dropEffect: '',
    };
    fireEvent.dragStart(card('S-1')!, { dataTransfer });
    fireEvent.dragOver(card('E-2')!, { dataTransfer });
    expect(card('E-2')).toHaveClass('drop-ready');
    fireEvent.drop(card('E-2')!, { dataTransfer });

    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith({ type: 'moveStory', id: 'S-1', epicId: 'E-2' });
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith({ type: 'moveStory', id: 'S-2', epicId: 'E-2' });
    expect(card('S-1')).not.toHaveClass('picked');
  });

  it('clears the multi-selection with Escape', () => {
    render(<Harness />);
    fireEvent.click(card('S-1')!, { ctrlKey: true });
    expect(card('S-1')).toHaveClass('picked');
    fireEvent.keyDown(canvas(), { key: 'Escape' });
    expect(card('S-1')).not.toHaveClass('picked');
  });

  it('draws relation links between mind-map cards', () => {
    const items = artifacts.map(a => (a.id === 'S-2' ? { ...a, links: ['FR-2'] } : a));
    render(<Harness items={items} />);
    expect(document.querySelectorAll('.dependency-arrows path[stroke-dasharray]').length).toBeGreaterThan(0);
  });

  it('shares Problems only with the 3D view', () => {
    const items = artifacts.map(a => (a.id === 'S-2' ? { ...a, status: 'blocked' as const } : a));
    render(<Harness items={items} mode="corpus3d" />);
    expect(screen.getByTestId('corpus-problem-ids')).toHaveTextContent('off');
    fireEvent.click(screen.getByRole('button', { name: 'corpus problems' }));
    expect(screen.getByTestId('corpus-problem-ids')).toHaveTextContent('E-1,FR-1,S-2,prd');
  });

  it('walks the hierarchy with arrow keys in the 3D view', () => {
    const onOpenDetail = vi.fn();
    render(<Harness mode="corpus3d" initialSelected="E-1" onOpenDetail={onOpenDetail} />);
    fireEvent.keyDown(canvas(), { key: 'ArrowLeft' });
    fireEvent.keyDown(canvas(), { key: 'Enter' });
    expect(onOpenDetail).toHaveBeenCalledWith('FR-1');
  });

  it('exports a screenshot of the 3D view', () => {
    const onScreenshotReady = vi.fn();
    const { rerender } = render(<Harness mode="corpus3d" screenshotTrigger={0} onScreenshotReady={onScreenshotReady} />);
    rerender(<Harness mode="corpus3d" screenshotTrigger={1} onScreenshotReady={onScreenshotReady} />);
    expect(onScreenshotReady).toHaveBeenCalledWith(expect.stringMatching(/^data:image\/png/), 'png');
  });

  it('moves an epic under the requirement it is dropped on, and undoes the move', () => {
    render(<Harness />);
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (t: string, v: string) => data.set(t, v),
      getData: (t: string) => data.get(t) ?? '',
      get types() { return [...data.keys()]; },
      effectAllowed: '', dropEffect: '',
    };
    fireEvent.dragStart(card('E-1')!, { dataTransfer });
    // An epic can't be dropped on a story or another epic.
    fireEvent.dragOver(card('S-2')!, { dataTransfer });
    expect(card('S-2')).not.toHaveClass('drop-ready');
    fireEvent.dragOver(card('FR-2')!, { dataTransfer });
    expect(card('FR-2')).toHaveClass('drop-ready');
    fireEvent.drop(card('FR-2')!, { dataTransfer });
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith({ type: 'moveEpic', id: 'E-1', requirementId: 'FR-2' });

    fireEvent.click(screen.getByRole('button', { name: 'Undo move' }));
    expect(vscodeMock.api.postMessage).toHaveBeenLastCalledWith({ type: 'moveEpic', id: 'E-1', requirementId: 'FR-1' });
    expect(screen.queryByRole('button', { name: 'Undo move' })).toBeNull();
  });

  it('changes status, folds or deletes the picked cards together', () => {
    render(<Harness />);
    fireEvent.click(card('S-1')!, { ctrlKey: true });
    fireEvent.click(card('E-1')!, { ctrlKey: true });
    expect(screen.getByText('2 picked')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Set status of picked cards'), { target: { value: 'done' } });
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith({
      type: 'setStatus', status: 'done',
      items: expect.arrayContaining([{ id: 'S-1', type: 'story' }, { id: 'E-1', type: 'epic' }]),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'deleteArtifacts' }));

    fireEvent.click(screen.getByRole('button', { name: 'Fold' }));
    expect(card('S-1')).toBeNull(); // E-1 folded away its stories
    expect(screen.queryByText(/picked/)).toBeNull();
  });

  it('shows the same chips on lane cards', () => {
    const items = [art('S-9', 'story', undefined, { tests: { passed: 1, failed: 0, total: 1 } })];
    render(<Canvas
      artifacts={items} selectedId={null} onSelect={vi.fn()} onOpenDetail={vi.fn()} onUpdate={vi.fn()}
      onToggleExpand={vi.fn()} expandedIds={new Set()} expandedCategories={new Map()} onToggleCategoryExpand={vi.fn()}
      onRefineWithAI={vi.fn()} onExpandLane={vi.fn()} onCollapseLane={vi.fn()} initialLayoutMode="lanes"
    />);
    fireEvent.click(screen.getByRole('button', { name: /^Tests: 1 passed/ }));
    expect(vscodeMock.api.postMessage).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-9', signal: 'tests' });
  });

  it('hides folded cards in the 3D graph and offers the same fold controls there', () => {
    render(<Harness mode="corpus3d" />);
    expect(document.querySelector('.corpus-mode-indicator')).toHaveTextContent('7 cards');
    fireEvent.click(screen.getByRole('button', { name: 'Fold all' }));
    // Only the roots stay: the PRD and the parentless research note.
    expect(document.querySelector('.corpus-mode-indicator')).toHaveTextContent('2 cards · 5 folded');
  });
});

describe('Canvas mind map — re-framing', () => {
  const sizeProps = ['clientWidth', 'clientHeight'] as const;
  const originals = sizeProps.map(p => Object.getOwnPropertyDescriptor(HTMLElement.prototype, p));
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1200 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 800 });
  });
  afterEach(() => {
    sizeProps.forEach((p, i) => { if (originals[i]) Object.defineProperty(HTMLElement.prototype, p, originals[i]!); });
  });

  it('frames the smaller tree again after Problems only', () => {
    const items = artifacts.map(a => (a.id === 'S-2' ? { ...a, status: 'blocked' as const } : a));
    render(<Harness items={items} />);
    const content = () => (document.querySelector('.canvas-content') as HTMLElement).style.transform;
    // Pan away by hand, then narrow the tree: the view must be re-framed.
    for (let i = 0; i < 6; i++) fireEvent.keyDown(canvas(), { key: 'ArrowDown' });
    const moved = content();
    fireEvent.click(screen.getByRole('button', { name: 'Problems only' }));
    expect(content()).not.toBe(moved);
  });
});

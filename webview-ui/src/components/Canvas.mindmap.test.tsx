/**
 * Mind-map interactions inside the real Canvas: folding, keyboard tree
 * navigation, hover branches, progress/trace chips, zoomed-out detail,
 * pinned headers and the "Other artifacts" group.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { Canvas } from './Canvas';
import type { Artifact } from '../types';

vi.mock('html2canvas', () => ({ default: vi.fn() }));
vi.mock('./Corpus3DView', () => ({ Corpus3DView: () => <div data-testid="corpus3d" /> }));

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
}

function Harness({ items = artifacts, onOpenDetail = vi.fn(), onUpdate = vi.fn(), onRefineWithAI = vi.fn(), onElicit = vi.fn(), mode = 'mindmap' }: HarnessProps) {
  const [selected, setSelected] = useState<string | null>(null);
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
    expect(screen.getByText('Other artifacts')).toBeInTheDocument();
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
});

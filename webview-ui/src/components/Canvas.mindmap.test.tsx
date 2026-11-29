/**
 * Mind-map interactions inside the real Canvas: folding, keyboard tree
 * navigation, hover branches, progress/trace chips, zoomed-out detail,
 * pinned headers and the "Other artifacts" group.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { Canvas } from './Canvas';
import type { Artifact } from '../types';

vi.mock('html2canvas', () => ({ default: vi.fn() }));
vi.mock('./Corpus3DView', () => ({ Corpus3DView: () => <div data-testid="corpus3d" /> }));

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

function Harness({ onOpenDetail = vi.fn() }: { onOpenDetail?: (id: string) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <Canvas
      artifacts={artifacts}
      selectedId={selected}
      onSelect={setSelected}
      onOpenDetail={onOpenDetail}
      onUpdate={vi.fn()}
      onToggleExpand={vi.fn()}
      expandedIds={new Set()}
      expandedCategories={new Map()}
      onToggleCategoryExpand={vi.fn()}
      onRefineWithAI={vi.fn()}
      onExpandLane={vi.fn()}
      onCollapseLane={vi.fn()}
      initialLayoutMode="mindmap"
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
});

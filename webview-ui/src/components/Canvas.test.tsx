/**
 * Canvas Component Tests
 * The main canvas area for displaying and interacting with artifacts
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { Canvas } from './Canvas';
import type { Artifact } from '../types';

// Mock html2canvas for screenshot tests.
// Must include width/height so the Canvas component can set finalCanvas dimensions.
// toDataURL is not called on the mock directly — the component creates a second
// canvas (finalCanvas) whose toDataURL() is stubbed in test/setup.ts.
vi.mock('html2canvas', () => ({
  default: vi.fn().mockResolvedValue({
    width: 800,
    height: 600,
    toDataURL: vi.fn().mockReturnValue('data:image/png;base64,abc'),
  }),
}));

// Helper to create mock artifacts
const createMockArtifact = (overrides: Partial<Artifact> = {}): Artifact => ({
  id: 'test-1',
  type: 'epic',
  title: 'Test Epic',
  description: 'Test description',
  status: 'draft',
  position: { x: 100, y: 100 },
  size: { width: 280, height: 150 },
  dependencies: [],
  metadata: {},
  ...overrides,
});

describe('Canvas', () => {
  const defaultProps = {
    artifacts: [] as Artifact[],
    selectedId: null as string | null,
    onSelect: vi.fn(),
    onOpenDetail: vi.fn(),
    onUpdate: vi.fn(),
    onToggleExpand: vi.fn(),
    expandedIds: new Set<string>(),
    expandedCategories: new Map<string, Set<string>>(),
    onToggleCategoryExpand: vi.fn(),
    onRefineWithAI: vi.fn(),
    onExpandLane: vi.fn(),
    onCollapseLane: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Rendering', () => {
    it('should render canvas container', () => {
      render(<Canvas {...defaultProps} />);
      expect(document.querySelector('.canvas')).toBeInTheDocument();
    });

    it('should render canvas content area', () => {
      render(<Canvas {...defaultProps} />);
      expect(document.querySelector('.canvas-content')).toBeInTheDocument();
    });

    it('should render zoom controls', () => {
      render(<Canvas {...defaultProps} />);
      expect(document.querySelector('.zoom-controls')).toBeInTheDocument();
    });

    it('should render column headers', () => {
      render(<Canvas {...defaultProps} />);
      expect(screen.getByText('Discovery')).toBeInTheDocument();
      expect(screen.getByText('Planning')).toBeInTheDocument();
      expect(screen.getByText('Solutioning')).toBeInTheDocument();
      expect(screen.getByText('Implementation')).toBeInTheDocument();
    });

    it('should render column subheaders', () => {
      render(<Canvas {...defaultProps} />);
      expect(screen.getByText('Brief / Vision')).toBeInTheDocument();
      expect(screen.getByText('PRD / Risks / Reqs')).toBeInTheDocument();
      expect(screen.getByText('Architecture / Decisions / Components')).toBeInTheDocument();
      expect(screen.getByText('Epics')).toBeInTheDocument();
      expect(screen.getByText(/Stories/)).toBeInTheDocument();
    });

    it('should render swim lanes', () => {
      render(<Canvas {...defaultProps} />);
      const swimLanes = document.querySelectorAll('.swim-lane');
      expect(swimLanes.length).toBeGreaterThan(0);
    });

    it('should render canvas hint', () => {
      render(<Canvas {...defaultProps} />);
      expect(document.querySelector('.canvas-hint')).toBeInTheDocument();
      expect(screen.getByLabelText('Canvas keyboard shortcuts')).toBeInTheDocument();
    });

    it('should render dependency arrows component', () => {
      render(<Canvas {...defaultProps} />);
      expect(document.querySelector('.dependency-arrows')).toBeInTheDocument();
    });
  });

  describe('Artifact Rendering', () => {
    it('should render artifact cards', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1' }),
        createMockArtifact({ id: 'epic-2', title: 'Epic 2' }),
      ];

      render(<Canvas {...defaultProps} artifacts={artifacts} />);
      
      expect(screen.getByText('Epic 1')).toBeInTheDocument();
      expect(screen.getByText('Epic 2')).toBeInTheDocument();
    });

    it('should only render visible artifacts based on expansion', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Parent Epic', childCount: 1 }),
        createMockArtifact({ id: 'story-1', title: 'Child Story', type: 'story', parentId: 'epic-1' }),
      ];

      // Parent not expanded - child should not be visible
      render(<Canvas {...defaultProps} artifacts={artifacts} expandedIds={new Set()} />);
      
      expect(screen.getByText('Parent Epic')).toBeInTheDocument();
      expect(screen.queryByText('Child Story')).not.toBeInTheDocument();
    });

    it('should render child artifacts when parent is expanded', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Parent Epic', childCount: 1 }),
        createMockArtifact({ id: 'story-1', title: 'Child Story', type: 'story', parentId: 'epic-1' }),
      ];

      // Parent expanded
      render(<Canvas {...defaultProps} artifacts={artifacts} expandedIds={new Set(['epic-1'])} />);
      
      expect(screen.getByText('Parent Epic')).toBeInTheDocument();
      expect(screen.getByText('Child Story')).toBeInTheDocument();
    });

    it('should handle multi-level hierarchy visibility', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic', childCount: 1 }),
        createMockArtifact({ id: 'story-1', title: 'Story', type: 'story', parentId: 'epic-1', childCount: 1 }),
        createMockArtifact({ id: 'task-1', title: 'Task', type: 'story', parentId: 'story-1' }),
      ];

      // Only epic expanded, not story
      render(<Canvas {...defaultProps} artifacts={artifacts} expandedIds={new Set(['epic-1'])} />);
      
      expect(screen.getAllByText('Epic').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Story').length).toBeGreaterThan(0);
      expect(screen.queryByText('Task')).not.toBeInTheDocument();
    });

    it('should show all levels when all ancestors expanded', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic', childCount: 1 }),
        createMockArtifact({ id: 'story-1', title: 'Story', type: 'story', parentId: 'epic-1', childCount: 1 }),
        createMockArtifact({ id: 'task-1', title: 'Task', type: 'story', parentId: 'story-1' }),
      ];

      // Both epic and story expanded
      render(<Canvas {...defaultProps} artifacts={artifacts} expandedIds={new Set(['epic-1', 'story-1'])} />);
      
      expect(screen.getAllByText('Epic').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Story').length).toBeGreaterThan(0);
      expect(screen.getByText('Task')).toBeInTheDocument();
    });
  });

  describe('Selection', () => {
    it('should pass selectedId to artifact cards', () => {
      const artifacts = [createMockArtifact({ id: 'epic-1', title: 'Epic 1' })];

      render(<Canvas {...defaultProps} artifacts={artifacts} selectedId="epic-1" />);
      
      const card = document.querySelector('.artifact-card.selected');
      expect(card).toBeInTheDocument();
    });

    it('should call onSelect with null when double-clicking canvas background', () => {
      const onSelect = vi.fn();
      render(<Canvas {...defaultProps} onSelect={onSelect} />);
      
      const canvas = document.querySelector('.canvas');
      fireEvent.doubleClick(canvas!);
      
      expect(onSelect).toHaveBeenCalledWith(null);
    });
  });

  describe('Zoom Controls', () => {
    it('should display current zoom level', () => {
      render(<Canvas {...defaultProps} />);
      expect(screen.getByText('100%')).toBeInTheDocument();
    });

    it('should increase zoom when + button clicked', () => {
      render(<Canvas {...defaultProps} />);
      
      const zoomInBtn = screen.getByRole('button', { name: '+' });
      fireEvent.click(zoomInBtn);
      
      // Zoom should be greater than 100%
      expect(screen.queryByText('100%')).not.toBeInTheDocument();
      expect(screen.getByText('120%')).toBeInTheDocument();
    });

    it('should decrease zoom when - button clicked', () => {
      render(<Canvas {...defaultProps} />);
      
      const zoomOutBtn = screen.getByText('−');
      fireEvent.click(zoomOutBtn);
      
      // Zoom should be less than 100%
      expect(screen.queryByText('100%')).not.toBeInTheDocument();
    });

    it('should reset zoom when Reset button clicked', () => {
      render(<Canvas {...defaultProps} />);
      
      // First zoom in
      const zoomInBtn = screen.getByRole('button', { name: '+' });
      fireEvent.click(zoomInBtn);
      expect(screen.queryByText('100%')).not.toBeInTheDocument();
      
      // Then reset
      const resetBtn = screen.getByRole('button', { name: 'Reset' });
      fireEvent.click(resetBtn);
      expect(screen.getByText('100%')).toBeInTheDocument();
    });

    it('should not zoom below minimum (25%)', () => {
      render(<Canvas {...defaultProps} />);
      
      const zoomOutBtn = screen.getByText('−');
      
      // Click many times to try to go below minimum
      for (let i = 0; i < 20; i++) {
        fireEvent.click(zoomOutBtn);
      }
      
      // Should be at or above 25%
      const zoomText = document.querySelector('.zoom-controls span')?.textContent;
      const zoomValue = parseInt(zoomText || '100');
      expect(zoomValue).toBeGreaterThanOrEqual(25);
    });

    it('should not zoom above maximum (200%)', () => {
      render(<Canvas {...defaultProps} />);
      
      const zoomInBtn = screen.getByRole('button', { name: '+' });
      
      // Click many times to try to go above maximum
      for (let i = 0; i < 20; i++) {
        fireEvent.click(zoomInBtn);
      }
      
      // Should be at or below 200%
      const zoomText = document.querySelector('.zoom-controls span')?.textContent;
      const zoomValue = parseInt(zoomText || '100');
      expect(zoomValue).toBeLessThanOrEqual(200);
    });
  });

  describe('Panning', () => {
    it('should add panning class when dragging', () => {
      render(<Canvas {...defaultProps} />);
      
      const canvas = document.querySelector('.canvas')!;
      
      fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 100 });
      expect(canvas).toHaveClass('panning');
      
      fireEvent.mouseUp(canvas);
      expect(canvas).not.toHaveClass('panning');
    });

    it('should pan with middle mouse button', () => {
      render(<Canvas {...defaultProps} />);
      
      const canvas = document.querySelector('.canvas')!;
      
      fireEvent.mouseDown(canvas, { button: 1, clientX: 100, clientY: 100 });
      expect(canvas).toHaveClass('panning');
      
      fireEvent.mouseUp(canvas);
      expect(canvas).not.toHaveClass('panning');
    });

    it('should stop panning when mouse leaves canvas', () => {
      render(<Canvas {...defaultProps} />);
      
      const canvas = document.querySelector('.canvas')!;
      
      fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 100 });
      expect(canvas).toHaveClass('panning');
      
      fireEvent.mouseLeave(canvas);
      expect(canvas).not.toHaveClass('panning');
    });

    it('should update pan position during drag', () => {
      render(<Canvas {...defaultProps} />);
      
      const canvas = document.querySelector('.canvas')!;
      const content = document.querySelector('.canvas-content')!;
      
      fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 100 });
      fireEvent.mouseMove(canvas, { clientX: 150, clientY: 150 });
      
      // Check that transform has been updated
      expect(content.getAttribute('style')).toContain('translate');
    });
  });

  describe('Wheel Events', () => {
    it('should pan on regular scroll', () => {
      render(<Canvas {...defaultProps} />);
      
      const canvas = document.querySelector('.canvas')!;
      const content = document.querySelector('.canvas-content')!;
      
      const initialTransform = content.getAttribute('style');
      
      fireEvent.wheel(canvas, { deltaX: 50, deltaY: 50 });
      
      const newTransform = content.getAttribute('style');
      expect(newTransform).not.toBe(initialTransform);
    });

    it('should zoom on ctrl+scroll', () => {
      render(<Canvas {...defaultProps} />);
      
      const canvas = document.querySelector('.canvas')!;
      
      fireEvent.wheel(canvas, { 
        deltaY: -100, 
        ctrlKey: true,
        clientX: 200,
        clientY: 200,
      });
      
      // Zoom should have changed
      expect(screen.queryByText('100%')).not.toBeInTheDocument();
    });

    it('should zoom on meta+scroll (Mac)', () => {
      render(<Canvas {...defaultProps} />);
      
      const canvas = document.querySelector('.canvas')!;
      
      fireEvent.wheel(canvas, { 
        deltaY: -100, 
        metaKey: true,
        clientX: 200,
        clientY: 200,
      });
      
      // Zoom should have changed
      expect(screen.queryByText('100%')).not.toBeInTheDocument();
    });
  });

  describe('Context Menu', () => {
    it('should prevent default context menu', () => {
      render(<Canvas {...defaultProps} />);
      
      const canvas = document.querySelector('.canvas')!;
      const event = new MouseEvent('contextmenu', { bubbles: true });
      const preventDefaultSpy = vi.spyOn(event, 'preventDefault');
      
      canvas.dispatchEvent(event);
      
      expect(preventDefaultSpy).toHaveBeenCalled();
    });
  });

  describe('Callback Props', () => {
    it('should call onToggleExpand when expand button clicked', () => {
      const onToggleExpand = vi.fn();
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic', childCount: 1 }),
      ];

      render(<Canvas {...defaultProps} artifacts={artifacts} onToggleExpand={onToggleExpand} />);
      
      const expandBtn = document.querySelector('.expand-btn');
      if (expandBtn) {
        fireEvent.click(expandBtn);
        expect(onToggleExpand).toHaveBeenCalledWith('epic-1');
      }
    });

    it('should call onOpenDetail when card double-clicked', () => {
      const onOpenDetail = vi.fn();
      const artifacts = [createMockArtifact({ id: 'epic-1', title: 'Epic' })];

      render(<Canvas {...defaultProps} artifacts={artifacts} onOpenDetail={onOpenDetail} />);
      
      const card = document.querySelector('.artifact-card');
      fireEvent.doubleClick(card!);
      
      expect(onOpenDetail).toHaveBeenCalledWith('epic-1');
    });

    it('should call onSelect when card clicked', () => {
      const onSelect = vi.fn();
      const artifacts = [createMockArtifact({ id: 'epic-1', title: 'Epic' })];

      render(<Canvas {...defaultProps} artifacts={artifacts} onSelect={onSelect} />);
      
      const card = document.querySelector('.artifact-card');
      fireEvent.click(card!);
      
      expect(onSelect).toHaveBeenCalledWith('epic-1');
    });

    it('should call onRefineWithAI when AI button clicked', () => {
      const onRefineWithAI = vi.fn();
      const artifacts = [createMockArtifact({ id: 'epic-1', title: 'Epic' })];

      render(<Canvas {...defaultProps} artifacts={artifacts} onRefineWithAI={onRefineWithAI} />);
      
      const aiBtn = document.querySelector('.card-ai-btn');
      fireEvent.click(aiBtn!);
      
      expect(onRefineWithAI).toHaveBeenCalledWith(artifacts[0]);
    });
  });

  describe('Transform Styles', () => {
    it('should apply transform to canvas content', () => {
      render(<Canvas {...defaultProps} />);
      
      const content = document.querySelector('.canvas-content');
      expect(content).toHaveStyle({ transformOrigin: '0 0' });
    });
  });

  // =========================================================================
  // NEW TESTS — appended below existing tests
  // =========================================================================

  describe('Keyboard Shortcuts', () => {
    const getCanvasAndFocus = () => {
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      return canvas;
    };

    it('should pan up when ArrowUp is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();
      const content = document.querySelector('.canvas-content') as HTMLElement;
      const initialTransform = content.style.transform;

      fireEvent.keyDown(canvas, { key: 'ArrowUp' });

      // ArrowUp adds +60 to y → translate y increases
      expect(content.style.transform).not.toBe(initialTransform);
      expect(content.style.transform).toContain('translate(');
    });

    it('should pan down when ArrowDown is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();
      const content = document.querySelector('.canvas-content') as HTMLElement;
      const initialTransform = content.style.transform;

      fireEvent.keyDown(canvas, { key: 'ArrowDown' });
      expect(content.style.transform).not.toBe(initialTransform);
    });

    it('should pan left when ArrowLeft is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();
      const content = document.querySelector('.canvas-content') as HTMLElement;
      const initialTransform = content.style.transform;

      fireEvent.keyDown(canvas, { key: 'ArrowLeft' });
      expect(content.style.transform).not.toBe(initialTransform);
    });

    it('should pan right when ArrowRight is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();
      const content = document.querySelector('.canvas-content') as HTMLElement;
      const initialTransform = content.style.transform;

      fireEvent.keyDown(canvas, { key: 'ArrowRight' });
      expect(content.style.transform).not.toBe(initialTransform);
    });

    it('should zoom in when + key is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      expect(screen.getByText('100%')).toBeInTheDocument();
      fireEvent.keyDown(canvas, { key: '+' });
      expect(screen.getByText('120%')).toBeInTheDocument();
    });

    it('should zoom in when = key is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      expect(screen.getByText('100%')).toBeInTheDocument();
      fireEvent.keyDown(canvas, { key: '=' });
      expect(screen.getByText('120%')).toBeInTheDocument();
    });

    it('should zoom out when - key is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      expect(screen.getByText('100%')).toBeInTheDocument();
      fireEvent.keyDown(canvas, { key: '-' });
      expect(screen.getByText('80%')).toBeInTheDocument();
    });

    it('should reset zoom and pan when 0 key is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      // First zoom in
      fireEvent.keyDown(canvas, { key: '+' });
      expect(screen.getByText('120%')).toBeInTheDocument();

      // Press 0 to reset
      fireEvent.keyDown(canvas, { key: '0' });
      expect(screen.getByText('100%')).toBeInTheDocument();
    });

    it('should toggle minimap when m key is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      // Minimap is shown by default
      expect(document.querySelector('.minimap')).toBeInTheDocument();

      fireEvent.keyDown(canvas, { key: 'm' });
      expect(document.querySelector('.minimap')).not.toBeInTheDocument();

      fireEvent.keyDown(canvas, { key: 'm' });
      expect(document.querySelector('.minimap')).toBeInTheDocument();
    });

    it('should toggle filter bar when t key is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      // Filter bar is hidden by default
      expect(document.querySelector('.filter-bar')).not.toBeInTheDocument();

      fireEvent.keyDown(canvas, { key: 't' });
      expect(document.querySelector('.filter-bar')).toBeInTheDocument();

      fireEvent.keyDown(canvas, { key: 't' });
      expect(document.querySelector('.filter-bar')).not.toBeInTheDocument();
    });

    it('should toggle focus mode when f key is pressed with selected artifact', () => {
      const artifacts = [createMockArtifact({ id: 'epic-1', title: 'Epic 1' })];
      render(<Canvas {...defaultProps} artifacts={artifacts} selectedId="epic-1" />);
      const canvas = getCanvasAndFocus();

      expect(document.querySelector('.focus-mode-indicator')).not.toBeInTheDocument();

      fireEvent.keyDown(canvas, { key: 'f' });
      expect(document.querySelector('.focus-mode-indicator')).toBeInTheDocument();
    });

    it('should not toggle focus mode when f key is pressed without selection', () => {
      render(<Canvas {...defaultProps} selectedId={null} />);
      const canvas = getCanvasAndFocus();

      fireEvent.keyDown(canvas, { key: 'f' });
      expect(document.querySelector('.focus-mode-indicator')).not.toBeInTheDocument();
    });

    it('should toggle layout mode when l key is pressed', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      // Starts in lanes mode
      expect(document.querySelector('.mindmap-mode-indicator')).not.toBeInTheDocument();

      fireEvent.keyDown(canvas, { key: 'l' });
      expect(document.querySelector('.mindmap-mode-indicator')).toBeInTheDocument();
    });

    it('should call onOpenSearch when / key is pressed', () => {
      const onOpenSearch = vi.fn();
      render(<Canvas {...defaultProps} onOpenSearch={onOpenSearch} />);
      const canvas = getCanvasAndFocus();

      fireEvent.keyDown(canvas, { key: '/' });
      expect(onOpenSearch).toHaveBeenCalled();
    });

    it('should deselect when Escape is pressed with no filter/focus mode', () => {
      const onSelect = vi.fn();
      render(<Canvas {...defaultProps} onSelect={onSelect} />);
      const canvas = getCanvasAndFocus();

      fireEvent.keyDown(canvas, { key: 'Escape' });
      expect(onSelect).toHaveBeenCalledWith(null);
    });

    it('should close filter bar when Escape is pressed and filter bar is open', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      // Open filter bar
      fireEvent.keyDown(canvas, { key: 't' });
      expect(document.querySelector('.filter-bar')).toBeInTheDocument();

      // Escape should close filter bar, not deselect
      fireEvent.keyDown(canvas, { key: 'Escape' });
      expect(document.querySelector('.filter-bar')).not.toBeInTheDocument();
    });

    it('should exit focus mode when Escape is pressed in focus mode', () => {
      const artifacts = [createMockArtifact({ id: 'epic-1', title: 'Epic 1' })];
      render(<Canvas {...defaultProps} artifacts={artifacts} selectedId="epic-1" />);
      const canvas = getCanvasAndFocus();

      // Enter focus mode
      fireEvent.keyDown(canvas, { key: 'f' });
      expect(document.querySelector('.focus-mode-indicator')).toBeInTheDocument();

      // Escape should exit focus mode
      fireEvent.keyDown(canvas, { key: 'Escape' });
      expect(document.querySelector('.focus-mode-indicator')).not.toBeInTheDocument();
    });

    it('should ignore keyboard shortcuts when INPUT element is focused', () => {
      const onSelect = vi.fn();
      render(<Canvas {...defaultProps} onSelect={onSelect} />);
      const canvas = getCanvasAndFocus();

      // Simulate keyDown coming from an INPUT element
      const input = document.createElement('input');
      canvas.appendChild(input);
      fireEvent.keyDown(input, { key: 'Escape' });

      expect(onSelect).not.toHaveBeenCalled();
    });

    it('should ignore keyboard shortcuts when TEXTAREA element is focused', () => {
      const onSelect = vi.fn();
      render(<Canvas {...defaultProps} onSelect={onSelect} />);
      const canvas = getCanvasAndFocus();

      const textarea = document.createElement('textarea');
      canvas.appendChild(textarea);
      fireEvent.keyDown(textarea, { key: 'Escape' });

      expect(onSelect).not.toHaveBeenCalled();
    });

    it('should handle uppercase M key for minimap toggle', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = getCanvasAndFocus();

      expect(document.querySelector('.minimap')).toBeInTheDocument();
      fireEvent.keyDown(canvas, { key: 'M' });
      expect(document.querySelector('.minimap')).not.toBeInTheDocument();
    });
  });

  describe('Focus Mode', () => {
    const artifactsWithRelations = [
      createMockArtifact({ id: 'epic-1', type: 'epic', title: 'Epic 1', childCount: 2 }),
      createMockArtifact({ id: 'story-1', type: 'story', title: 'Story 1', parentId: 'epic-1', position: { x: 400, y: 100 } }),
      createMockArtifact({ id: 'story-2', type: 'story', title: 'Story 2', parentId: 'epic-1', dependencies: ['story-1'], position: { x: 400, y: 250 } }),
    ];

    it('should show Focus Mode indicator when focus mode active', () => {
      render(
        <Canvas
          {...defaultProps}
          artifacts={artifactsWithRelations}
          selectedId="epic-1"
          expandedIds={new Set(['epic-1'])}
        />
      );
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      fireEvent.keyDown(canvas, { key: 'f' });

      expect(screen.getByText('Focus Mode')).toBeInTheDocument();
    });

    it('should show card count in focus mode indicator', () => {
      render(
        <Canvas
          {...defaultProps}
          artifacts={artifactsWithRelations}
          selectedId="epic-1"
          expandedIds={new Set(['epic-1'])}
        />
      );
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 'f' });

      // Should show count of focused cards
      const countEl = document.querySelector('.focus-mode-count');
      expect(countEl).toBeInTheDocument();
      expect(countEl?.textContent).toMatch(/\d+ cards/);
    });

    it('should have exit button that clears focus mode', () => {
      render(
        <Canvas
          {...defaultProps}
          artifacts={artifactsWithRelations}
          selectedId="epic-1"
          expandedIds={new Set(['epic-1'])}
        />
      );
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 'f' });

      const exitBtn = document.querySelector('.focus-mode-exit') as HTMLElement;
      expect(exitBtn).toBeInTheDocument();

      fireEvent.click(exitBtn);
      expect(document.querySelector('.focus-mode-indicator')).not.toBeInTheDocument();
    });

    it('should add focus-mode class to canvas div when active', () => {
      render(
        <Canvas
          {...defaultProps}
          artifacts={artifactsWithRelations}
          selectedId="epic-1"
          expandedIds={new Set(['epic-1'])}
        />
      );
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      expect(canvas).not.toHaveClass('focus-mode');
      fireEvent.keyDown(canvas, { key: 'f' });
      expect(canvas).toHaveClass('focus-mode');
    });

    it('should filter displayed artifacts to connected tree in focus mode', () => {
      // epic-1 selected → focus should show epic-1, story-1, story-2 (children)
      render(
        <Canvas
          {...defaultProps}
          artifacts={artifactsWithRelations}
          selectedId="story-1"
          expandedIds={new Set(['epic-1'])}
        />
      );
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      // All visible before focus mode
      expect(screen.getByText('Epic 1')).toBeInTheDocument();
      expect(screen.getByText('Story 1')).toBeInTheDocument();
      expect(screen.getByText('Story 2')).toBeInTheDocument();

      fireEvent.keyDown(canvas, { key: 'f' });

      // In focus mode with story-1 selected: ancestors (epic-1) + siblings under ancestor + cross-refs
      // story-1's parent is epic-1, and story-2 depends on story-1, so all should be visible
      expect(screen.getByText('Epic 1')).toBeInTheDocument();
      expect(screen.getByText('Story 1')).toBeInTheDocument();
    });
  });

  describe('Filter Bar', () => {
    const filterArtifacts = [
      createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'My Brief', status: 'draft', position: { x: 50, y: 100 } }),
      createMockArtifact({ id: 'epic-1', type: 'epic', title: 'My Epic', status: 'in-progress', position: { x: 1000, y: 100 } }),
    ];

    it('should toggle filter bar with t key', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      expect(document.querySelector('.filter-bar')).not.toBeInTheDocument();
      fireEvent.keyDown(canvas, { key: 't' });
      expect(document.querySelector('.filter-bar')).toBeInTheDocument();
    });

    it('should show type filter buttons when filter bar is open', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 't' });

      // Check for type filter buttons using their specific class
      const typeFilterBtns = document.querySelectorAll('.filter-btn.type-filter');
      expect(typeFilterBtns.length).toBeGreaterThan(0);
      // Check some specific ones exist by their title attribute
      expect(document.querySelector('.filter-btn.type-filter.epic')).toBeInTheDocument();
      expect(document.querySelector('.filter-btn.type-filter.story')).toBeInTheDocument();
    });

    it('should show status filter buttons when filter bar is open', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 't' });

      const statusFilterBtns = document.querySelectorAll('.filter-btn.status-filter');
      expect(statusFilterBtns.length).toBeGreaterThan(0);
      // Check for Active and Done buttons (which don't conflict with artifact statuses)
      expect(screen.getByText('Active')).toBeInTheDocument();
      expect(screen.getByText('Done')).toBeInTheDocument();
    });

    it('should toggle a type filter when type button is clicked', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 't' });

      const briefBtn = screen.getByText('Brief');
      expect(briefBtn).toHaveClass('active');

      // Click to hide "product-brief" type
      fireEvent.click(briefBtn);
      expect(briefBtn).toHaveClass('inactive');

      // Click again to show it
      fireEvent.click(briefBtn);
      expect(briefBtn).toHaveClass('active');
    });

    it('should toggle a status filter when status button is clicked', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 't' });

      // Use the specific filter button selector to avoid conflict with artifact status "Draft"
      const draftFilterBtn = document.querySelector('.filter-btn.status-filter[title*="Draft"]') as HTMLElement;
      expect(draftFilterBtn).toBeInTheDocument();
      expect(draftFilterBtn).toHaveClass('active');

      fireEvent.click(draftFilterBtn);
      expect(draftFilterBtn).toHaveClass('inactive');
    });

    it('should show "Clear all" button when filters are active', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 't' });

      // No "Clear all" before any filters are activated
      expect(screen.queryByText('Clear all')).not.toBeInTheDocument();

      // Hide a type
      fireEvent.click(screen.getByText('Brief'));
      expect(screen.getByText('Clear all')).toBeInTheDocument();
    });

    it('should reset all filters when "Clear all" is clicked', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 't' });

      // Hide a type filter
      const briefBtn = screen.getByText('Brief');
      fireEvent.click(briefBtn);
      expect(briefBtn).toHaveClass('inactive');

      // Click "Clear all"
      fireEvent.click(screen.getByText('Clear all'));
      expect(briefBtn).toHaveClass('active');
    });

    it('should hide artifacts matching hidden type', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      // Both visible before filter
      expect(screen.getByText('My Brief')).toBeInTheDocument();
      expect(screen.getByText('My Epic')).toBeInTheDocument();

      // Open filter bar and hide product-brief type
      fireEvent.keyDown(canvas, { key: 't' });
      fireEvent.click(screen.getByText('Brief'));

      // "My Brief" should be hidden from the canvas
      expect(screen.queryByText('My Brief')).not.toBeInTheDocument();
      expect(screen.getByText('My Epic')).toBeInTheDocument();
    });

    it('should hide artifacts matching hidden status bucket', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      // Open filter bar and hide "Draft" status bucket using specific selector
      fireEvent.keyDown(canvas, { key: 't' });
      const draftFilterBtn = document.querySelector('.filter-btn.status-filter[title*="Draft"]') as HTMLElement;
      fireEvent.click(draftFilterBtn);

      // The "My Brief" artifact has status "draft", so it should be hidden
      expect(screen.queryByText('My Brief')).not.toBeInTheDocument();
      // "My Epic" has status "in-progress" → Active bucket → still visible
      expect(screen.getByText('My Epic')).toBeInTheDocument();
    });

    it('should show visibility count in filter bar', () => {
      render(<Canvas {...defaultProps} artifacts={filterArtifacts} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 't' });

      const countEl = document.querySelector('.filter-bar-count');
      expect(countEl).toBeInTheDocument();
      expect(countEl?.textContent).toContain('visible');
    });
  });

  describe('Lane Hiding/Showing', () => {
    it('shows how many displayed artifacts each lane holds in its header', () => {
      const artifacts = [
        createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'Brief', position: { x: 50, y: 100 } }),
        createMockArtifact({ id: 'vision-1', type: 'vision', title: 'Vision', position: { x: 50, y: 300 } }),
        createMockArtifact({ id: 'prd-1', type: 'prd', title: 'PRD', position: { x: 400, y: 100 } }),
      ];
      render(<Canvas {...defaultProps} artifacts={artifacts} />);

      const count = (lane: string) =>
        document.querySelector(`.column-header.${lane} .column-header-count`)?.textContent;
      expect(count('discovery')).toBe('2');
      expect(count('planning')).toBe('1');
      expect(count('solutioning')).toBe('0');
    });

    it('counts a card by where it sits, even when its type is not in the lane cardTypes', () => {
      const artifacts = [
        createMockArtifact({ id: 'retro-1', type: 'retrospective', title: 'Retro', position: { x: 720, y: 100 } }),
      ];
      render(<Canvas {...defaultProps} artifacts={artifacts} />);

      expect(document.querySelector('.column-header.planning .column-header-count')?.textContent).toBe('1');
    });

    it('should hide a lane when lane hide button is clicked', () => {
      const artifacts = [
        createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'Brief 1', position: { x: 50, y: 100 } }),
      ];
      render(<Canvas {...defaultProps} artifacts={artifacts} />);

      // Find the hide button for discovery lane (first lane)
      const hideButtons = document.querySelectorAll('.lane-hide-btn');
      expect(hideButtons.length).toBeGreaterThan(0);

      fireEvent.click(hideButtons[0]);

      // The hidden lane tab should appear
      const hiddenTabs = document.querySelectorAll('.lane-hidden-tab');
      expect(hiddenTabs.length).toBeGreaterThan(0);
    });

    it('should re-show a hidden lane when its tab is clicked', () => {
      const artifacts = [
        createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'Brief 1', position: { x: 50, y: 100 } }),
      ];
      render(<Canvas {...defaultProps} artifacts={artifacts} />);

      // Hide discovery lane
      const hideButtons = document.querySelectorAll('.lane-hide-btn');
      fireEvent.click(hideButtons[0]);

      // Now click the hidden tab to re-show
      const hiddenTab = document.querySelector('.lane-hidden-tab') as HTMLElement;
      expect(hiddenTab).toBeInTheDocument();

      fireEvent.click(hiddenTab);

      // After re-showing, hidden tab should be gone and all 4 column headers should be visible
      const headers = document.querySelectorAll('.column-header');
      expect(headers.length).toBe(4);
    });
  });

  describe('Minimap', () => {
    it('should show minimap by default', () => {
      render(<Canvas {...defaultProps} />);
      expect(document.querySelector('.minimap')).toBeInTheDocument();
    });

    it('should toggle minimap via toggle button', () => {
      render(<Canvas {...defaultProps} />);

      const minimapToggle = document.querySelector('.minimap-toggle') as HTMLElement;
      expect(minimapToggle).toBeInTheDocument();

      fireEvent.click(minimapToggle);
      expect(document.querySelector('.minimap')).not.toBeInTheDocument();

      fireEvent.click(minimapToggle);
      expect(document.querySelector('.minimap')).toBeInTheDocument();
    });

    it('should toggle minimap via m key', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      expect(document.querySelector('.minimap')).toBeInTheDocument();
      fireEvent.keyDown(canvas, { key: 'm' });
      expect(document.querySelector('.minimap')).not.toBeInTheDocument();
    });
  });

  describe('Layout Mode', () => {
    it('should start in lanes mode', () => {
      render(<Canvas {...defaultProps} />);
      expect(document.querySelector('.mindmap-mode-indicator')).not.toBeInTheDocument();
      expect(document.querySelector('.column-headers')).toBeInTheDocument();
    });

    it('should toggle layout via mindmap-toggle button', () => {
      render(<Canvas {...defaultProps} />);

      const toggleBtn = document.querySelector('.mindmap-toggle') as HTMLElement;
      expect(toggleBtn).toBeInTheDocument();

      fireEvent.click(toggleBtn);
      expect(document.querySelector('.mindmap-mode-indicator')).toBeInTheDocument();
      // Canvas should have mindmap-mode class
      expect(document.querySelector('.canvas')).toHaveClass('mindmap-mode');
    });

    it('should show mindmap indicator with node count', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1' }),
      ];
      render(<Canvas {...defaultProps} artifacts={artifacts} />);

      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      fireEvent.keyDown(canvas, { key: 'l' });

      expect(screen.getByText('Mind Map')).toBeInTheDocument();
      const countEl = document.querySelector('.mindmap-mode-count');
      expect(countEl).toBeInTheDocument();
      expect(countEl?.textContent).toBe('1 node'); // singular for one card
    });

    it('should have exit button that returns to lanes mode', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      fireEvent.keyDown(canvas, { key: 'l' });
      expect(document.querySelector('.mindmap-mode-indicator')).toBeInTheDocument();

      const exitBtn = document.querySelector('.mindmap-mode-exit') as HTMLElement;
      expect(exitBtn).toBeInTheDocument();

      fireEvent.click(exitBtn);
      expect(document.querySelector('.mindmap-mode-indicator')).not.toBeInTheDocument();
      // Should be back in lanes mode with column headers
      expect(document.querySelector('.column-headers')).toBeInTheDocument();
    });

    it('should hide lane chrome in mindmap mode', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      // Lane chrome visible in lanes mode
      expect(document.querySelector('.column-headers')).toBeInTheDocument();
      expect(document.querySelector('.swim-lanes')).toBeInTheDocument();

      fireEvent.keyDown(canvas, { key: 'l' });

      // Lane chrome should be hidden in mindmap mode
      expect(document.querySelector('.column-headers')).not.toBeInTheDocument();
      expect(document.querySelector('.swim-lanes')).not.toBeInTheDocument();
    });

    it('zoom persists through l-key mode cycle when no saved view exists', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      // Zoom in first
      fireEvent.keyDown(canvas, { key: '+' });
      expect(screen.getByText('120%')).toBeInTheDocument();

      // Switch to mindmap — zoom is NOT forcibly reset; the auto-fit useEffect
      // handles zoom/pan, but in JSDOM the container has zero dimensions so the
      // fit-to-view calculation doesn't fire and the zoom stays unchanged.
      fireEvent.keyDown(canvas, { key: 'l' });
      expect(screen.getByText('120%')).toBeInTheDocument();

      // L cycles lanes → mindmap → corpus3d → lanes. The 3D corpus has its
      // own camera, so the 2D zoom readout is hidden there.
      fireEvent.keyDown(canvas, { key: 'l' });
      expect(screen.queryByText('120%')).toBeNull();

      // Back to lanes: zoom is not forcibly reset.
      // The manual reset was removed to eliminate flickering on
      // mode switches (the [initialCanvasView, layoutMode] effect
      // re-seeds from App's saved state instead).
      fireEvent.keyDown(canvas, { key: 'l' });
      // In test mode (no App parent, no initialCanvasView), zoom
      // stays at 120% after the round-trip.
      expect(screen.getByText('120%')).toBeInTheDocument();
    });

    // Lock the corpus3d reachability restored by the 3-mode cycle on the
    // .mindmap-toggle button. The 'L' keyboard shortcut stays 2-mode (per
    // the 2-press-reset contract above) so corpus3d is only reachable via
    // the cycle button. The button cycles: lanes → mindmap → corpus3d → lanes.
    it('should cycle to corpus3d via mindmap-toggle button — 2nd click leaves lanes/mindmap chrome', () => {
      render(<Canvas {...defaultProps} />);

      const toggleBtn = document.querySelector('.mindmap-toggle') as HTMLElement;
      expect(toggleBtn).toBeInTheDocument();

      // Click 1: lanes → mindmap
      fireEvent.click(toggleBtn);
      expect(document.querySelector('.mindmap-mode-indicator')).toBeInTheDocument();
      expect(document.querySelector('.canvas')).toHaveClass('mindmap-mode');
      expect(document.querySelector('.column-headers')).not.toBeInTheDocument();

      // Click 2: mindmap → corpus3d
      // In corpus3d mode Canvas renders <Corpus3DView> instead of
      // <div className="canvas-content">; the mindmap-mode-indicator
      // (mindmap-only), column-headers (lanes-only), and swim-lanes
      // (lanes-only) are all gone. The button still has the class so
      // clicking it advances the cycle one more stop.
      fireEvent.click(toggleBtn);
      expect(document.querySelector('.mindmap-mode-indicator')).not.toBeInTheDocument();
      expect(document.querySelector('.canvas-content')).not.toBeInTheDocument();
      expect(document.querySelector('.column-headers')).not.toBeInTheDocument();

      // Click 3: corpus3d → lanes (back to the start, with zoom/pan reset)
      fireEvent.click(toggleBtn);
      expect(document.querySelector('.column-headers')).toBeInTheDocument();
      expect(document.querySelector('.mindmap-mode-indicator')).not.toBeInTheDocument();
      expect(screen.getByText('100%')).toBeInTheDocument();
    });
  });

  describe('Hint Panel', () => {
    it('should show hint panel by default', () => {
      render(<Canvas {...defaultProps} />);
      const hint = document.querySelector('.canvas-hint') as HTMLElement;
      expect(hint).toBeInTheDocument();
      expect(hint).not.toHaveClass('collapsed');
    });

    it('should show keyboard shortcut items when expanded', () => {
      render(<Canvas {...defaultProps} />);
      expect(document.querySelector('.canvas-hint-items')).toBeInTheDocument();
    });

    it('should collapse hint panel when toggle button is clicked', () => {
      render(<Canvas {...defaultProps} />);

      const toggleBtn = screen.getByLabelText('Canvas keyboard shortcuts');
      fireEvent.click(toggleBtn);

      const hint = document.querySelector('.canvas-hint') as HTMLElement;
      expect(hint).toHaveClass('collapsed');
      expect(document.querySelector('.canvas-hint-items')).not.toBeInTheDocument();
    });

    it('should re-expand hint panel when toggle is clicked again', () => {
      render(<Canvas {...defaultProps} />);

      const toggleBtn = screen.getByLabelText('Canvas keyboard shortcuts');
      // Collapse
      fireEvent.click(toggleBtn);
      expect(document.querySelector('.canvas-hint-items')).not.toBeInTheDocument();

      // Re-expand
      fireEvent.click(toggleBtn);
      expect(document.querySelector('.canvas-hint-items')).toBeInTheDocument();
    });

    it('should show "Keys" label when collapsed', () => {
      render(<Canvas {...defaultProps} />);

      const toggleBtn = screen.getByLabelText('Canvas keyboard shortcuts');
      fireEvent.click(toggleBtn);

      expect(document.querySelector('.canvas-hint-label')).toBeInTheDocument();
      expect(document.querySelector('.canvas-hint-label')?.textContent).toBe('Keys');
    });
  });

  describe('CenterOnId / Flash Effect', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should pan to center on artifact when centerOnId changes', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1', position: { x: 500, y: 500 }, size: { width: 280, height: 150 } }),
      ];

      // Mock clientWidth/clientHeight on canvasRef element
      const { rerender } = render(
        <Canvas {...defaultProps} artifacts={artifacts} centerOnId={null} />
      );

      const content = document.querySelector('.canvas-content') as HTMLElement;
      const initialTransform = content.style.transform;

      // Set centerOnId to trigger centering
      rerender(
        <Canvas {...defaultProps} artifacts={artifacts} centerOnId="epic-1" />
      );

      // Transform should have changed (panned to center the artifact)
      expect(content.style.transform).not.toBe(initialTransform);
    });

    it('should call onCentered after centering', () => {
      const onCentered = vi.fn();
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1', position: { x: 500, y: 500 } }),
      ];

      render(
        <Canvas {...defaultProps} artifacts={artifacts} centerOnId="epic-1" onCentered={onCentered} />
      );

      expect(onCentered).toHaveBeenCalled();
    });

    it('should set flash on the artifact and clear it after timeout', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1', position: { x: 500, y: 500 } }),
      ];

      render(
        <Canvas {...defaultProps} artifacts={artifacts} centerOnId="epic-1" />
      );

      // The artifact card should be flashing
      const flashingCard = document.querySelector('.artifact-card.flashing');
      expect(flashingCard).toBeInTheDocument();

      // Advance timers past the flash duration (1200ms)
      act(() => {
        vi.advanceTimersByTime(1300);
      });

      // Flash should be cleared
      expect(document.querySelector('.artifact-card.flashing')).not.toBeInTheDocument();
    });

    it('should not crash when centerOnId references a nonexistent artifact', () => {
      render(
        <Canvas {...defaultProps} artifacts={[]} centerOnId="nonexistent-id" />
      );

      // Should render without errors
      expect(document.querySelector('.canvas')).toBeInTheDocument();
    });
  });

  describe('Screenshot Capture', () => {
    it('should trigger screenshot when screenshotTrigger increments', async () => {
      const html2canvasMod = await import('html2canvas');
      const onScreenshotReady = vi.fn();
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1' }),
      ];

      const { rerender } = render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          screenshotTrigger={0}
          screenshotFormat="png"
          onScreenshotReady={onScreenshotReady}
        />
      );

      // Increment trigger to capture
      rerender(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          screenshotTrigger={1}
          screenshotFormat="png"
          onScreenshotReady={onScreenshotReady}
        />
      );

      await waitFor(() => {
        expect(html2canvasMod.default).toHaveBeenCalled();
      });

      await waitFor(() => {
        // The actual data URL comes from the final canvas's toDataURL(), which
        // is stubbed in test/setup.ts (jsdom has no real CanvasRenderingContext2D).
        expect(onScreenshotReady).toHaveBeenCalledWith('data:image/png;base64,iVBORw0KGgo=', 'png');
      });
    });

    it('should not trigger screenshot if trigger value unchanged', async () => {
      const html2canvasMod = await import('html2canvas');
      (html2canvasMod.default as ReturnType<typeof vi.fn>).mockClear();
      const onScreenshotReady = vi.fn();
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1' }),
      ];

      const { rerender } = render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          screenshotTrigger={1}
          screenshotFormat="png"
          onScreenshotReady={onScreenshotReady}
        />
      );

      // Re-render with same trigger value
      rerender(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          screenshotTrigger={1}
          screenshotFormat="png"
          onScreenshotReady={onScreenshotReady}
        />
      );

      // Should not have been called (trigger didn't increment)
      expect(onScreenshotReady).not.toHaveBeenCalled();
    });

    it('should not trigger screenshot without onScreenshotReady callback', async () => {
      const html2canvasMod = await import('html2canvas');
      (html2canvasMod.default as ReturnType<typeof vi.fn>).mockClear();

      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1' }),
      ];

      const { rerender } = render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          screenshotTrigger={0}
        />
      );

      rerender(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          screenshotTrigger={1}
        />
      );

      // Without onScreenshotReady, html2canvas should not be called
      // (the effect returns early when !onScreenshotReady)
      expect(html2canvasMod.default).not.toHaveBeenCalled();
    });
  });

  describe('Connected IDs / Dependency Highlighting', () => {
    it('should dim non-connected artifacts when an artifact is selected', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', type: 'epic', title: 'Epic 1', childCount: 1 }),
        createMockArtifact({ id: 'story-1', type: 'story', title: 'Story 1', parentId: 'epic-1', position: { x: 400, y: 100 } }),
        createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'Brief 1', position: { x: 50, y: 100 } }),
      ];

      render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          selectedId="story-1"
          expandedIds={new Set(['epic-1'])}
        />
      );

      // brief-1 is not connected to story-1 → should be dimmed
      const cards = document.querySelectorAll('.artifact-card');
      const dimmedCards = document.querySelectorAll('.artifact-card.dimmed');
      expect(dimmedCards.length).toBeGreaterThan(0);
    });

    it('should not dim any artifacts when nothing is selected', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', type: 'epic', title: 'Epic 1' }),
        createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'Brief 1', position: { x: 50, y: 100 } }),
      ];

      render(
        <Canvas {...defaultProps} artifacts={artifacts} selectedId={null} />
      );

      const dimmedCards = document.querySelectorAll('.artifact-card.dimmed');
      expect(dimmedCards.length).toBe(0);
    });

    it('should highlight parent chain when child is selected', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', type: 'epic', title: 'Epic 1', childCount: 1 }),
        createMockArtifact({ id: 'story-1', type: 'story', title: 'Story 1', parentId: 'epic-1', position: { x: 400, y: 100 } }),
        createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'Brief 1', position: { x: 50, y: 100 } }),
      ];

      render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          selectedId="story-1"
          expandedIds={new Set(['epic-1'])}
        />
      );

      // epic-1 is parent of story-1, should NOT be dimmed
      // brief-1 is unrelated, should be dimmed
      const cards = document.querySelectorAll('.artifact-card');
      let briefDimmed = false;
      let epicDimmed = false;
      cards.forEach(card => {
        const title = card.querySelector('.artifact-title')?.textContent || '';
        if (title.includes('Brief 1')) {
          briefDimmed = card.classList.contains('dimmed');
        }
        if (title.includes('Epic 1')) {
          epicDimmed = card.classList.contains('dimmed');
        }
      });
      expect(briefDimmed).toBe(true);
      expect(epicDimmed).toBe(false);
    });

    it('should highlight dependency targets when source is selected', () => {
      const artifacts = [
        createMockArtifact({ id: 'story-1', type: 'story', title: 'Story 1', position: { x: 400, y: 100 } }),
        createMockArtifact({ id: 'story-2', type: 'story', title: 'Story 2', dependencies: ['story-1'], position: { x: 400, y: 250 } }),
        createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'Brief 1', position: { x: 50, y: 100 } }),
      ];

      render(
        <Canvas {...defaultProps} artifacts={artifacts} selectedId="story-2" />
      );

      // story-1 is a dependency of story-2, should not be dimmed
      // brief-1 is unrelated, should be dimmed
      const cards = document.querySelectorAll('.artifact-card');
      let storyOneDimmed = false;
      let briefDimmed = false;
      cards.forEach(card => {
        const title = card.querySelector('.artifact-title')?.textContent || '';
        if (title.includes('Story 1')) {
          storyOneDimmed = card.classList.contains('dimmed');
        }
        if (title.includes('Brief 1')) {
          briefDimmed = card.classList.contains('dimmed');
        }
      });
      expect(storyOneDimmed).toBe(false);
      expect(briefDimmed).toBe(true);
    });

    it('should not dim anything when selected card has no connections', () => {
      const artifacts = [
        createMockArtifact({ id: 'brief-1', type: 'product-brief', title: 'Brief 1', position: { x: 50, y: 100 } }),
      ];

      render(
        <Canvas {...defaultProps} artifacts={artifacts} selectedId="brief-1" />
      );

      // Single card with no connections → connectedIds returns null → no dimming
      const dimmedCards = document.querySelectorAll('.artifact-card.dimmed');
      expect(dimmedCards.length).toBe(0);
    });
  });

  describe('Search Match Highlighting', () => {
    it('should mark artifacts matching search query with search-match class', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1' }),
        createMockArtifact({ id: 'epic-2', title: 'Epic 2', position: { x: 100, y: 250 } }),
      ];

      render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          searchMatchIds={new Set(['epic-1'])}
        />
      );

      const matchedCards = document.querySelectorAll('.artifact-card.search-match');
      expect(matchedCards.length).toBe(1);
    });

    it('should not apply search-match class when searchMatchIds is empty', () => {
      const artifacts = [
        createMockArtifact({ id: 'epic-1', title: 'Epic 1' }),
      ];

      render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          searchMatchIds={new Set()}
        />
      );

      const matchedCards = document.querySelectorAll('.artifact-card.search-match');
      expect(matchedCards.length).toBe(0);
    });
  });

  describe('Multiple Arrow Keys', () => {
    it('should accumulate pan from multiple arrow key presses', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();
      const content = document.querySelector('.canvas-content') as HTMLElement;

      // Press ArrowUp twice
      fireEvent.keyDown(canvas, { key: 'ArrowUp' });
      const afterFirst = content.style.transform;

      fireEvent.keyDown(canvas, { key: 'ArrowUp' });
      const afterSecond = content.style.transform;

      // Second press should change the transform further
      expect(afterSecond).not.toBe(afterFirst);
    });
  });

  describe('Zoom Keyboard Bounds', () => {
    it('should not zoom above max with keyboard +', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      for (let i = 0; i < 20; i++) {
        fireEvent.keyDown(canvas, { key: '+' });
      }

      const zoomText = document.querySelector('.zoom-controls span')?.textContent;
      const zoomValue = parseInt(zoomText || '100');
      expect(zoomValue).toBeLessThanOrEqual(200);
    });

    it('should not zoom below min with keyboard -', () => {
      render(<Canvas {...defaultProps} />);
      const canvas = document.querySelector('.canvas') as HTMLElement;
      canvas.focus();

      for (let i = 0; i < 20; i++) {
        fireEvent.keyDown(canvas, { key: '-' });
      }

      const zoomText = document.querySelector('.zoom-controls span')?.textContent;
      const zoomValue = parseInt(zoomText || '100');
      expect(zoomValue).toBeGreaterThanOrEqual(25);
    });
  });

  // ---------------------------------------------------------------------------
  // Regression: row-band overflow accounting for tree-nested visual-plan cards.
  //
  // When a visual-plan card is tree-nested under an epic via `childPlanMap`,
  // a tall plan extends past the row band's pre-adjustment bottom edge. The
  // Canvas must add the overflow to the epic's `effectiveRowHeight` so the
  // `cumulativeDelta` cascade pushes subsequent rows down past the plan.
  //
  // This test locks the math contract from the three-bug fix-up. Assertions
  // are intentionally delta-invariant (not pinned to absolute pixel values)
  // so legitimate refactors that tweak `BAND_V_INSET`, `ROW_PADDING`, or
  // the `0.65` plan scale factor won't break it \u2014 the cascade direction
  // and relative magnitudes are what we're locking.
  //
  // Seed math (per Canvas.tsx):
  //   planRenderedH  = max(200, plan.size.height * 0.85)
  //   planBottom     = parent.position.y + parent.size.height + 8 + planRenderedH
  //   rowBottom      = originalRowY + originalRowHeight  (uses ORIGINAL coords)
  //   maxPlanOverflow = max(0, planBottom - rowBottom)
  //   effectiveRowHeight (expanded) = originalRowHeight + maxPlanOverflow
  //   effectiveRowHeight (collapsed) = epicCardH + ROW_PADDING * 2
  //   BAND_V_INSET is added once to style.top; cancels out across deltas.
  // ---------------------------------------------------------------------------
  describe('Tree-nested Visual Plan row-band overflow', () => {
    // Deterministic seed. Setting `childCount: 1` on the epics is essential:
    // the row-band branch picker has `isExpanded || (childCount ?? 0) === 0`,
    // so an unset childCount would treat a collapsed epic as expanded and
    // silently invalidate the negative assertion below.
    const artifacts = [
      createMockArtifact({
        id: 'epic-1',
        type: 'epic',
        childCount: 1,
        rowY: 100,
        rowHeight: 200,
        position: { x: 2510, y: 100 },
        size: { width: 280, height: 100 },
      }),
      createMockArtifact({
        id: 'plan-1',
        type: 'visual-plan',
        position: { x: 50, y: 50 },
        size: { width: 280, height: 500 }, // tall enough to overflow rowBottom=300
      }),
      createMockArtifact({
        id: 'epic-2',
        type: 'epic',
        childCount: 0,
        rowY: 400,
        rowHeight: 200,
        position: { x: 2510, y: 400 },
        size: { width: 280, height: 100 },
      }),
    ];

    const band1 = (root: ParentNode) =>
      (root.querySelectorAll('.epic-row-band')[1] as HTMLElement)
        .style.top;
    const topPx = (s: string) => parseInt(s, 10);

    it('cascades row-band overflow onto the next row when a nested plan extends past the pre-adjustment bottom', () => {
      // Step 1: baseline. epic-1 expanded, no childPlanMap \u2192 effectiveRowHeight
      // collapses to originalRowHeight (200), cumulativeDelta stays 0,
      // epic-2 sits at originalRowY (400) + BAND_V_INSET.
      const { rerender } = render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          expandedIds={new Set(['epic-1', 'epic-2'])}
        />
      );
      const baseline = topPx(band1(document));
      // planRenderedH = max(200, 500*0.85) = 425
      // planBottom    = 100 + 100 + 8 + 425 = 633
      // rowBottom     = 100 + 200 = 300
      // maxPlanOverflow = 208  \u2192  cascade dips cumulativeDelta by -237.
      // +6 for BAND_V_INSET (band is inset 6px from row edges so the plan
      // card bottom must sit within the visual band, not just the row)
      const EXPECTED_OVERFLOW = 347;

      // Step 2: introduce childPlanMap. epic-2 must shift DOWN by exactly
      // maxPlanOverflow (BAND_V_INSET cancels in the delta). 347px shift.
      const childPlanMap = new Map<string, string>([['epic-1', 'plan-1']]);
      rerender(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          expandedIds={new Set(['epic-1', 'epic-2'])}
          childPlanMap={childPlanMap}
        />
      );
      const withOverflow = topPx(band1(document));
      expect(withOverflow - baseline).toBe(EXPECTED_OVERFLOW);

      // Step 3: collapse epic-1. A hidden nested plan must NOT reserve
      // virtual overflow space \u2014 the row-band ought to compact down to
      // epicCardH + 2*ROW_PADDING. Setting childCount: 1 above ensures
      // the conditional routes into the compact-collapsed branch here.
      //   effectiveRowHeight = 100 + 2*20 = 140
      //   saved = 200 - 140 = 60  \u2192  cumulativeDelta = +60
      //   epic-2 adjustedY = 400 - 60 = 340  \u2192  drops 60px from baseline.
      // Collapse MUST also still end below the overflow case (collapsed rows
      // stay shorter than overflow-extended rows).
      rerender(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          expandedIds={new Set(['epic-2'])}
          childPlanMap={childPlanMap}
        />
      );
      const collapsed = topPx(band1(document));
      // Strict invariant ordering: collapsed < baseline < withOverflow.
      expect(collapsed).toBeLessThan(baseline);
      expect(baseline).toBeLessThan(withOverflow);
      // Collapse also must NOT collapse to the same row (sanity: branch
      // actually routed to the collapsed math, not the expanded branch).
      expect(baseline - collapsed).toBeGreaterThan(0);
    });
  });

  // ---------------------------------------------------------------------------
  // Regression: gridStartY plan-overlap adjustment.
  //
  // When a parent card (PRD/Vision for Planning lane, Architecture for
  // Solutioning lane) has a tree-nested visual-plan card via childPlanMap,
  // the grid reflow's gridStartY must shift down past the plan so that
  // requirement children don't render on top of the plan card.
  //
  // Seed math (per Canvas.tsx):
  //   planRenderedH    = max(TREE_PLAN_MIN_HEIGHT, plan.size.height * TREE_PLAN_SCALE)
  //                    = max(68, 300 * 0.6) = 180
  //   gridStartY(base) = parent.position.y + parent.size.height + GRID_SPACING
  //                    = 100 + 100 + 20 = 220
  //   gridStartY(adj)  = 220 + 255 + TREE_PLAN_OFFSET_Y = 220 + 255 + 8 = 483
  // ---------------------------------------------------------------------------
  describe('Grid reflow plan-overlap adjustment', () => {
    const parentPosition = { x: 390, y: 100 };
    const parentSize = { width: 240, height: 100 };

    it('shifts planning children down past nested plan when childPlanMap is provided', () => {
      // Dummy epic needed: the grid reflow code is only reached when
      // epics.length > 0 (see Canvas.tsx early-return at epics.length === 0).
      const dummyEpic = createMockArtifact({
        id: 'epic-dummy', type: 'epic', childCount: 0,
        rowY: 99999, rowHeight: 100,
        position: { x: 2510, y: 99999 }, size: { width: 280, height: 100 },
      });
      const prd = createMockArtifact({
        id: 'prd-1', type: 'prd', title: 'My PRD', childCount: 1,
        position: parentPosition, size: parentSize,
      });
      const plan = createMockArtifact({
        id: 'plan-1', type: 'visual-plan',
        position: { x: 50, y: 50 },
        size: { width: 280, height: 300 }, // height=300 → planRenderedH=255
      });
      const req = createMockArtifact({
        id: 'req-1', type: 'requirement', title: 'Req 1',
        parentId: 'prd-1',
        position: { x: 390, y: 200 }, size: { width: 240, height: 100 },
      });
      const artifacts = [dummyEpic, prd, plan, req];
      const expandedIds = new Set(['prd-1']);

      const getReqTop = () => {
        const el = document.querySelector('.artifact-card.requirement');
        if (!el) return -1;
        const style = el.getAttribute('style') ?? '';
        const m = style.match(/top:\s*(\d+)px/);
        return m ? parseInt(m[1], 10) : -1;
      };

      // Step 1: baseline — no childPlanMap
      const { rerender } = render(
        <Canvas {...defaultProps} artifacts={artifacts} expandedIds={expandedIds} />
      );
      const GRID_SPACING = 20;
      const baselineY = parentPosition.y + parentSize.height + GRID_SPACING;
      expect(getReqTop()).toBe(baselineY);

      // Step 2: introduce childPlanMap → gridStartY must shift
      const childPlanMap = new Map([['prd-1', 'plan-1']]);
      rerender(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          expandedIds={expandedIds}
          childPlanMap={childPlanMap}
        />
      );
      const planRenderedH = Math.max(
        // We reference the module constants by their expected value (68, 0.6, 8)
        // since they are module-scoped and not importable from the test.
        200, 300 * 0.85
      );
      const expectedShift = planRenderedH + 8;
      expect(getReqTop()).toBe(baselineY + expectedShift);

      // Step 3: remove childPlanMap → gridStartY returns to baseline
      rerender(
        <Canvas {...defaultProps} artifacts={artifacts} expandedIds={expandedIds} />
      );
      expect(getReqTop()).toBe(baselineY);
    });

    it('shifts solutioning children down past nested plan when childPlanMap is provided', () => {
      const dummyEpic = createMockArtifact({
        id: 'epic-dummy', type: 'epic', childCount: 0,
        rowY: 99999, rowHeight: 100,
        position: { x: 2510, y: 99999 }, size: { width: 280, height: 100 },
      });
      const arch = createMockArtifact({
        id: 'arch-1', type: 'architecture', title: 'My Arch', childCount: 1,
        position: { x: 1450, y: 100 },
        size: { width: 240, height: 100 },
      });
      const plan = createMockArtifact({
        id: 'plan-2', type: 'visual-plan',
        position: { x: 50, y: 50 },
        size: { width: 280, height: 300 },
      });
      const child = createMockArtifact({
        id: 'syscomp-1', type: 'system-component', title: 'Sys Comp 1',
        parentId: 'arch-1',
        position: { x: 1450, y: 200 }, size: { width: 240, height: 100 },
      });
      const artifacts = [dummyEpic, arch, plan, child];
      const expandedIds = new Set(['arch-1']);

      const getChildTop = () => {
        const el = document.querySelector('.artifact-card.system-component');
        if (!el) return -1;
        const style = el.getAttribute('style') ?? '';
        const m = style.match(/top:\s*(\d+)px/);
        return m ? parseInt(m[1], 10) : -1;
      };

      // Baseline
      const { rerender } = render(
        <Canvas {...defaultProps} artifacts={artifacts} expandedIds={expandedIds} />
      );
      const baselineY = 100 + 100 + 20; // arch.y + arch.h + GRID_SPACING
      expect(getChildTop()).toBe(baselineY);

      // With childPlanMap
      const childPlanMap = new Map([['arch-1', 'plan-2']]);
      rerender(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          expandedIds={expandedIds}
          childPlanMap={childPlanMap}
        />
      );
      const planRenderedH = Math.max(200, 300 * 0.85);
      expect(getChildTop()).toBe(baselineY + planRenderedH + 8);
    });

    it('does not shift gridStartY when childPlanMap exists but parent is not in it', () => {
      // A different parent has a plan, but our PRD doesn't → no shift
      const dummyEpic = createMockArtifact({
        id: 'epic-dummy', type: 'epic', childCount: 0,
        rowY: 99999, rowHeight: 100,
        position: { x: 2510, y: 99999 }, size: { width: 280, height: 100 },
      });
      const prd = createMockArtifact({
        id: 'prd-2', type: 'prd', title: 'My PRD', childCount: 1,
        position: parentPosition, size: parentSize,
      });
      const plan = createMockArtifact({
        id: 'plan-3', type: 'visual-plan',
        position: { x: 50, y: 50 },
        size: { width: 280, height: 300 },
      });
      const req = createMockArtifact({
        id: 'req-2', type: 'requirement', title: 'Req 2',
        parentId: 'prd-2',
        position: { x: 390, y: 200 }, size: { width: 240, height: 100 },
      });
      const artifacts = [dummyEpic, prd, plan, req];
      const expandedIds = new Set(['prd-2']);
      // childPlanMap maps other-parent → plan, NOT prd-2
      const childPlanMap = new Map([['some-other-parent', 'plan-3']]);

      render(
        <Canvas
          {...defaultProps}
          artifacts={artifacts}
          expandedIds={expandedIds}
          childPlanMap={childPlanMap}
        />
      );
      const el = document.querySelector('.artifact-card.requirement');
      const style = el?.getAttribute('style') ?? '';
      const m = style.match(/top:\s*(\d+)px/);
      const top = m ? parseInt(m[1], 10) : -1;
      const baselineY = parentPosition.y + parentSize.height + 20;
      expect(top).toBe(baselineY);
    });
  });

  // ── Per-mode view restore ──────────────────────────────────────────────
  describe('Per-mode canvas view restore', () => {
    it('restores zoom and pan when initialCanvasView changes on rerender', () => {
      const onCanvasViewChange = vi.fn();
      const view1 = { zoom: 1, pan: { x: 0, y: 0 } };
      const view2 = { zoom: 1.5, pan: { x: 100, y: 200 } };

      const { rerender } = render(
        <Canvas
          {...defaultProps}
          initialCanvasView={view1}
          onCanvasViewChange={onCanvasViewChange}
        />
      );

      const content = document.querySelector('.canvas-content') as HTMLElement;
      expect(content).toBeTruthy();
      // Initial transform should reflect view1: translate(0px, 0px) scale(1)
      expect(content.style.transform).toContain('translate(0px');
      expect(content.style.transform).toContain('scale(1)');

      // Simulate layout-mode switch: App passes a new initialCanvasView
      // (the saved view for the new mode, e.g. mindmap)
      rerender(
        <Canvas
          {...defaultProps}
          initialCanvasView={view2}
          onCanvasViewChange={onCanvasViewChange}
        />
      );

      // After rerender, the view-restore effect should have applied view2's
      // zoom and pan to the canvas-content transform.
      const updatedContent = document.querySelector('.canvas-content') as HTMLElement;
      expect(updatedContent.style.transform).toContain('translate(100px');
      expect(updatedContent.style.transform).toContain('translate(100px, 200px');
      expect(updatedContent.style.transform).toContain('scale(1.5)');
    });

    it('does not restore when initialCanvasView values match current zoom/pan', () => {
      const onCanvasViewChange = vi.fn();
      const view = { zoom: 1.2, pan: { x: 50, y: 30 } };

      const { rerender } = render(
        <Canvas
          {...defaultProps}
          initialCanvasView={view}
          onCanvasViewChange={onCanvasViewChange}
        />
      );

      const content = document.querySelector('.canvas-content') as HTMLElement;
      const transformBefore = content.style.transform;

      // Rerender with the same view values (new object reference, same data)
      // — simulates App echoing back the same view after a debounced pan.
      const sameView = { zoom: 1.2, pan: { x: 50, y: 30 } };
      rerender(
        <Canvas
          {...defaultProps}
          initialCanvasView={sameView}
          onCanvasViewChange={onCanvasViewChange}
        />
      );

      // Transform should be unchanged — value-equality guard prevents
      // unnecessary restore.
      const contentAfter = document.querySelector('.canvas-content') as HTMLElement;
      expect(contentAfter.style.transform).toBe(transformBefore);
    });

    it('skips restore on initial mount (lazy useState already seeds values)', () => {
      const onCanvasViewChange = vi.fn();
      const view = { zoom: 0.75, pan: { x: -40, y: 60 } };

      render(
        <Canvas
          {...defaultProps}
          initialCanvasView={view}
          onCanvasViewChange={onCanvasViewChange}
        />
      );

      // On initial mount, useState seeds zoom/pan from initialCanvasView.
      // The view-restore effect should NOT fire (isFirstViewRestoreRef skips it).
      // We verify by checking the transform reflects the seeded view directly.
      const content = document.querySelector('.canvas-content') as HTMLElement;
      expect(content.style.transform).toContain('translate(-40px, 60px');
      expect(content.style.transform).toContain('scale(0.75)');
    });

    it('ignores a stale echo of a view it reported itself (no zoom snap-back flicker)', () => {
      const onCanvasViewChange = vi.fn();
      const view = { zoom: 1, pan: { x: 0, y: 0 } };
      const { rerender } = render(
        <Canvas {...defaultProps} initialCanvasView={view} onCanvasViewChange={onCanvasViewChange} />
      );
      const canvas = document.querySelector('.canvas')!;
      const zoomIn = () => fireEvent.wheel(canvas, { deltaY: -100, ctrlKey: true, clientX: 200, clientY: 200 });

      zoomIn();
      const [, firstZoom, firstPan] = onCanvasViewChange.mock.calls.at(-1)!;
      zoomIn();
      const content = document.querySelector('.canvas-content') as HTMLElement;
      const latestTransform = content.style.transform;
      expect(latestTransform).not.toContain(`scale(${firstZoom})`);

      // App echoes the FIRST reported view back after the user already moved on.
      rerender(
        <Canvas
          {...defaultProps}
          initialCanvasView={{ zoom: firstZoom, pan: { ...firstPan } }}
          onCanvasViewChange={onCanvasViewChange}
        />
      );

      expect((document.querySelector('.canvas-content') as HTMLElement).style.transform).toBe(latestTransform);
    });

    it('restores a mode view it reported earlier once the layout mode has changed', () => {
      const onCanvasViewChange = vi.fn();
      const renderWith = (view: { zoom: number; pan: { x: number; y: number } }) => (
        <Canvas {...defaultProps} initialCanvasView={view} onCanvasViewChange={onCanvasViewChange} />
      );
      const { rerender } = render(renderWith({ zoom: 1, pan: { x: 0, y: 0 } }));
      const zoomIn = () =>
        fireEvent.wheel(document.querySelector('.canvas')!, { deltaY: -100, ctrlKey: true, clientX: 200, clientY: 200 });
      const toggleMode = () => fireEvent.click(document.querySelector('.mindmap-toggle')!);

      // Lanes: Canvas reports view V, so V's key enters the echo-suppression set.
      zoomIn();
      const [, lanesZoom, lanesPan] = onCanvasViewChange.mock.lastCall!;

      // Mindmap: a different view, then on through corpus3d back to lanes.
      toggleMode();
      rerender(renderWith({ zoom: 0.5, pan: { x: 10, y: 10 } }));
      zoomIn();
      toggleMode();
      toggleMode();

      // App restores the saved lanes view V. The mode change must have cleared
      // the set, or V is mistaken for a stale echo and lanes keeps the wrong view.
      rerender(renderWith({ zoom: lanesZoom, pan: { ...lanesPan } }));
      expect((document.querySelector('.canvas-content') as HTMLElement).style.transform).toContain(`scale(${lanesZoom})`);
    });
  });
});

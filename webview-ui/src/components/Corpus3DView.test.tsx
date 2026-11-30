/**
 * Corpus3DView lifecycle against a fake 3d-force-graph: in-place data
 * updates, consistent selection/search styling, camera focus, empty state
 * and full teardown.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { Corpus3DView } from './Corpus3DView';
import { EMPTY_LEGEND_FILTER } from './corpus-graph';
import type { Artifact } from '../types';

function art(id: string, type: Artifact['type'], extra: Partial<Artifact> = {}): Artifact {
  return {
    id, type, title: `Title ${id}`, description: '', status: 'draft',
    position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, dependencies: [], metadata: {},
    ...extra,
  };
}

/** Chainable stand-in for the 3d-force-graph instance. */
function makeFakeGraph() {
  const state: Record<string, any> = { data: { nodes: [], links: [] } };
  const calls: Record<string, any[][]> = {};
  const graph: any = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'graphData') {
        return (data?: any) => {
          if (data === undefined) return state.data;
          (calls.graphData ??= []).push([data]);
          // Like the library: build each node's object and give it a position.
          data.nodes.forEach((n: any, i: number) => {
            n.__threeObj = state.nodeThreeObject?.(n);
            if (n.x === undefined) Object.assign(n, { x: 10 * (i + 1), y: 0, z: 0 });
          });
          state.data = data;
          return graph;
        };
      }
      if (prop === 'state') return state;
      if (prop === 'calls') return calls;
      return (...args: any[]) => {
        (calls[prop] ??= []).push(args);
        if (args.length === 0) return state[prop];
        state[prop] = args[0];
        return graph;
      };
    },
  });
  return graph;
}

let graph: any;

beforeEach(() => {
  graph = makeFakeGraph();
  (window as any).ForceGraph3D = () => () => graph;
});
afterEach(() => {
  delete (window as any).ForceGraph3D;
});

const nodeById = (id: string) => graph.state.data.nodes.find((n: any) => n.id === id);
const meshColor = (id: string) => nodeById(id).__threeObj.children[0].material.color.getHexString();

async function renderView(props: Partial<Parameters<typeof Corpus3DView>[0]> = {}) {
  const utils = render(
    <Corpus3DView
      artifacts={[art('E-1', 'epic'), art('S-1', 'story', { parentId: 'E-1' })]}
      onSelect={vi.fn()}
      onOpenDetail={vi.fn()}
      selectedId={null}
      {...props}
    />,
  );
  await screen.findByPlaceholderText('Search artifacts…');
  return utils;
}

describe('Corpus3DView', () => {
  it('shows an empty state instead of a stuck spinner when there is nothing to show', () => {
    render(<Corpus3DView artifacts={[]} onSelect={vi.fn()} onOpenDetail={vi.fn()} selectedId={null} />);
    expect(screen.getByText('No artifacts to show yet.')).toBeInTheDocument();
    expect(screen.queryByText('Building corpus landscape…')).toBeNull();
  });

  it('updates the graph in place when an artifact changes but the count does not', async () => {
    const { rerender } = await renderView();
    const before = nodeById('E-1');
    before.x = 123;
    const pushes = graph.calls.graphData.length;
    rerender(
      <Corpus3DView
        artifacts={[art('E-1', 'epic', { title: 'Renamed' }), art('S-1', 'story', { parentId: 'E-1' })]}
        onSelect={vi.fn()}
        onOpenDetail={vi.fn()}
        selectedId={null}
      />,
    );
    expect(nodeById('E-1').name).toBe('Renamed');
    expect(nodeById('E-1').x).toBe(123); // layout position kept
    expect(graph.calls.graphData.length).toBe(pushes + 1);
  });

  it('types links and shows status / gap legend entries', async () => {
    await renderView();
    expect(graph.state.data.links).toEqual([{ source: 'E-1', target: 'S-1', kind: 'hierarchy' }]);
    expect(screen.getByText('Validation error')).toBeInTheDocument();
    expect(screen.getByText('Dependency')).toBeInTheDocument();
    expect(screen.getByText('Blocked / failed')).toBeInTheDocument();
  });

  it('highlights the selected node on first load, and search dims the rest', async () => {
    await renderView({ selectedId: 'S-1' });
    await waitFor(() => expect(meshColor('S-1')).toBe('ffffff'));
    fireEvent.change(screen.getByPlaceholderText('Search artifacts…'), { target: { value: 'E-1' } });
    expect(meshColor('E-1')).toBe('4caf50'); // matched: keeps its phase colour
    expect(meshColor('S-1')).toBe('ffffff'); // selection wins over search dimming
    expect(screen.getByText('1 found')).toBeInTheDocument();
    expect(graph.calls.linkColor.length).toBeGreaterThan(1); // links re-coloured
  });

  it('uses the canvas search when the local search is empty', async () => {
    await renderView({ searchMatchIds: new Set(['E-1']) });
    expect(meshColor('S-1')).toBe('3c3c3c');
    expect(screen.getByText('1 found')).toBeInTheDocument();
  });

  it('flies the camera to a selected or centred card', async () => {
    const { rerender } = await renderView();
    const flights = () => graph.calls.cameraPosition?.length ?? 0;
    const before = flights();
    rerender(
      <Corpus3DView
        artifacts={[art('E-1', 'epic'), art('S-1', 'story', { parentId: 'E-1' })]}
        onSelect={vi.fn()}
        onOpenDetail={vi.fn()}
        selectedId={null}
        centerOnId="S-1"
      />,
    );
    expect(flights()).toBe(before + 1);
    const [, lookAt] = graph.calls.cameraPosition.at(-1);
    expect(lookAt).toEqual({ x: nodeById('S-1').x, y: 0, z: 0 });
  });

  it('selects on click, opens on double-click, clears on background click', async () => {
    const onSelect = vi.fn();
    const onOpenDetail = vi.fn();
    await renderView({ onSelect, onOpenDetail });
    act(() => graph.state.onNodeClick(nodeById('E-1')));
    expect(onSelect).toHaveBeenCalledWith('E-1');
    expect(onOpenDetail).not.toHaveBeenCalled();
    act(() => graph.state.onNodeClick(nodeById('E-1')));
    expect(onOpenDetail).toHaveBeenCalledWith('E-1');
    act(() => graph.state.onBackgroundClick());
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('filters the scene from the legend and can show all again', async () => {
    await renderView({
      artifacts: [
        art('E-1', 'epic', { status: 'blocked' }),
        art('S-1', 'story', { parentId: 'E-1', validation: { errors: 1, warnings: 0, messages: ['x'] } }),
        art('FR-1', 'requirement'),
      ],
    });
    const blocked = screen.getByRole('button', { name: 'Blocked / failed' });
    fireEvent.click(blocked);
    expect(blocked).toHaveAttribute('aria-pressed', 'true');
    expect(meshColor('S-1')).toBe('3c3c3c');
    expect(meshColor('FR-1')).toBe('3c3c3c');
    expect(meshColor('E-1')).toBe('4caf50');
    expect(screen.getByText('1 found')).toBeInTheDocument();

    // AND across groups: blocked AND validation error matches nothing here.
    fireEvent.click(screen.getByRole('button', { name: 'Validation error' }));
    expect(screen.getByText('No matches')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(meshColor('FR-1')).toBe('4fc3f7');
    expect(screen.queryByText('No matches')).toBeNull();
  });

  it('switches node colours when VS Code changes to a light theme', async () => {
    await renderView();
    expect(meshColor('E-1')).toBe('4caf50');
    await act(async () => {
      document.body.classList.add('vscode-light');
      await new Promise(r => setTimeout(r, 0));
    });
    expect(meshColor('E-1')).toBe('15803d');
    document.body.classList.remove('vscode-light');
  });

  it('escapes artifact titles in the hover tooltip', async () => {
    await renderView({ artifacts: [art('X', 'epic', { title: '<img src=x onerror=alert(1)>' })] });
    const html = graph.state.nodeLabel(nodeById('X'));
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<img');
  });

  it('destroys the graph on unmount instead of leaking it', async () => {
    const { unmount } = await renderView();
    unmount();
    expect(graph.calls._destructor).toHaveLength(1);
    expect(graph.calls.pauseAnimation).toHaveLength(1);
  });

  it('frames the graph once after the first layout, without auto-rotating', async () => {
    await renderView();
    graph.state.getGraphBbox = { x: [-100, 100], y: [-50, 50], z: [-10, 10] };
    graph.state.camera = { fov: 40 };
    const before = graph.calls.cameraPosition?.length ?? 0;
    act(() => graph.state.onEngineStop());
    act(() => graph.state.onEngineStop());
    expect(graph.calls.cameraPosition.length).toBe(before + 1);
    const [pos, lookAt] = graph.calls.cameraPosition.at(-1);
    expect(lookAt).toEqual({ x: 0, y: 0, z: 0 });
    expect(pos.z).toBeGreaterThan(100);
  });

  it('sizes the renderer to its container rather than the window', async () => {
    await renderView();
    expect(graph.calls.width?.length).toBeGreaterThan(0);
    expect(graph.calls.height?.length).toBeGreaterThan(0);
  });
});

describe('Corpus3DView — shared filters, signals and accessibility', () => {
  it('fades everything outside the shared Problems-only set', async () => {
    await renderView({ problemIds: new Set(['S-1']), problemsOnly: true, onToggleProblems: vi.fn() });
    expect(meshColor('E-1')).toBe('3c3c3c');
    expect(meshColor('S-1')).not.toBe('3c3c3c');
    expect(screen.getByRole('button', { name: 'Problems only' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('toggles the shared Problems-only filter from the legend', async () => {
    const onToggleProblems = vi.fn();
    await renderView({ onToggleProblems });
    fireEvent.click(screen.getByRole('button', { name: 'Problems only' }));
    expect(onToggleProblems).toHaveBeenCalledTimes(1);
  });

  it('announces the selected card for screen readers', async () => {
    await renderView({ selectedId: 'S-1' });
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Title S-1 (S-1), draft');
  });

  it('draws relation links as trace links', async () => {
    await renderView({ artifacts: [art('FR-1', 'requirement'), art('S-1', 'story', { links: ['FR-1'] })] });
    expect(graph.state.data.links).toEqual([{ source: 'S-1', target: 'FR-1', kind: 'trace' }]);
  });

  it('keeps the drawing buffer so the scene can be exported', async () => {
    let config: unknown;
    (window as any).ForceGraph3D = (c: unknown) => { config = c; return () => graph; };
    await renderView();
    expect(config).toMatchObject({ rendererConfig: { preserveDrawingBuffer: true } });
  });
});

describe('Corpus3DView — state kept across view switches', () => {
  it('uses a legend filter owned by the caller', async () => {
    const onLegendChange = vi.fn();
    await renderView({ legend: { ...EMPTY_LEGEND_FILTER, statuses: new Set(['done']) }, onLegendChange });
    expect(screen.getByRole('button', { name: 'Done' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Blocked / failed' }));
    expect(onLegendChange).toHaveBeenCalledWith(expect.objectContaining({ statuses: new Set(['done', 'blocked']) }));
  });

  it('reports the camera when it closes and restores it instead of fitting', async () => {
    const onCameraChange = vi.fn();
    const { unmount } = await renderView({ onCameraChange });
    graph.state.getGraphBbox = { x: [-1, 1], y: [-1, 1], z: [-1, 1] };
    graph.state.camera = { fov: 40 };
    act(() => graph.state.onEngineStop()); // first fit
    // The user then moves the camera.
    graph.state.cameraPosition = { x: 1, y: 2, z: 3 };
    graph.state.controls = { target: { x: 4, y: 5, z: 6 } };
    unmount();
    expect(onCameraChange).toHaveBeenCalledWith({ position: { x: 1, y: 2, z: 3 }, lookAt: { x: 4, y: 5, z: 6 } });

    graph = makeFakeGraph();
    (window as any).ForceGraph3D = () => () => graph;
    const camera = { position: { x: 9, y: 8, z: 7 }, lookAt: { x: 0, y: 0, z: 0 } };
    await renderView({ initialCamera: camera });
    act(() => graph.state.onEngineStop());
    expect(graph.calls.cameraPosition.at(-1)).toEqual([camera.position, camera.lookAt, 0]);
  });
});

describe('Corpus3DView — node objects built later', () => {
  it('styles a node object for the current filter when the library builds it after the data', async () => {
    // The real 3d-force-graph builds node objects a frame or more after
    // graphData(); the first styling pass then finds none. Each object must be
    // styled as it is made.
    await renderView({ problemIds: new Set(['S-1']), problemsOnly: true, onToggleProblems: vi.fn() });
    const late = graph.state.nodeThreeObject(nodeById('E-1'));
    expect('#' + late.children[0].material.color.getHexString()).toBe('#3c3c3c');
    expect(late.children[0].material.opacity).toBe(0.15);
    const match = graph.state.nodeThreeObject(nodeById('S-1'));
    expect(match.children[0].material.opacity).toBe(1);
  });
});

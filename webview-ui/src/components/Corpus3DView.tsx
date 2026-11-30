/**
 * 3D corpus view: every artifact as a node in a force layout, pulled into
 * Discovery → Implementation bands left to right. Rings show status, "!"
 * badges show validation gaps, grey links are the hierarchy and amber links
 * are dependencies. The graph is created once and its data updated in place,
 * so edits show up without a reload and the layout doesn't jump.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Group, Mesh, MeshLambertMaterial } from 'three';
import type { Artifact } from '../types';
import {
  EMPTY_LEGEND_FILTER, PHASE_NAMES, PARTICLE_LIMIT, STATUS_NAMES, buildCorpusGraph, intersectMatches, legendMatches,
  levelX, linkColor, nodeLook, nodeTooltip, searchMatches, shouldLabel,
  type CorpusLink, type CorpusNode, type LegendFilter, type StatusKind,
} from './corpus-graph';
import { createNodeObject, type Disposable } from './corpus-meshes';

interface Corpus3DViewProps {
  artifacts: Artifact[];
  onSelect: (id: string | null) => void;
  onOpenDetail: (id: string) => void;
  selectedId: string | null;
  /** Matches from the canvas search box; used when the local search is empty. */
  searchMatchIds?: Set<string>;
  /** Card the app asked to centre on (search result, deep link). */
  centerOnId?: string | null;
  /** Shared "Problems only" filter: problem cards and their ancestors (null when off). */
  problemIds?: ReadonlySet<string> | null;
  problemsOnly?: boolean;
  onToggleProblems?: () => void;
  /** Legend filter owned by the canvas, so it survives switching views. */
  legend?: LegendFilter;
  onLegendChange?: (legend: LegendFilter) => void;
  /** Camera to restore instead of fitting (the view the user left). */
  initialCamera?: CorpusCamera | null;
  /** Called with the camera when the view closes. */
  onCameraChange?: (camera: CorpusCamera) => void;
}

type Vec3 = { x: number; y: number; z: number };
export interface CorpusCamera { position: Vec3; lookAt: Vec3 }

/** Node as stored inside the force graph (the library adds coordinates). */
type GraphNode = CorpusNode & { x?: number; y?: number; z?: number; vx?: number; vy?: number; vz?: number; __threeObj?: Group };
type GraphLink = Omit<CorpusLink, 'source' | 'target'> & { source: string | GraphNode; target: string | GraphNode };

/** Minimal surface of the 3d-force-graph instance this view uses. */
interface ForceGraph {
  graphData(): { nodes: GraphNode[]; links: GraphLink[] };
  graphData(data: { nodes: GraphNode[]; links: GraphLink[] }): ForceGraph;
  [method: string]: any; // chainable configuration methods
}

const STATUS_ORDER: StatusKind[] = ['done', 'active', 'blocked'];
const FLY_DURATION = 800;
const DOUBLE_CLICK_MS = 350;
const LARGE_GRAPH = 300;

const LIGHT_BODY_CLASSES = ['vscode-light', 'vscode-high-contrast-light'];
const isLightTheme = () => LIGHT_BODY_CLASSES.some(c => document.body.classList.contains(c));

/** Tracks VS Code's light/dark body class, which changes without a React render. */
function useLightTheme(): boolean {
  const [light, setLight] = useState(isLightTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setLight(isLightTheme()));
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return light;
}

type GroupKey = keyof LegendFilter;
function toggleIn<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value); else next.add(value);
  return next;
}
const FLY_DISTANCE = 120;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const linkEnd = (end: string | GraphNode) => (typeof end === 'string' ? end : end.id);

const FIT_MARGIN = 1.15; // breathing room around the framed graph

/**
 * Point the camera at the graph's bounding box so it fills the view.
 * (The library's zoomToFit keeps the default distance for this scene.)
 */
function fitCamera(graph: ForceGraph, durationMs: number): void {
  const box = graph.getGraphBbox?.();
  const camera = graph.camera?.();
  if (!box || !camera) return;
  const [cx, cy, cz] = (['x', 'y', 'z'] as const).map(k => (box[k][0] + box[k][1]) / 2);
  const w = box.x[1] - box.x[0];
  const h = box.y[1] - box.y[0];
  const d = box.z[1] - box.z[0];
  const aspect = (graph.width?.() || 1) / (graph.height?.() || 1);
  const halfFov = ((camera.fov ?? 40) * Math.PI) / 360;
  const dist = (Math.max(h, w / aspect) * FIT_MARGIN) / (2 * Math.tan(halfFov)) + d / 2;
  graph.cameraPosition({ x: cx, y: cy, z: cz + Math.max(dist, 60) }, { x: cx, y: cy, z: cz }, durationMs);
}

/** Colour, fade and size one node's objects for the current selection / filter / theme. */
function styleNode(group: Group, n: GraphNode, selectedId: string | null, matches: ReadonlySet<string> | null, light: boolean): void {
  const mesh = group.children[0] as Mesh | undefined;
  if (!mesh) return;
  const look = nodeLook(n, selectedId, matches, light);
  (mesh.material as MeshLambertMaterial).color.set(look.color);
  // Fade the whole node — ring, badge and label too — so matches stand out.
  for (const child of group.children) {
    const m = (child as Mesh).material as { opacity?: number; transparent?: boolean } | undefined;
    if (m && 'opacity' in m) { m.transparent = true; m.opacity = look.opacity; }
  }
  group.scale.setScalar(look.scale);
}

/** Force that pulls each node toward its hierarchy level's x band. */
function bandForce(strength = 0.15) {
  let nodes: GraphNode[] = [];
  const force = (alpha: number) => {
    for (const n of nodes) n.vx = (n.vx ?? 0) + (levelX(n.level, nodes.length) - (n.x ?? 0)) * strength * alpha;
  };
  force.initialize = (ns: GraphNode[]) => { nodes = ns; };
  return force;
}

export function Corpus3DView({
  artifacts, onSelect, onOpenDetail, selectedId, searchMatchIds, centerOnId, problemIds = null, problemsOnly = false, onToggleProblems,
  legend: legendProp, onLegendChange, initialCamera = null, onCameraChange,
}: Corpus3DViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<ForceGraph | null>(null);
  const ownedRef = useRef<Disposable[]>([]);
  const fittedRef = useRef(false);
  const callbacksRef = useRef({ onSelect, onOpenDetail });
  callbacksRef.current = { onSelect, onOpenDetail };
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dataVersion, setDataVersion] = useState(0);
  const [localLegend, setLocalLegend] = useState<LegendFilter>(EMPTY_LEGEND_FILTER);
  const legend = legendProp ?? localLegend;
  const setLegend = (update: LegendFilter | ((prev: LegendFilter) => LegendFilter)) => {
    const next = typeof update === 'function' ? update(legend) : update;
    if (onLegendChange) onLegendChange(next); else setLocalLegend(next);
  };
  const cameraRef = useRef({ initialCamera, onCameraChange });
  cameraRef.current = { initialCamera, onCameraChange };
  const light = useLightTheme();
  const lastClickRef = useRef<{ id: string; at: number } | null>(null);

  const hasArtifacts = artifacts.length > 0;
  const localMatches = useMemo(() => searchMatches(artifacts, searchQuery), [artifacts, searchQuery]);
  const textMatches = localMatches ?? (searchMatchIds && searchMatchIds.size > 0 ? searchMatchIds : null);
  const legendHits = useMemo(() => legendMatches(buildCorpusGraph(artifacts).nodes, legend), [artifacts, legend]);
  const matches = useMemo(
    () => intersectMatches(intersectMatches(textMatches, legendHits), problemIds),
    [textMatches, legendHits, problemIds],
  );
  const legendActive = legendHits !== null;
  const selectedArtifact = selectedId ? artifacts.find(a => a.id === selectedId) : undefined;
  // Accessors run inside the library; give them current state.
  const matchesRef = useRef(matches);
  matchesRef.current = matches;
  const lightRef = useRef(light);
  lightRef.current = light;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  const toggleLegend = <K extends GroupKey>(group: K, value: LegendFilter[K] extends ReadonlySet<infer V> ? V : never) =>
    setLegend(prev => ({ ...prev, [group]: toggleIn(prev[group] as ReadonlySet<unknown>, value) }));
  const pressed = (group: GroupKey, value: unknown) => (legend[group] as ReadonlySet<unknown>).has(value);

  const disposeOwned = (items: Disposable[]) => { for (const d of items) d.dispose(); };

  /** Push artifacts into the graph, keeping existing nodes where they were. */
  const setData = (graph: ForceGraph, list: Artifact[]) => {
    const previous = new Map(graph.graphData().nodes.map(n => [n.id, n]));
    const { nodes, links } = buildCorpusGraph(list, { light: lightRef.current });
    const merged: GraphNode[] = nodes.map(n => {
      const old = previous.get(n.id);
      return old ? { ...n, x: old.x, y: old.y, z: old.z, vx: old.vx, vy: old.vy, vz: old.vz } : n;
    });
    const stale = ownedRef.current;
    ownedRef.current = [];
    graph
      // Warm-up ticks run synchronously before the first frame; keep big graphs responsive.
      .warmupTicks(nodes.length > LARGE_GRAPH ? 20 : 80)
      .linkDirectionalParticles((l: GraphLink) => (l.kind === 'dependency' && links.length <= PARTICLE_LIMIT ? 1 : 0))
      .nodeThreeObject((n: GraphNode) => {
        const { group, owned } = createNodeObject(n, shouldLabel(n, nodes.length));
        ownedRef.current.push(...owned);
        // The library builds node objects lazily (a frame or more after the data
        // arrives), so style each one as it is made: the selection, search and
        // Problems-only filter must apply on entry, not only after the next change.
        styleNode(group, n, selectedRef.current, matchesRef.current, lightRef.current);
        return group;
      })
      .graphData({ nodes: merged, links });
    disposeOwned(stale);
    setDataVersion(v => v + 1);
  };

  // Create the graph once there is something to show; tear it down fully.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !hasArtifacts) return;
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;

    const start = async () => {
      let FG = (window as any).ForceGraph3D;
      if (!FG) {
        await new Promise(r => setTimeout(r, 500));
        FG = (window as any).ForceGraph3D;
      }
      if (cancelled) return;
      if (!FG) {
        setLoadState('error');
        setLoadError('3d-force-graph script not loaded.');
        return;
      }
      try {
        // preserveDrawingBuffer keeps the last frame readable for "export screenshot".
        const graph: ForceGraph = FG({ rendererConfig: { antialias: true, alpha: true, preserveDrawingBuffer: true } })(container)
          .graphData({ nodes: [], links: [] })
          .backgroundColor('rgba(0,0,0,0)')
          .nodeLabel((n: GraphNode) => escapeHtml(nodeTooltip(n)).replace(/\n/g, '<br>'))
          .nodeVal((n: GraphNode) => n.val)
          .linkWidth((l: GraphLink) => (l.kind === 'hierarchy' ? 0.6 : l.kind === 'trace' ? 0.25 : 0.35))
          .linkColor((l: GraphLink) => {
            const m = matchesRef.current;
            return linkColor(l.kind, !!m?.has(linkEnd(l.source)), !!m?.has(linkEnd(l.target)), !!m, lightRef.current);
          })
          .linkDirectionalArrowLength((l: GraphLink) => (l.kind === 'dependency' ? 2.5 : l.kind === 'trace' ? 1.5 : 0))
          .linkDirectionalArrowRelPos(1)
          .linkDirectionalParticleSpeed(0.004)
          .linkDirectionalParticleWidth(1.2)
          .d3AlphaDecay(0.05)
          .d3VelocityDecay(0.45)
          .cooldownTicks(60)
          .onNodeClick((n: GraphNode) => {
            // Click selects (and the camera flies there); a second click on the
            // same node within DOUBLE_CLICK_MS opens its details.
            const now = Date.now();
            const last = lastClickRef.current;
            lastClickRef.current = { id: n.id, at: now };
            if (last && last.id === n.id && now - last.at < DOUBLE_CLICK_MS) {
              lastClickRef.current = null;
              callbacksRef.current.onOpenDetail(n.id);
            } else {
              callbacksRef.current.onSelect(n.id);
            }
          })
          .onBackgroundClick(() => callbacksRef.current.onSelect(null))
          .onNodeHover((n: GraphNode | null) => { container.style.cursor = n ? 'pointer' : 'default'; })
          .onEngineStop(() => {
            if (cancelled || fittedRef.current) return;
            fittedRef.current = true;
            // Back in the 3D view: return to where the user left the camera.
            const saved = cameraRef.current.initialCamera;
            if (saved) graph.cameraPosition(saved.position, saved.lookAt, 0);
            else fitCamera(graph, 600);
          });
        // Size the renderer to its host, not the window (which clipped the bottom).
        const resize = () => graph.width(container.clientWidth).height(container.clientHeight);
        resize();
        resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
        resizeObserver?.observe(container);
        if (typeof graph.d3Force === 'function') graph.d3Force('levelX', bandForce());
        graphRef.current = graph;
        setData(graph, artifacts);
        setLoadState('ready');
      } catch (err) {
        console.error('[Corpus3DView] Error:', err);
        setLoadState('error');
        setLoadError(err instanceof Error ? err.message : String(err));
      }
    };
    start();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      const graph = graphRef.current;
      graphRef.current = null;
      if (graph && fittedRef.current) {
        try {
          const pos = graph.cameraPosition?.();
          const target = graph.controls?.()?.target;
          if (pos && target) {
            cameraRef.current.onCameraChange?.({
              position: { x: pos.x, y: pos.y, z: pos.z },
              lookAt: { x: target.x, y: target.y, z: target.z },
            });
          }
        } catch { /* camera unavailable */ }
      }
      fittedRef.current = false;
      if (graph) {
        try { graph.pauseAnimation?.(); graph._destructor?.(); } catch { /* already gone */ }
      }
      disposeOwned(ownedRef.current);
      ownedRef.current = [];
      container.querySelectorAll('canvas').forEach(c => c.remove());
      setLoadState('loading');
    };
  }, [hasArtifacts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Edits, renames, new links, filter and theme changes update the graph in place.
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || loadState !== 'ready') return;
    setData(graph, artifacts);
  }, [artifacts, light]); // eslint-disable-line react-hooks/exhaustive-deps

  // One pass styles every node from selection + search, then refreshes links.
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || loadState !== 'ready') return;
    for (const n of graph.graphData().nodes) {
      if (n.__threeObj) styleNode(n.__threeObj, n, selectedId, matches, light);
    }
    graph.linkColor(graph.linkColor());
  }, [selectedId, matches, loadState, dataVersion, light]);

  // Fly to the selected / centred card, or to a single search hit.
  const focusId = centerOnId ?? (matches && matches.size === 1 ? [...matches][0] : null) ?? selectedId;
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || loadState !== 'ready' || !focusId) return;
    const node = graph.graphData().nodes.find(n => n.id === focusId);
    if (!node || node.x === undefined) return;
    const { x = 0, y = 0, z = 0 } = node;
    const len = Math.hypot(x, y, z) || 1;
    const k = 1 + FLY_DISTANCE / len;
    graph.cameraPosition({ x: x * k, y: y * k, z: z * k }, { x, y, z }, FLY_DURATION);
  }, [focusId, loadState]);

  return (
    <div className="corpus-3d-root">
      <div ref={containerRef} className="corpus-3d-canvas-host" />

      {!hasArtifacts && (
        <div className="corpus-3d-loading-wrap">
          <p>No artifacts to show yet.</p>
        </div>
      )}

      {hasArtifacts && loadState === 'loading' && (
        <div className="corpus-3d-loading-wrap">
          <div className="corpus-3d-spinner" />
          <p>Building corpus landscape…</p>
        </div>
      )}

      {loadState === 'error' && (
        <div className="corpus-3d-error-wrap">
          <p>Failed to load corpus view</p>
          <p className="corpus-3d-error-detail">{loadError}</p>
        </div>
      )}

      {/* Announces the selected card for keyboard and screen-reader users. */}
      <div className="corpus-3d-sr-only" role="status" aria-live="polite">
        {selectedArtifact ? `${selectedArtifact.title} (${selectedArtifact.id}), ${selectedArtifact.status}` : ''}
      </div>

      {hasArtifacts && loadState === 'ready' && (
        <>
          <div className="corpus-3d-search-box">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" className="corpus-3d-search-icon" aria-hidden="true">
              <path d="M11.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0zm-.82 4.74a6 6 0 1 1 1.06-1.06l3.04 3.04a.75.75 0 1 1-1.06 1.06l-3.04-3.04z"/>
            </svg>
            <input
              type="text"
              placeholder="Search artifacts…"
              aria-label="Search artifacts"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="corpus-3d-search-input"
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} className="corpus-3d-search-clear" title="Clear search" aria-label="Clear search">×</button>
            )}
          </div>

          {matches && (
            <div className="corpus-3d-match-count" role="status">
              {matches.size > 0 ? `${matches.size} found` : 'No matches'}
            </div>
          )}

          <div className="corpus-3d-phase-legend" role="group" aria-label="Legend. Click entries to show only matching cards.">
            <div className="corpus-3d-legend-heading">Phase (left → right)</div>
            {PHASE_NAMES.map((name, i) => (
              <button
                key={name}
                type="button"
                className="corpus-3d-phase-legend-row corpus-3d-legend-toggle"
                aria-pressed={pressed('phases', i)}
                onClick={() => toggleLegend('phases', i)}
              >
                <span aria-hidden="true" className={`corpus-3d-phase-swatch corpus-3d-phase-swatch--${i}`} />
                <span>{name}</span>
              </button>
            ))}
            <div className="corpus-3d-legend-heading">Ring = status</div>
            {STATUS_ORDER.map(kind => (
              <button
                key={kind}
                type="button"
                className="corpus-3d-phase-legend-row corpus-3d-legend-toggle"
                aria-pressed={pressed('statuses', kind)}
                onClick={() => toggleLegend('statuses', kind)}
              >
                <span aria-hidden="true" className={`corpus-3d-status-swatch corpus-3d-status-swatch--${kind}`} />
                <span>{STATUS_NAMES[kind]}</span>
              </button>
            ))}
            <div className="corpus-3d-legend-heading">Gaps &amp; links</div>
            {(['error', 'warning'] as const).map(level => (
              <button
                key={level}
                type="button"
                className="corpus-3d-phase-legend-row corpus-3d-legend-toggle"
                aria-pressed={pressed('gaps', level)}
                onClick={() => toggleLegend('gaps', level)}
              >
                <span aria-hidden="true" className={`corpus-3d-gap-swatch corpus-3d-gap-swatch--${level}`}>!</span>
                <span>{level === 'error' ? 'Validation error' : 'Validation warning'}</span>
              </button>
            ))}
            <div className="corpus-3d-phase-legend-row">
              <span aria-hidden="true" className="corpus-3d-link-swatch corpus-3d-link-swatch--hierarchy" />
              <span>Parent → child</span>
            </div>
            <div className="corpus-3d-phase-legend-row">
              <span aria-hidden="true" className="corpus-3d-link-swatch corpus-3d-link-swatch--dependency" />
              <span>Dependency</span>
            </div>
            <div className="corpus-3d-phase-legend-row">
              <span aria-hidden="true" className="corpus-3d-link-swatch corpus-3d-link-swatch--trace" />
              <span>Traces to</span>
            </div>
            <div className="corpus-3d-legend-heading">Process</div>
            {([['next-up', 'Next up'], ['failing-tests', 'Failing tests']] as const).map(([flag, label]) => (
              <button
                key={flag}
                type="button"
                className="corpus-3d-phase-legend-row corpus-3d-legend-toggle"
                aria-pressed={pressed('extras', flag)}
                onClick={() => toggleLegend('extras', flag)}
              >
                <span aria-hidden="true" className={`corpus-3d-flag-swatch corpus-3d-flag-swatch--${flag}`} />
                <span>{label}</span>
              </button>
            ))}
            {onToggleProblems && (
              <button
                type="button"
                className="corpus-3d-phase-legend-row corpus-3d-legend-toggle"
                aria-pressed={problemsOnly}
                title="Blocked or failed cards, validation gaps and failing tests, with their parents (shared with the mind map)"
                onClick={onToggleProblems}
              >
                <span aria-hidden="true" className="corpus-3d-flag-swatch corpus-3d-flag-swatch--problems" />
                <span>Problems only</span>
              </button>
            )}
            {legendActive && (
              <button type="button" className="corpus-3d-legend-clear" onClick={() => setLegend(EMPTY_LEGEND_FILTER)}>
                Show all
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

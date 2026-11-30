import { useRef, useState, useCallback, useMemo, useEffect } from 'react';
import type { Artifact, ArtifactType, ArtifactStatus, EpicMetadata, RequirementMetadata, UseCaseMetadata, TestCaseMetadata, TestDesignMetadata, StoryMetadata } from '../types';
import { ArtifactCard } from './ArtifactCard';
import { DependencyArrows } from './DependencyArrows';
import { Icon } from './Icon';
import { Minimap } from './Minimap';
import type { MindmapColumn, MindmapGroup } from './mindmap-layout';
import { MindmapHeaders, PinnedMindmapHeaders, headersArePinned } from './MindmapHeaders';
import { useMindmapInteraction } from './useMindmapInteraction';
import { computeMindmap } from './mindmap-layout';
import { problemBranches, treeMove, type TreeKey } from './mindmap-nav';
import { MindmapToolbar, PickedActions } from './MindmapToolbar';
import { MindmapCard, mindmapNodeDomId } from './MindmapCard';
import { Corpus3DView, type CorpusCamera } from './Corpus3DView';
import { EMPTY_LEGEND_FILTER, type LegendFilter } from './corpus-graph';
import html2canvas from 'html2canvas';
import { useEvent } from '../agentic-kanban/useEvent';

export type LayoutMode = 'lanes' | 'mindmap' | 'corpus3d';


interface CanvasProps {
  artifacts: Artifact[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenDetail: (id: string) => void;
  onUpdate: (id: string, updates: Partial<Artifact>) => void;
  onToggleExpand: (id: string) => void;
  expandedIds: Set<string>;
  /** Per-category expansion state: parentId → Set of expanded badge labels */
  expandedCategories: Map<string, Set<string>>;
  /** Toggle a single badge category within a parent */
  onToggleCategoryExpand: (parentId: string, label: string) => void;
  onRefineWithAI?: (artifact: Artifact) => void;
  onElicit?: (artifact: Artifact) => void;
  onExpandLane: (ids: string[]) => void;
  onCollapseLane: (ids: string[]) => void;
  /** When set, Canvas will pan to center on this artifact ID and briefly flash it. */
  centerOnId?: string | null;
  /** Called after centering so the parent can clear the request. */
  onCentered?: () => void;
  /** Called when the user presses `/` to open the search box (managed by App). */
  onOpenSearch?: () => void;
  /** Set of artifact IDs matching the current search query (from SearchBox). */
  searchMatchIds?: Set<string>;
  /** Incremented by parent to trigger a canvas screenshot capture. */
  screenshotTrigger?: number;
  /** Format requested for screenshot: 'png' or 'pdf'. */
  screenshotFormat?: 'png' | 'pdf';
  /** Called when the screenshot capture completes with the data URL (base64 PNG). */
  onScreenshotReady?: (dataUrl: string, format: 'png' | 'pdf') => void;
  /** Called when screenshot capture fails so the host can surface the error. */
  onScreenshotError?: (message: string) => void;
  /**
   * Initial zoom + pan restored from persistent storage (vscode.setState).
   * Used as the seed for the first render only; subsequent pan/zoom changes
   * are reported back via {@link onCanvasViewChange} so they survive
   * layout-mode switches (lanes ↔ mindmap ↔ 3D corpus).
   */
  initialCanvasView?: { zoom: number; pan: { x: number; y: number } };
  /**
   * Reports every zoom/pan change back to the parent for persistence.
   * Canvas fires this on a useEffect that watches (zoom, pan) so the call
   * is decoupled from individual input handlers. This is intentionally NOT
   * an in-dep — upstream passes a stable useEvent so react doesn't loop.
   */
  onCanvasViewChange?: (mode: LayoutMode, zoom: number, pan: { x: number; y: number } ) => void;
  /**
   * Map of parent artifact id → visual-plan artifact id. Enables tree-nested
   * positioning of plan cards directly under their parent AND a "Show Plan"
   * shortcut button on parent cards. Built by App from visual-plan
   * `metadata.plan.sourceArtifactId`.
   */
  childPlanMap?: Map<string, string>;
  /** Open a visual plan in the modal — passed to the parent card's shortcut button. */
  onShowPlan?: (planId: string) => void;
  /**
   * Initial layout mode restored from persistent storage (vscode.setState).
   * Used as the seed for first render only; subsequent layout-mode toggles
   * (lanes ↔ mindmap ↔ 3D corpus) are reported back via {@link onLayoutModeChange}
   * so the user's last layout choice survives reload and tab-switch.
   */
  initialLayoutMode?: LayoutMode;
  /**
   * When true, the mindmap slot in canvasViewByMode has a non-default
   * custom view (zoom !== 1 or pan !== {0,0}).  Used to skip the one-shot
   * auto-fit on first mount so the user returns to their saved view after
   * a VS Code restart instead of having it overwritten.
   */
  hasCustomMindmapView?: boolean;
  /**
   * Reports every layout-mode change back to the parent for persistence.
   * Canvas fires this from a useEffect that watches `layoutMode` so the call
   * is decoupled from the individual key / click handlers. Stable identity
   * (useEvent) upstream is what makes this safe to omit from deps.
   */
  onLayoutModeChange?: (mode: LayoutMode) => void;
}

// Map each phase lane to the artifact types whose expand/collapse buttons live there.
// Epics are listed under Implementation because collapsing an epic hides its stories/use-cases.
const LANE_TYPES: Record<string, Artifact['type'][]> = {
  discovery:      ['product-brief', 'vision'],
  planning:       ['prd', 'requirement', 'nfr', 'additional-req', 'risk'],
  solutioning:    ['architecture', 'architecture-decision', 'system-component'],
  implementation: ['epic', 'test-strategy'],
};

// ---------- Lane layout constants ----------
// Original (default) lane layout — matches artifact-transformer.ts output
// Planning and Solutioning use 4-per-row grids (4 × 240px cards + 3 × 20px gaps = 1020px)
const LANE_DEFS: { key: string; left: number; width: number; cardTypes: ArtifactType[] }[] = [
  { key: 'discovery',      left: 30,   width: 320,  cardTypes: ['product-brief', 'vision'] },
  { key: 'planning',       left: 370,  width: 1050, cardTypes: ['prd', 'requirement', 'nfr', 'additional-req', 'risk'] },
  { key: 'solutioning',    left: 1440, width: 1050, cardTypes: ['architecture', 'architecture-decision', 'system-component'] },
  { key: 'implementation', left: 2510, width: 400,  cardTypes: ['epic', 'story', 'task', 'use-case', 'test-strategy', 'test-case', 'test-coverage'] },
];
const LANE_GAP = 20; // gap between lanes

// ---------- Filter-bar constants ----------
// Types grouped by lane for display
const FILTER_TYPE_GROUPS: { label: string; types: ArtifactType[] }[] = [
  { label: 'Discovery',       types: ['product-brief', 'vision', 'visual-plan'] },
  { label: 'Planning',        types: ['prd', 'requirement', 'nfr', 'additional-req', 'risk'] },
  { label: 'Solutioning',     types: ['architecture', 'architecture-decision', 'system-component'] },
  { label: 'Implementation',  types: ['epic', 'story', 'task', 'use-case', 'test-strategy', 'test-case', 'test-coverage'] },
];

// Compact status buckets — each bucket maps a display label to the raw statuses it represents
const STATUS_BUCKETS: { label: string; statuses: ArtifactStatus[] }[] = [
  { label: 'Draft',      statuses: ['draft', 'not-started', 'backlog', 'proposed'] },
  { label: 'Ready',      statuses: ['ready', 'ready-for-dev', 'accepted'] },
  { label: 'Active',     statuses: ['in-progress', 'implementing'] },
  { label: 'Review',     statuses: ['in-review', 'review', 'ready-for-review'] },
  { label: 'Done',       statuses: ['complete', 'completed', 'done', 'approved'] },
  { label: 'Other',      statuses: ['blocked', 'archived', 'deprecated', 'superseded', 'rejected'] },
];

// Dependency-line category toggles
const LINE_CATEGORIES: { key: string; label: string; color: string }[] = [
  { key: 'structural', label: 'Structural', color: 'var(--vscode-charts-blue)' },
  { key: 'peer',       label: 'Peer',       color: 'var(--vscode-charts-yellow)' },
  { key: 'default',    label: 'Other',      color: 'var(--vscode-editorWidget-border)' },
  { key: 'tree',       label: 'Tree',       color: 'var(--vscode-editorWidget-border)' },
  { key: 'trace',      label: 'Traces',     color: 'var(--vscode-charts-blue)' },
];

// Short labels for filter buttons
const FILTER_TYPE_LABELS: Record<ArtifactType, string> = {
  'product-brief': 'Brief',
  'vision': 'Vision',
  'prd': 'PRD',
  'requirement': 'Req',
  'nfr': 'NFR',
  'additional-req': 'Add. Req',
  'risk': 'Risk',
  'architecture': 'Arch',
  'architecture-decision': 'Decision',
  'system-component': 'Component',
  'epic': 'Epic',
  'story': 'Story',
  'task': 'Task',
  'use-case': 'Use Case',
  'test-strategy': 'Test Strat',
  'test-case': 'Test Case',
  'test-coverage': 'Test Cov',
  'test-design': 'Test Design',
  // TEA module
  'traceability-matrix': 'Trace Matrix',
  'test-review': 'Test Review',
  'nfr-assessment': 'NFR Assess',
  'test-framework': 'Test FW',
  'ci-pipeline': 'CI Pipeline',
  'automation-summary': 'Auto Summary',
  'atdd-checklist': 'ATDD',
  'test-design-qa': 'TD (QA)',
  'test-design-architecture': 'TD (Arch)',
  'test-cases': 'Test Cases',
  // BMM module
  'research': 'Research',
  'ux-design': 'UX Design',
  'readiness-report': 'Readiness',
  'sprint-status': 'Sprint',
  'retrospective': 'Retro',
  'change-proposal': 'Change Prop',
  'code-review': 'Code Review',
  'risks': 'Risks',
  'definition-of-done': 'DoD',
  'fit-criteria': 'Fit Criteria',
  'success-metrics': 'Metrics',
  'project-overview': 'Proj Overview',
  'project-context': 'Proj Context',
  'tech-spec': 'Tech Spec',
  'test-summary': 'Test Summary',
  'source-tree': 'Source Tree',
  // CIS module
  'storytelling': 'Storytelling',
  'problem-solving': 'Problem Solve',
  'innovation-strategy': 'Innovation',
  'design-thinking': 'Design Think',
  'visual-plan': 'Plan',
};  

// ── Tree-nest positioning constants ──────────────────────────────
// Shared across the row-band compaction (visibleArtifacts useMemo),
// gridStartY adjustment, and tree-nest positioning (displayArtifacts).
// Extracted to module scope so all three sites stay in sync.
const TREE_PLAN_MIN_HEIGHT = 200;  // min rendered height for a nested plan card
const TREE_PLAN_SCALE       = 0.85; // height multiplier (= plan.size.height * 0.85)
const TREE_PLAN_OFFSET_Y    = 8;   // vertical gap below the parent card
const TREE_PLAN_BAND_PAD    = 8;   // extra padding below tree-nested plan card inside row band
const BAND_V_INSET          = 6;   // vertical inset for epic row band (matched in JSX render)
/** Bound on remembered self-reported views (see reportedViewKeysRef). */
const MAX_REPORTED_VIEW_KEYS = 200;
const EMPTY_COLUMNS: MindmapColumn[] = [];
const EMPTY_GROUPS: MindmapGroup[] = [];
/** "1 node", "3 nodes". */
const countOf = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** 2D-only keys that do nothing useful in the 3D corpus. */
const CORPUS_IGNORED_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', '+', '=', '-', '0', 'm', 'M']);
/** Below this zoom, mind-map cards drop detail and enlarge their titles. */
const MINDMAP_FAR_ZOOM = 0.6;
const viewKey = (zoom: number, pan: { x: number; y: number }): string =>
  `${zoom}|${pan.x}|${pan.y}`;

export function Canvas({ artifacts, selectedId, onSelect, onUpdate, onToggleExpand, expandedIds, expandedCategories, onToggleCategoryExpand, onRefineWithAI, onElicit, onExpandLane, onCollapseLane, centerOnId, onCentered, onOpenSearch, searchMatchIds, screenshotTrigger, screenshotFormat, onScreenshotReady, onScreenshotError, onOpenDetail, initialCanvasView, onCanvasViewChange, childPlanMap, onShowPlan, initialLayoutMode, onLayoutModeChange, hasCustomMindmapView }: CanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Seed pan/zoom from props.initialCanvasView so a layout-mode switch +
  // webview remount returns users to their saved view (`vscode.setState`).
  // The seed is read once via lazy useState; subsequent changes flow back
  // up through the onCanvasViewChange effect below.
  const [zoom, setZoom] = useState<number>(() => initialCanvasView?.zoom ?? 1);
  const [pan, setPan] = useState<{ x: number; y: number }>(() => initialCanvasView?.pan ?? { x: 0, y: 0 });

  // Report every (zoom, pan) change back to the parent for persistence.
  // Intentionally NOT including `onCanvasViewChange` in deps — upstream wires
  // it as a `useEvent` with stable identity, and including the prop would
  // cause render churn if a future caller forgets to memoise it.
  //
  // Every reported view is remembered (per layout mode) so the restore
  // effect below can recognise App echoing it back.  Without this, a fast
  // wheel/drag produces a ping-pong: Canvas reports v1, moves on to v2,
  // App's echo of v1 arrives as a "new" initialCanvasView, Canvas snaps
  // back to v1, reports again… — visible as canvas flicker.
  const reportedViewKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const keys = reportedViewKeysRef.current;
    if (keys.size >= MAX_REPORTED_VIEW_KEYS) keys.clear();
    keys.add(viewKey(zoom, pan));
    if (onCanvasViewChange) onCanvasViewChange(layoutMode, zoom, pan);
  }, [zoom, pan]); // eslint-disable-line react-hooks/exhaustive-deps

  // Restore zoom/pan from initialCanvasView when the prop changes
  // (layout-mode switch).  On first mount the lazy useState above already
  // seeds the values, so we skip the initial run via a ref.  Subsequent
  // changes — App re-renders with a different mode's saved view — restore
  // the correct per-mode pan/zoom so views are persisted separately.
  // Echoes of views this Canvas reported itself are ignored (see above).
  const isFirstViewRestoreRef = useRef(true);
  useEffect(() => {
    if (isFirstViewRestoreRef.current) {
      isFirstViewRestoreRef.current = false;
      return;
    }
    if (!initialCanvasView) return;
    // A never-customised mindmap slot holds the default view; auto-fit owns
    // that case. Restoring it here would snap the fitted tree back to
    // zoom 1 at the origin right after the fit ran.
    if (layoutMode === 'mindmap' && !hasCustomMindmapView) return;
    if (zoom === initialCanvasView.zoom &&
        pan.x === initialCanvasView.pan.x &&
        pan.y === initialCanvasView.pan.y) return;
    if (reportedViewKeysRef.current.has(viewKey(initialCanvasView.zoom, initialCanvasView.pan))) return;
    setZoom(initialCanvasView.zoom);
    setPan(initialCanvasView.pan);
  }, [initialCanvasView]); // eslint-disable-line react-hooks/exhaustive-deps
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [panStartOffset, setPanStartOffset] = useState({ x: 0, y: 0 });
  const [flashId, setFlashId] = useState<string | null>(null);
  const [showMinimap, setShowMinimap] = useState(true);
  const [showHint, setShowHint] = useState(true);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [focusMode, setFocusMode] = useState(false);
  const [showFilterBar, setShowFilterBar] = useState(false);
  // Empty set = all types visible (default); non-empty = only those types are hidden
  const [hiddenTypes, setHiddenTypes] = useState<Set<ArtifactType>>(new Set());
  // Empty set = all status buckets visible; non-empty = those bucket indices are hidden
  const [hiddenStatusBuckets, setHiddenStatusBuckets] = useState<Set<number>>(new Set());
  // Lane hiding state
  const [hiddenLanes, setHiddenLanes] = useState<Set<string>>(new Set());
  // Dependency-line category hiding
  const [hiddenLineCategories, setHiddenLineCategories] = useState<Set<string>>(new Set());
  // Layout mode: 'lanes' (default column view) or 'mindmap' (tree view).
  // Seed from props.initialLayoutMode so a tab-switch / webview reload returns
  // the user to the same layout they were using. The seed is read once via
  // lazy useState; subsequent changes flow back up through the
  // onLayoutModeChange effect below so vscode.setState persists them.
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(() => initialLayoutMode ?? 'lanes');

  // Report every layoutMode change back to the parent for persistence.
  // Intentionally NOT including `onLayoutModeChange` in deps — upstream wires
  // it as a `useEvent` with stable identity, mirroring the canvasView pattern
  // above. Including the prop here would cause render churn if a future caller
  // forgets to memoise the handler.
  useEffect(() => {
    // New mode → its saved view must be restorable even if it matches a
    // view reported while in an earlier mode.
    reportedViewKeysRef.current.clear();
    if (onLayoutModeChange) onLayoutModeChange(layoutMode);
  }, [layoutMode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Screenshot capture in progress
  const [capturing, setCapturing] = useState(false);
  const [captureProgress, setCaptureProgress] = useState<string>('');
  // Track which story cards have their inline task/test rows expanded
  const [expandedStoryIds, setExpandedStoryIds] = useState<Set<string>>(new Set());
  const handleToggleStoryExpand = useCallback((id: string) => {
    setExpandedStoryIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  // Track viewport size for the minimap
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const updateSize = () => setViewportSize({ width: el.clientWidth, height: el.clientHeight });
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);


  // ── Screenshot capture: triggered by parent incrementing screenshotTrigger ──
  const prevTriggerRef = useRef(screenshotTrigger ?? 0);
  useEffect(() => {
    const trigger = screenshotTrigger ?? 0;
    if (trigger === prevTriggerRef.current) return;
    prevTriggerRef.current = trigger;

    // 3D corpus: the scene is one WebGL canvas (kept readable with
    // preserveDrawingBuffer); flatten it onto the editor background.
    if (layoutMode === 'corpus3d') {
      if (!onScreenshotReady) return;
      const gl = canvasRef.current?.querySelector('.corpus-3d-canvas-host canvas') as HTMLCanvasElement | null;
      try {
        if (!gl) throw new Error('The 3D view is still loading.');
        const out = document.createElement('canvas');
        out.width = gl.width;
        out.height = gl.height;
        const ctx = out.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable.');
        ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--vscode-editor-background').trim() || '#1e1e1e';
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(gl, 0, 0);
        onScreenshotReady(out.toDataURL('image/png', 1.0), screenshotFormat ?? 'png');
      } catch (err) {
        onScreenshotError?.(`Could not capture the 3D view: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    const el = contentRef.current;
    if (!el || !onScreenshotReady) return;
    const fmt = screenshotFormat ?? 'png';

    setCapturing(true);

    // Compute the bounding box of all artifact cards so we can crop the
    // screenshot to just the content area (not the full 4000x4000 canvas).
    const cards = el.querySelectorAll('.artifact-card');
    if (cards.length === 0) {
      setCapturing(false);
      onScreenshotError?.('No artifact cards found on the canvas.');
      return;
    }

    // Convert modern CSS color(srgb r g b) / color(srgb r g b / a) values
    // to rgb()/rgba() that html2canvas can parse.  Modern Chromium (which
    // VSCode embeds) now returns computed colours in the color(srgb ...)
    // format, but html2canvas v1.4.1 only understands rgb/rgba/hsl/hsla/hex.
    // This regex handles standalone values AND color() embedded in compound
    // properties like box-shadow (e.g. "color(srgb 0 0 0 / 0.5) 0px 2px 4px").
    const sanitizeColor = (v: string): string => {
      if (!v) return v;
      return v.replace(
        /color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)(?:\s*\/\s*([\d.e+-]+))?\)/gi,
        (_match, r, g, b, a) => {
          const ri = Math.round(Math.min(1, Math.max(0, parseFloat(r))) * 255);
          const gi = Math.round(Math.min(1, Math.max(0, parseFloat(g))) * 255);
          const bi = Math.round(Math.min(1, Math.max(0, parseFloat(b))) * 255);
          if (a !== undefined) {
            return `rgba(${ri}, ${gi}, ${bi}, ${parseFloat(a)})`;
          }
          return `rgb(${ri}, ${gi}, ${bi})`;
        }
      );
    };

    // Defer the heavy DOM-cloning and html2canvas work to the next animation
    // frame so React has time to render the spinner overlay first.
    let isCancelled = false;

    const processScreenshot = async () => {
      try {
        setCapturing(true);
        setCaptureProgress('Preparing layout...');
        await new Promise(r => setTimeout(r, 50)); // let React render the spinner

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        finalArtifacts.forEach(art => {
          minX = Math.min(minX, art.position.x);
          minY = Math.min(minY, art.position.y);
          maxX = Math.max(maxX, art.position.x + art.size.width);
          maxY = Math.max(maxY, art.position.y + art.size.height);
        });
        if (layoutMode === 'mindmap') {
          mindmapColumns.forEach(col => {
            minY = Math.min(minY, col.y);
          });
        }
        
        // Ensure bounds are valid if there are no artifacts
        if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 800; maxY = 600; }

        // Add some padding around the content
        const PAD = 40;
        minX = Math.max(0, minX - PAD);
        minY = Math.max(0, minY - PAD);
        maxX += PAD;
        maxY += PAD;
        const cropW = maxX - minX;
        const cropH = maxY - minY;

        // Capture strategy: intercept visible elements and clone them into a perfectly
        // bounded temp container so html2canvas doesn't traverse the entire app layout.

        const resolvedBg = sanitizeColor(getComputedStyle(el).backgroundColor) || '#1e1e1e';

        const tempContainer = document.createElement('div');
        tempContainer.style.cssText = [
          'position: fixed',
          'left: -99999px',
          'top: 0',
          `width: ${cropW}px`,
          `height: ${cropH}px`,
          'overflow: hidden',
          `background: ${resolvedBg}`,
          'z-index: -1',
        ].join(';');
        document.body.appendChild(tempContainer);

        const arrowsSvg = el.querySelector('.dependency-arrows');
        if (arrowsSvg) {
          const arrowClone = arrowsSvg.cloneNode(true) as HTMLElement;
          arrowClone.style.position = 'absolute';
          arrowClone.style.left = `${-minX}px`;
          arrowClone.style.top = `${-minY}px`;
          arrowClone.style.width = `${el.scrollWidth}px`;
          arrowClone.style.height = `${el.scrollHeight}px`;

          const resolveCssVar = (val: string): string => {
            if (!val || !val.startsWith('var(')) return val;
            const tmp = document.createElement('div');
            tmp.style.color = val;
            document.body.appendChild(tmp);
            const resolved = getComputedStyle(tmp).color;
            document.body.removeChild(tmp);
            return sanitizeColor(resolved);
          };
          arrowClone.querySelectorAll('path, polygon, line, circle').forEach(svgEl => {
            const stroke = svgEl.getAttribute('stroke');
            if (stroke?.startsWith('var(')) svgEl.setAttribute('stroke', resolveCssVar(stroke));
            const fill = svgEl.getAttribute('fill');
            if (fill?.startsWith('var(')) svgEl.setAttribute('fill', resolveCssVar(fill));
          });

          tempContainer.appendChild(arrowClone);
        }

        // Clone background layers (lanes, bands, etc)
        const bgElements = el.querySelectorAll('.column-header, .column-subheader, .epic-row-band, .testing-row-band, .mindmap-column-header');
        for (let i = 0; i < bgElements.length; i++) {
          const orig = bgElements[i] as HTMLElement;
          const clone = orig.cloneNode(true) as HTMLElement;
          clone.style.position = 'absolute';
          const origLeft = parseFloat(orig.style.left || orig.style.marginLeft || '0');
          const origTop = parseFloat(orig.style.top || orig.style.marginTop || '0');
          clone.style.left = `${origLeft - minX}px`;
          clone.style.top = `${origTop - minY}px`;
          clone.style.width = `${orig.offsetWidth}px`;
          clone.style.height = `${orig.offsetHeight}px`;
          
          Object.assign(clone.style, {
            backgroundColor: sanitizeColor(getComputedStyle(orig).backgroundColor),
            color: sanitizeColor(getComputedStyle(orig).color),
            borderColor: sanitizeColor(getComputedStyle(orig).borderColor),
            borderWidth: getComputedStyle(orig).borderWidth,
            borderStyle: getComputedStyle(orig).borderStyle,
            borderRadius: getComputedStyle(orig).borderRadius,
            fontSize: getComputedStyle(orig).fontSize,
            fontWeight: getComputedStyle(orig).fontWeight,
            padding: getComputedStyle(orig).padding,
            display: getComputedStyle(orig).display,
            alignItems: getComputedStyle(orig).alignItems,
            justifyContent: getComputedStyle(orig).justifyContent,
            opacity: getComputedStyle(orig).opacity,
          });
          tempContainer.appendChild(clone);
        }

        const inlineStyles = (src: Element, dst: Element) => {
          const cs = getComputedStyle(src);
          const ds = (dst as HTMLElement).style;
          ds.backgroundColor = sanitizeColor(cs.backgroundColor);
          ds.color = sanitizeColor(cs.color);
          ds.borderColor = sanitizeColor(cs.borderColor);
          ds.borderWidth = cs.borderWidth;
          ds.borderStyle = cs.borderStyle;
          ds.borderRadius = cs.borderRadius;
          ds.boxShadow = sanitizeColor(cs.boxShadow);
          ds.fontSize = cs.fontSize;
          ds.fontWeight = cs.fontWeight;
          ds.fontFamily = cs.fontFamily;
          ds.padding = cs.padding;
          ds.margin = cs.margin;
          ds.opacity = cs.opacity;
          ds.overflow = cs.overflow;
          ds.display = cs.display;
          ds.flexDirection = cs.flexDirection;
          ds.alignItems = cs.alignItems;
          ds.justifyContent = cs.justifyContent;
          ds.gap = cs.gap;
          ds.textAlign = cs.textAlign;
          ds.lineHeight = cs.lineHeight;
          ds.letterSpacing = cs.letterSpacing;
          ds.textDecoration = sanitizeColor(cs.textDecoration);
          ds.whiteSpace = cs.whiteSpace;
          ds.textOverflow = cs.textOverflow;
          ds.minWidth = cs.minWidth;
          ds.maxWidth = cs.maxWidth;
          ds.minHeight = cs.minHeight;
          ds.maxHeight = cs.maxHeight;
          const srcChildren = src.children;
          const dstChildren = dst.children;
          for (let j = 0; j < srcChildren.length && j < dstChildren.length; j++) {
            inlineStyles(srcChildren[j], dstChildren[j]);
          }
        };

        for (let i = 0; i < cards.length; i++) {
          if (isCancelled) break;
          const card = cards[i];

          if (i % 5 === 0) {
            setCaptureProgress(`Cloning cards ${i + 1}/${cards.length}...`);
            await new Promise(r => setTimeout(r, 0));
          }

          const clone = card.cloneNode(true) as HTMLElement;
          const orig = card as HTMLElement;
          clone.style.position = 'absolute';
          const origLeft = parseFloat(orig.style.left || '0');
          const origTop = parseFloat(orig.style.top || '0');
          clone.style.left = `${origLeft - minX}px`;
          clone.style.top = `${origTop - minY}px`;
          clone.style.width = `${orig.offsetWidth}px`;
          clone.style.height = `${orig.offsetHeight}px`;

          inlineStyles(orig, clone);
          tempContainer.appendChild(clone);
        }

        if (isCancelled) {
          if (tempContainer.parentNode) document.body.removeChild(tempContainer);
          return;
        }

        setCaptureProgress('Rendering canvas export...');
        await new Promise(r => setTimeout(r, 50));

        // Dynamically scale down the output if the canvas is monstrously huge 
        // to prevent OOM errors in the browser and to keep string IPC sizes safe.
        const MAX_DIM = 6000;
        let scale = window.devicePixelRatio;
        const maxCurrentDim = Math.max(cropW, cropH) * scale;
        if (maxCurrentDim > MAX_DIM) {
           scale = MAX_DIM / Math.max(cropW, cropH);
        }

        const tileCanvas = await html2canvas(tempContainer, {
           backgroundColor: null,
           scale: scale,
           x: -99999,
           y: 0,
           width: cropW,
           height: cropH,
           windowWidth: cropW,
           windowHeight: cropH,
           useCORS: true,
           logging: false,
        });

        if (isCancelled) {
          if (tempContainer.parentNode) document.body.removeChild(tempContainer);
          return;
        }

        setCaptureProgress('Generating final image...');
        await new Promise(r => setTimeout(r, 50));

        const finalCanvas = document.createElement('canvas');
        finalCanvas.width = tileCanvas.width;
        finalCanvas.height = tileCanvas.height;
        const ctx = finalCanvas.getContext('2d');
        if (ctx) {
           ctx.fillStyle = resolvedBg;
           ctx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);
           ctx.drawImage(tileCanvas, 0, 0);
        }

        const dataUrl = finalCanvas.toDataURL(`image/${fmt}`, 1.0);

        if (tempContainer.parentNode) document.body.removeChild(tempContainer);
        setCapturing(false);
        setCaptureProgress('');
        onScreenshotReady(dataUrl, fmt);

      } catch (err) {
        setCapturing(false);
        setCaptureProgress('');
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[Canvas] screenshot capture failed:', msg);
        onScreenshotError?.(msg);
      }
    };

    processScreenshot();

    return () => {
      isCancelled = true;
    };
  }, [screenshotTrigger, screenshotFormat, onScreenshotReady, onScreenshotError]); // eslint-disable-line react-hooks/exhaustive-deps

  // Filter visible artifacts based on expanded state
  // For multi-level hierarchy, check ALL ancestors are expanded AND
  // the child's type belongs to an expanded category on its parent.
  const visibleArtifactsRaw = useMemo(() => {
    // Build a map for quick lookup
    const artifactMap = new Map<string, Artifact>();
    artifacts.forEach(a => artifactMap.set(a.id, a));

    // Build a mapping from (parentId, childType) → badge label for per-category filtering
    // This allows us to check whether a child's type belongs to an expanded category
    const parentTypeToBadgeLabel = new Map<string, string>(); // key = "parentId|childType"
    artifacts.forEach(a => {
      if (a.childBreakdown) {
        a.childBreakdown.forEach(b => {
          if (b.types) {
            b.types.forEach(t => {
              parentTypeToBadgeLabel.set(`${a.id}|${t}`, b.label);
            });
          }
        });
      }
    });
    
    // Check if all ancestors of an artifact are expanded and its category is active
    const isVisible = (artifact: Artifact): boolean => {
      if (!artifact.parentId) return true; // No parent = always visible
      
      // Parent must be expanded
      if (!expandedIds.has(artifact.parentId)) return false;

      // Per-category check: is this child's type in an expanded category?
      const parentCategories = expandedCategories.get(artifact.parentId);
      if (parentCategories !== undefined) {
        // Parent has per-category data — check if child type is in an expanded badge
        const badgeLabel = parentTypeToBadgeLabel.get(`${artifact.parentId}|${artifact.type}`);
        if (badgeLabel && !parentCategories.has(badgeLabel)) {
          return false; // This child's category is collapsed
        }
      }
      
      // Check parent's ancestors recursively
      const parent = artifactMap.get(artifact.parentId);
      if (!parent) return true; // Parent not found, assume visible
      
      return isVisible(parent);
    };
    
    return artifacts.filter(isVisible);
  }, [artifacts, expandedIds, expandedCategories]);

  // ---------------------------------------------------------------------------
  // Dynamic epic-row compaction: when an epic is collapsed, its row band
  // shrinks to just the epic card height and subsequent rows shift upward.
  // This produces adjusted y-positions for ALL implementation-lane artifacts,
  // adjusted rowY/rowHeight for epic row bands, and adjusted test-strategy
  // row bands.
  //
  // Tree-nested visual-plan cards are also accounted for: if a plan card
  // will be repositioned below an expanded epic via childPlanMap and extends
  // past the pre-adjustment row bottom, the effective row height is increased
  // so subsequent rows shift downward to avoid visual overlap.
  // ---------------------------------------------------------------------------
  const ROW_PADDING = 20;

  const { visibleArtifacts, adjustedRowBands, adjustedTestBands } = useMemo(() => {
    // Collect epics that have row bands, sorted by their original rowY
    const epics = artifacts
      .filter(a => a.type === 'epic' && a.rowY !== undefined)
      .sort((a, b) => (a.rowY ?? 0) - (b.rowY ?? 0));

    if (epics.length === 0) {
      return {
        visibleArtifacts: visibleArtifactsRaw,
        adjustedRowBands: [] as { epic: Artifact; adjustedRowY: number; adjustedRowHeight: number }[],
        adjustedTestBands: artifacts
          .filter(a => a.type === 'test-strategy' && a.rowY !== undefined && (a.rowHeight ?? 0) > 0)
          .map(ts => ({ artifact: ts, adjustedRowY: ts.rowY!, adjustedRowHeight: ts.rowHeight! })),
      };
    }

    // Build a map from epicId → all descendant artifact IDs (children + grandchildren)
    const epicDescendants = new Map<string, Set<string>>();
    for (const epic of epics) {
      const descendants = new Set<string>();
      // Find all direct and indirect children of this epic
      const queue = [epic.id];
      while (queue.length > 0) {
        const parentId = queue.pop()!;
        for (const a of artifacts) {
          if (a.parentId === parentId && a.id !== epic.id) {
            descendants.add(a.id);
            queue.push(a.id);
          }
        }
      }
      epicDescendants.set(epic.id, descendants);
    }

    // Compute per-epic: collapsed row height vs expanded row height
    const rowBands: { epic: Artifact; adjustedRowY: number; adjustedRowHeight: number }[] = [];
    let cumulativeDelta = 0;

    for (const epic of epics) {
      const originalRowY = epic.rowY!;
      const originalRowHeight = epic.rowHeight!;
      const isExpanded = expandedIds.has(epic.id);

      let effectiveRowHeight: number;
      if (isExpanded || (epic.childCount ?? 0) === 0) {
        // Expanded or no children — keep original height, plus extra for any expanded stories
        let maxStoryExtraHeight = 0;
        const descendants = epicDescendants.get(epic.id);
        if (descendants) {
          for (const descId of descendants) {
            if (expandedStoryIds.has(descId)) {
              const storyArt = artifacts.find(a => a.id === descId && a.type === 'story');
              if (storyArt) {
                const sm = storyArt.metadata as StoryMetadata;
                const taskCount = sm?.tasks?.length ?? 0;
                const testCount = sm?.testCases?.length ?? 0;
                // Each row ~22px, plus header/dividers ~30px
                const currentStoryExtra = (taskCount + testCount) * 22 + (taskCount > 0 && testCount > 0 ? 30 : 15);
                maxStoryExtraHeight = Math.max(maxStoryExtraHeight, currentStoryExtra);
              }
            }
          }
        }
        effectiveRowHeight = originalRowHeight + maxStoryExtraHeight;
      } else {
        // Collapsed — shrink to just the epic card height + padding
        const epicCardH = epic.size?.height ?? 100;
        effectiveRowHeight = epicCardH + ROW_PADDING * 2;
      }

      // ── Tree-nested plan overflow ────────────────────────────────
      // When this epic is expanded AND has tree-nested visual-plan
      // cards (via childPlanMap) whose rendered bottom extends past
      // the row bottom, bump effectiveRowHeight so subsequent rows
      // shift downward.  Plans can be parented to the epic directly
      // OR to any descendant (story, use-case, etc.) within this row.
      // Constants stay in sync via TREE_PLAN_MIN_HEIGHT / TREE_PLAN_SCALE / TREE_PLAN_OFFSET_Y (module-level).
      if (isExpanded && childPlanMap) {
        const descendants = epicDescendants.get(epic.id);
        for (const [parentId, planId] of childPlanMap.entries()) {
          if (parentId !== epic.id && (!descendants || !descendants.has(parentId))) continue;
          const plan = artifacts.find(a => a.id === planId && a.type === 'visual-plan');
          const parent = artifacts.find(a => a.id === parentId);
          if (!plan || !parent) continue;
          const planRenderedH = Math.max(TREE_PLAN_MIN_HEIGHT, (plan.size?.height ?? 100) * TREE_PLAN_SCALE);
          const parentY = parent.position?.y ?? 0;
          const parentH = parent.size?.height ?? 100;
          const planBottom = parentY + parentH + TREE_PLAN_OFFSET_Y + planRenderedH;
          const rowBottom = originalRowY + effectiveRowHeight;
          // Add BAND_V_INSET so the plan card fits within the visual band
          // (band is inset 6px from the row edges).
          const overflow = Math.max(0, planBottom + BAND_V_INSET + TREE_PLAN_BAND_PAD - rowBottom);
          if (overflow > 0) {
            effectiveRowHeight += overflow;
          }
        }
      }

      const adjustedRowY = originalRowY - cumulativeDelta;
      rowBands.push({ epic, adjustedRowY, adjustedRowHeight: effectiveRowHeight });

      const saved = originalRowHeight - effectiveRowHeight;
      cumulativeDelta += saved;
    }

    // Build yDelta map for each artifact ID
    const yDeltaMap = new Map<string, number>();

    // For each epic, compute its delta and assign it + its descendants the same delta.
    for (let i = 0; i < epics.length; i++) {
      const epic = epics[i];
      const band = rowBands[i];
      const epicDelta = (epic.rowY!) - band.adjustedRowY;
      yDeltaMap.set(epic.id, epicDelta);
      const descendants = epicDescendants.get(epic.id);
      if (descendants) {
        for (const descId of descendants) {
          yDeltaMap.set(descId, epicDelta);
        }
      }
    }

    // The total delta after all epics is cumulativeDelta — apply to test-strategy/test-case
    // artifacts that come after all epic rows.
    const totalDelta = cumulativeDelta;

    // Apply y-adjustments to visibleArtifactsRaw
    const adjusted = visibleArtifactsRaw.map(a => {
      const delta = yDeltaMap.get(a.id);
      if (delta && delta !== 0) {
        return {
          ...a,
          position: { ...a.position, y: a.position.y - delta },
          // Also adjust rowY/rowHeight for epics if they have them
          ...(a.rowY !== undefined ? { rowY: a.rowY - delta } : {}),
        };
      }
      // For test-strategy and orphan test-cases not under any epic, apply totalDelta
      if (totalDelta > 0 && !yDeltaMap.has(a.id) &&
          (a.type === 'test-strategy' || (a.type === 'test-case' && !a.parentId))) {
        return {
          ...a,
          position: { ...a.position, y: a.position.y - totalDelta },
          ...(a.rowY !== undefined ? { rowY: a.rowY - totalDelta } : {}),
        };
      }
      return a;
    });

    // -----------------------------------------------------------------------
    // Grid reflow for Planning & Solutioning lanes:
    // When per-category toggles hide mid-grid children, the remaining visible
    // children keep their original absolute positions, leaving gaps.  We
    // recompact them here using the same 4-column grid logic the server uses.
    // -----------------------------------------------------------------------
    const GRID_MAX_COLS  = 4;
    const GRID_CARD_W    = 240;
    const GRID_SPACING   = 20;
    const PLANNING_X     = 390;
    const SOLUTIONING_X  = 1450;

    const PLANNING_CHILD_TYPES    = new Set(['risk', 'requirement', 'nfr', 'additional-req']);
    const SOLUTIONING_CHILD_TYPES = new Set(['architecture-decision', 'system-component']);

    // Build sets of known parent IDs for each lane so we filter children by
    // semantic parentage rather than by position.  Planning children belong to
    // PRD / Vision; solutioning children belong to Architecture.
    const PLANNING_PARENT_TYPES    = new Set(['prd', 'vision']);
    const SOLUTIONING_PARENT_TYPES = new Set(['architecture']);

    const planningParentIds = new Set(
      artifacts.filter(a => PLANNING_PARENT_TYPES.has(a.type)).map(a => a.id),
    );
    const solutioningParentIds = new Set(
      artifacts.filter(a => SOLUTIONING_PARENT_TYPES.has(a.type)).map(a => a.id),
    );

    /** Miniature client-side GridPlacer mirroring server logic. */
    const gridReflow = (
      children: Artifact[],
      startX: number,
      startY: number,
    ): Map<string, { x: number; y: number }> => {
      const positions = new Map<string, { x: number; y: number }>();
      let col = 0;
      let rowTopY = startY;
      let rowMaxH = 0;
      for (const child of children) {
        if (col >= GRID_MAX_COLS) {
          rowTopY += rowMaxH + GRID_SPACING;
          rowMaxH = 0;
          col = 0;
        }
        const x = startX + col * (GRID_CARD_W + GRID_SPACING);
        const y = rowTopY;
        const h = child.size?.height ?? 100;
        rowMaxH = Math.max(rowMaxH, h);
        col++;
        positions.set(child.id, { x, y });
      }
      return positions;
    };

    // --- Reflow Planning children ---
    // Collect visible grid children, sorted by original position to preserve
    // the server ordering (risks → reqs → NFRs → additional-reqs).
    const planningChildren = adjusted
      .filter(a => PLANNING_CHILD_TYPES.has(a.type) && a.parentId && planningParentIds.has(a.parentId))
      .sort((a, b) => {
        const dy = a.position.y - b.position.y;
        return dy !== 0 ? dy : a.position.x - b.position.x;
      });

    // Compute a stable grid start Y from the parent card's bottom edge rather
    // than from the first visible child (which shifts when top children are
    // hidden by category toggles).
    let planningReflowMap = new Map<string, { x: number; y: number }>();
    if (planningChildren.length > 0) {
      const planningParent = artifacts.find(a => a.type === 'prd') ?? artifacts.find(a => a.type === 'vision');
      let gridStartY = planningParent
        ? planningParent.position.y + (planningParent.size?.height ?? 100) + GRID_SPACING
        : planningChildren[0].position.y;
      // If the parent has a tree-nested visual-plan card (via childPlanMap),
      // shift gridStartY down past the plan so requirement children don't
      // overlap the plan card.  Constants mirror the tree-nesting positioning
      // block in displayArtifacts (TREE_PLAN_OFFSET_Y / TREE_PLAN_SCALE).
      if (planningParent && childPlanMap?.has(planningParent.id)) {
        const planId = childPlanMap.get(planningParent.id)!;
        const plan = artifacts.find(a => a.id === planId && a.type === 'visual-plan');
        if (plan) {
          const planRenderedH = Math.max(TREE_PLAN_MIN_HEIGHT, (plan.size?.height ?? 100) * TREE_PLAN_SCALE);
          gridStartY += planRenderedH + TREE_PLAN_OFFSET_Y;
        }
      }
      planningReflowMap = gridReflow(planningChildren, PLANNING_X, gridStartY);
    }

    // --- Reflow Solutioning children ---
    const solutioningChildren = adjusted
      .filter(a => SOLUTIONING_CHILD_TYPES.has(a.type) && a.parentId && solutioningParentIds.has(a.parentId))
      .sort((a, b) => {
        const dy = a.position.y - b.position.y;
        return dy !== 0 ? dy : a.position.x - b.position.x;
      });

    let solutioningReflowMap = new Map<string, { x: number; y: number }>();
    if (solutioningChildren.length > 0) {
      const solutioningParent = artifacts.find(a => a.type === 'architecture');
      let gridStartY = solutioningParent
        ? solutioningParent.position.y + (solutioningParent.size?.height ?? 100) + GRID_SPACING
        : solutioningChildren[0].position.y;
      // If the parent has a tree-nested visual-plan card (via childPlanMap),
      // shift gridStartY down past the plan so requirement children don't
      // overlap the plan card.
      if (solutioningParent && childPlanMap?.has(solutioningParent.id)) {
        const planId = childPlanMap.get(solutioningParent.id)!;
        const plan = artifacts.find(a => a.id === planId && a.type === 'visual-plan');
        if (plan) {
          const planRenderedH = Math.max(TREE_PLAN_MIN_HEIGHT, (plan.size?.height ?? 100) * TREE_PLAN_SCALE);
          gridStartY += planRenderedH + TREE_PLAN_OFFSET_Y;
        }
      }
      solutioningReflowMap = gridReflow(solutioningChildren, SOLUTIONING_X, gridStartY);
    }

    // Apply reflowed positions
    const reflowed = adjusted.map(a => {
      const newPos = planningReflowMap.get(a.id) ?? solutioningReflowMap.get(a.id);
      if (newPos) {
        return { ...a, position: { ...a.position, ...newPos } };
      }
      return a;
    });

    // Adjust test-strategy bands
    const testBands = artifacts
      .filter(a => a.type === 'test-strategy' && a.rowY !== undefined && (a.rowHeight ?? 0) > 0)
      .map(ts => ({
        artifact: ts,
        adjustedRowY: ts.rowY! - totalDelta,
        adjustedRowHeight: ts.rowHeight!,
      }));

    return { visibleArtifacts: reflowed, adjustedRowBands: rowBands, adjustedTestBands: testBands };
  }, [artifacts, visibleArtifactsRaw, expandedIds, expandedStoryIds, childPlanMap]);

  // Compute expandable IDs per lane (artifacts with children in that lane's types)
  const laneExpandableIds = useMemo(() => {
    const result: Record<string, string[]> = {};
    for (const lane of Object.keys(LANE_TYPES)) {
      result[lane] = artifacts
        .filter(a => LANE_TYPES[lane].includes(a.type) && (a.childCount ?? 0) > 0)
        .map(a => a.id);
    }
    return result;
  }, [artifacts]);

  // Implementation lane width: fit exactly the rightmost *visible* story/use-case/test card + padding.
  // Falls back to just covering the epic column when no children exist.
  const implLaneWidth = useMemo(() => {
    const LANE_LEFT = 2510;
    const PADDING = 30;
    let maxRight = LANE_LEFT + 310; // minimum: just the epic column (280 wide + 30 pad)
    visibleArtifacts.forEach(a => {
      if (a.type === 'story' || a.type === 'use-case' || a.type === 'test-case' || a.type === 'test-strategy' || a.type === 'epic') {
        const right = (a.position?.x ?? 0) + (a.size?.width ?? 250);
        if (right > maxRight) maxRight = right;
      }
    });
    return maxRight - LANE_LEFT + PADDING;
  }, [visibleArtifacts]);

  // ---------------------------------------------------------------------------
  // Lane hiding: compute effective lane positions and per-artifact x-offset
  // when lanes are hidden.
  // ---------------------------------------------------------------------------
  const laneLayout = useMemo(() => {
    // Default effective width for implementation lane
    const effectiveImplWidth = implLaneWidth;
    const HIDDEN_TAB_WIDTH = 28; // width of collapsed lane tab

    if (hiddenLanes.size === 0) {
      // No lanes hidden — return original positions with zero offsets
      const positions: Record<string, { left: number; width: number; visible: boolean }> = {};
      for (const lane of LANE_DEFS) {
        const w = lane.key === 'implementation' ? effectiveImplWidth : lane.width;
        positions[lane.key] = { left: lane.left, width: w, visible: true };
      }
      return { positions, xOffset: 0, hiddenCardTypes: new Set<ArtifactType>() };
    }

    // Compute positions for visible lanes, packed left
    // Hidden lanes get a small tab width so their indicator is positioned correctly
    const positions: Record<string, { left: number; width: number; visible: boolean }> = {};
    const hiddenCardTypes = new Set<ArtifactType>();
    let currentLeft = LANE_DEFS[0].left; // start at first lane's original left

    for (const lane of LANE_DEFS) {
      const isVisible = !hiddenLanes.has(lane.key);
      const laneWidth = lane.key === 'implementation' ? effectiveImplWidth : lane.width;
      if (isVisible) {
        positions[lane.key] = { left: currentLeft, width: laneWidth, visible: true };
        currentLeft += laneWidth + LANE_GAP;
      } else {
        positions[lane.key] = { left: currentLeft, width: 0, visible: false };
        lane.cardTypes.forEach(t => hiddenCardTypes.add(t));
        currentLeft += HIDDEN_TAB_WIDTH + LANE_GAP;
      }
    }

    // Compute how much each original lane left needs to shift
    // xOffset for a card = newLaneLeft - originalLaneLeft
    return { positions, xOffset: 0 /* unused, per-lane shifts below */, hiddenCardTypes };
  }, [hiddenLanes, implLaneWidth]);

  // Build a lookup: given an artifact type, what's the x-offset?
  const laneXOffsets = useMemo(() => {
    if (hiddenLanes.size === 0) return null; // no shifting needed

    const offsets = new Map<string, number>(); // laneKey → dx
    for (const lane of LANE_DEFS) {
      const pos = laneLayout.positions[lane.key];
      if (pos && pos.visible) {
        offsets.set(lane.key, pos.left - lane.left);
      }
    }

    // Map artifact type to lane key
    const typeToLane = new Map<ArtifactType, string>();
    for (const lane of LANE_DEFS) {
      for (const t of lane.cardTypes) {
        typeToLane.set(t, lane.key);
      }
    }

    return { offsets, typeToLane };
  }, [hiddenLanes.size, laneLayout.positions]);

  // Compute per-lane heights from visible artifacts so each lane adapts
  // independently when cards are collapsed/expanded.
  const LANE_TOP = 68;

  const laneHeights = useMemo(() => {
    const LANE_CONTENT_TYPES: Record<string, string[]> = {
      discovery:      ['product-brief', 'vision', 'visual-plan'],
      planning:       ['prd', 'requirement', 'nfr', 'additional-req', 'risk'],
      solutioning:    ['architecture', 'architecture-decision', 'system-component'],
      implementation: ['epic', 'story', 'use-case', 'test-strategy', 'test-case', 'visual-plan'],
    };
    const BOTTOM_PADDING = 60;
    const MIN_BOTTOM = LANE_TOP + 200;   // shortest lane is 200px tall
    const heights: Record<string, number> = {};
    for (const [lane, types] of Object.entries(LANE_CONTENT_TYPES)) {
      const pos = laneLayout.positions[lane];
      let maxBottom = MIN_BOTTOM;
      visibleArtifacts.forEach(a => {
        if (types.includes(a.type)) {
          // Only count cards whose x-position falls within this lane's bounds
          // (e.g. epic-level risk cards are type 'risk' but positioned in impl lane)
          const cardX = a.position?.x ?? 0;
          if (pos && pos.visible && (cardX < pos.left - 20 || cardX > pos.left + pos.width + 20)) return;
          const bottom = (a.position?.y ?? 0) + (a.size?.height ?? 100);
          if (bottom > maxBottom) maxBottom = bottom;
        }
      });
      // Also account for tree-nested visual-plan cards: when a plan is
      // repositioned beneath a parent in this lane, its bottom edge may
      // extend past all other cards.  Compute the plan's tree-nested
      // bottom using the same constants as displayArtifacts.
      if (childPlanMap) {
        for (const [parentId, planId] of childPlanMap.entries()) {
          const parent = visibleArtifacts.find(a => a.id === parentId);
          if (!parent) continue;
          const parentX = parent.position?.x ?? 0;
          if (pos && pos.visible && (parentX < pos.left - 20 || parentX > pos.left + pos.width + 20)) continue;
          const plan = visibleArtifacts.find(a => a.id === planId && a.type === 'visual-plan');
          if (!plan) continue;
          const parentY = parent.position?.y ?? 0;
          const parentH = parent.size?.height ?? 100;
          const planH = plan.size?.height ?? 100;
          const planRenderedH = Math.max(TREE_PLAN_MIN_HEIGHT, planH * TREE_PLAN_SCALE);
          const planBottom = parentY + parentH + TREE_PLAN_OFFSET_Y + planRenderedH;
          if (planBottom > maxBottom) maxBottom = planBottom;
        }
      }
      heights[lane] = maxBottom - LANE_TOP + BOTTOM_PADDING;
    }
    return heights;
  }, [visibleArtifacts, laneLayout.positions, childPlanMap]);

  // ---------------------------------------------------------------------------
  // Dependency highlighting: when a card is selected, highlight:
  //   - The selected card itself
  //   - ALL ancestors (walk UP via parentId — unlimited depth)
  //   - Direct (1-hop) cross-reference neighbours of the SELECTED card only
  //     (dependency arrows, metadata refs, blocking deps, etc.)
  //
  // Children are NOT highlighted — selecting a parent doesn't light up its
  // entire sub-tree.  Ancestors are always shown so you can trace "where does
  // this card sit in the hierarchy?"  Cross-refs show peer relationships.
  // ---------------------------------------------------------------------------
  const connectedIds = useMemo<Set<string> | null>(() => {
    if (!selectedId) return null;

    // --- Build parent map and directed cross-ref map ---
    // Cross-refs are stored ONLY in the forward direction (a → b):
    // when card A's metadata references card B, we record A → B.
    // This ensures that selecting B does NOT highlight A (no reverse lookup).
    const parentOf = new Map<string, string>();           // child → parent
    const crossRef = new Map<string, Set<string>>();

    const addXRef = (from: string, to: string) => {
      if (!from || !to || from === to) return;
      if (!crossRef.has(from)) crossRef.set(from, new Set());
      crossRef.get(from)!.add(to);
    };

    for (const a of artifacts) {
      // Parent-child link
      if (a.parentId) {
        parentOf.set(a.id, a.parentId);
      }

      // Explicit dependency arrows — bidirectional cross-ref (1-hop)
      for (const depId of a.dependencies) {
        addXRef(a.id, depId);
        addXRef(depId, a.id);
      }

      // Metadata cross-references (1-hop)
      const m = a.metadata;
      if (m) {
        switch (a.type) {
          case 'requirement': {
            const rm = m as RequirementMetadata;
            rm.relatedEpics?.forEach(id => addXRef(a.id, id));
            rm.relatedStories?.forEach(id => addXRef(a.id, id));
            rm.dependencies?.forEach(id => addXRef(a.id, id));
            break;
          }
          case 'story': {
            const sm = m as StoryMetadata;
            // Only add epicId cross-ref if it differs from the parent
            // (parentId already handles the parent→child walk-up;
            //  adding it as a cross-ref would indirectly highlight children)
            if (sm.epicId && sm.epicId !== a.parentId) addXRef(a.id, sm.epicId);
            sm.requirementRefs?.forEach(id => addXRef(a.id, id));
            // blockedBy/blocks items may be objects {storyId, ...} or plain string IDs
            // Bidirectional: selecting the blocker highlights the blocked story and vice versa
            sm.dependencies?.blockedBy?.forEach((item: any) => {
              const id = typeof item === 'string' ? item : item?.storyId;
              if (id) {
                addXRef(a.id, id);
                addXRef(id, a.id);
              }
            });
            // blocks: bidirectional — selecting either story highlights the other
            sm.dependencies?.blocks?.forEach((item: any) => {
              const id = typeof item === 'string' ? item : item?.storyId;
              if (id) {
                addXRef(a.id, id);   // selecting this story highlights blocked story
                addXRef(id, a.id);   // selecting blocked story highlights this blocker
              }
            });
            sm.dependencies?.relatedStories?.forEach(id => addXRef(a.id, id));
            break;
          }
          case 'epic': {
            const em = m as EpicMetadata;
            em.functionalRequirements?.forEach(id => addXRef(a.id, id));
            em.nonFunctionalRequirements?.forEach(id => addXRef(a.id, id));
            em.additionalRequirements?.forEach(id => addXRef(a.id, id));
            em.dependencies?.forEach(id => addXRef(a.id, id));
            // upstream/downstream items may be objects {epicId, reason} or strings
            em.epicDependencies?.upstream?.forEach((item: any) => {
              const id = typeof item === 'string' ? item : item?.epicId;
              if (id) addXRef(a.id, id);
            });
            // downstream: bidirectional — selecting this epic highlights downstream and vice versa
            em.epicDependencies?.downstream?.forEach((item: any) => {
              const id = typeof item === 'string' ? item : item?.epicId;
              if (id) {
                addXRef(a.id, id);   // selecting this epic highlights downstream
                addXRef(id, a.id);   // selecting downstream epic highlights this one
              }
            });
            // relatedEpics: bidirectional
            em.epicDependencies?.relatedEpics?.forEach((id: string) => {
              if (id) {
                addXRef(a.id, id);
                addXRef(id, a.id);
              }
            });
            break;
          }
          case 'use-case': {
            const uc = m as UseCaseMetadata;
            if (uc.relatedEpic && uc.relatedEpic !== a.parentId) addXRef(a.id, uc.relatedEpic);
            uc.relatedStories?.forEach(id => addXRef(a.id, id));
            uc.relatedRequirements?.forEach(id => addXRef(a.id, id));
            break;
          }
          case 'test-case': {
            const tc = m as TestCaseMetadata;
            // Skip metadata refs that duplicate the parentId relationship
            if (tc.storyId && tc.storyId !== a.parentId) addXRef(a.id, tc.storyId);
            if (tc.epicId && tc.epicId !== a.parentId) addXRef(a.id, tc.epicId);
            tc.relatedRequirements?.forEach(id => addXRef(a.id, id));
            break;
          }
          case 'test-coverage': {
            // Test coverage cards reference their parent story/epic
            const tcm = m as any;
            if (tcm.storyId && tcm.storyId !== a.parentId) addXRef(a.id, tcm.storyId);
            if (tcm.epicId && tcm.epicId !== a.parentId) addXRef(a.id, tcm.epicId);
            break;
          }
          case 'test-design': {
            const td = m as TestDesignMetadata;
            if (td.epicInfo?.epicId && td.epicInfo.epicId !== a.parentId) addXRef(a.id, td.epicInfo.epicId);
            break;
          }
        }
      }
    }

    const result = new Set<string>();
    result.add(selectedId);

    // Step 1: Walk UP to all ancestors (unlimited depth)
    let cur = selectedId;
    while (parentOf.has(cur)) {
      const parent = parentOf.get(cur)!;
      result.add(parent);
      cur = parent;
    }

    // Step 2: Walk DOWN to all descendants (unlimited depth)
    // Build parent → children[] map
    const childrenOf = new Map<string, string[]>();
    for (const a of artifacts) {
      if (a.parentId) {
        let kids = childrenOf.get(a.parentId);
        if (!kids) { kids = []; childrenOf.set(a.parentId, kids); }
        kids.push(a.id);
      }
    }
    const walkDown = (id: string) => {
      const kids = childrenOf.get(id);
      if (!kids) return;
      for (const kid of kids) {
        if (!result.has(kid)) {
          result.add(kid);
          walkDown(kid);
        }
      }
    };
    walkDown(selectedId);

    // Step 3: Collect 1-hop cross-ref neighbours of the selected card only
    const neighbours = crossRef.get(selectedId);
    if (neighbours) {
      for (const n of neighbours) {
        result.add(n);
      }
    }

    // If the only ID is the selected card itself, no connections exist —
    // don't dim anything (return null = no highlighting active).
    return result.size > 1 ? result : null;
  }, [selectedId, artifacts]);

  // ---------------------------------------------------------------------------
  // Focus-mode tree: extends connectedIds with direct children of the selected
  // card and its ancestors.  Cross-ref'd nodes do NOT have their children
  // expanded — only the selected card's own lineage sub-tree is shown.
  // ---------------------------------------------------------------------------
  const focusTreeIds = useMemo<Set<string> | null>(() => {
    if (!focusMode || !selectedId || !connectedIds) return null;

    // Build parent → children[] map once
    const childrenOf = new Map<string, string[]>();
    const parentOf = new Map<string, string>();
    for (const a of artifacts) {
      if (a.parentId) {
        parentOf.set(a.id, a.parentId);
        let kids = childrenOf.get(a.parentId);
        if (!kids) { kids = []; childrenOf.set(a.parentId, kids); }
        kids.push(a.id);
      }
    }

    // Identify the selected card's ancestor chain (excluding cross-refs)
    const ancestorChain = new Set<string>();
    ancestorChain.add(selectedId);
    let cur = selectedId;
    while (parentOf.has(cur)) {
      const parent = parentOf.get(cur)!;
      ancestorChain.add(parent);
      cur = parent;
    }

    // Start with everything connectedIds already has (ancestors + cross-refs)
    const result = new Set(connectedIds);

    // Walk DOWN: for every ID in the ancestor chain (NOT cross-refs), add direct children
    for (const id of ancestorChain) {
      const kids = childrenOf.get(id);
      if (kids) {
        for (const kid of kids) {
          result.add(kid);
        }
      }
    }

    return result;
  }, [focusMode, selectedId, connectedIds, artifacts]);

  // Compute canvas-content dimensions from actual content bounds so the SVG
  // container (and by extension dependency arrows) is never clipped.
  const canvasContentSize = useMemo(() => {
    const MIN_SIZE = 4000;
    const PADDING = 200;
    let maxRight = 0;
    let maxBottom = 0;
    visibleArtifacts.forEach(a => {
      const right = (a.position?.x ?? 0) + (a.size?.width ?? 250);
      const bottom = (a.position?.y ?? 0) + (a.size?.height ?? 100);
      if (right > maxRight) maxRight = right;
      if (bottom > maxBottom) maxBottom = bottom;
    });
    return {
      width: Math.max(MIN_SIZE, maxRight + PADDING),
      height: Math.max(MIN_SIZE, maxBottom + PADDING),
    };
  }, [visibleArtifacts]);

  // Handle mouse wheel for zooming
  const handleWheel = useCallback((e: React.WheelEvent) => {
    // The 3D corpus owns its own camera; don't move the hidden 2D canvas.
    if (layoutMode === 'corpus3d') return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      
      // Get mouse position relative to canvas
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      
      // Calculate zoom
      const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
      const newZoom = Math.max(0.25, Math.min(2, zoom * zoomFactor));
      
      // Adjust pan to keep mouse position fixed
      const newPanX = mouseX - (mouseX - pan.x) * (newZoom / zoom);
      const newPanY = mouseY - (mouseY - pan.y) * (newZoom / zoom);
      
      setZoom(newZoom);
      setPan({ x: newPanX, y: newPanY });
    } else {
      // Scroll to pan
      setPan(p => ({
        x: p.x - e.deltaX,
        y: p.y - e.deltaY
      }));
    }
  }, [zoom, pan, layoutMode]);

  // Start panning on mouse down (left click on canvas background)
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    // Only start pan if clicking on canvas background (not on a card)
    const target = e.target as HTMLElement;
    const isCanvasBackground = target === canvasRef.current || 
                                target === contentRef.current ||
                                target.classList.contains('canvas') ||
                                target.classList.contains('canvas-content');
    
    if (e.button === 0 && isCanvasBackground) {
      e.preventDefault();
      setIsPanning(true);
      setPanStart({ x: e.clientX, y: e.clientY });
      setPanStartOffset({ x: pan.x, y: pan.y });
      // Don't deselect here — deselect only on double-click on empty space
      // or when another card is selected (handled by ArtifactCard.onSelect)
    }
    // Middle mouse button always pans
    if (e.button === 1) {
      e.preventDefault();
      setIsPanning(true);
      setPanStart({ x: e.clientX, y: e.clientY });
      setPanStartOffset({ x: pan.x, y: pan.y });
    }
  }, [pan]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (isPanning) {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      setPan({
        x: panStartOffset.x + dx,
        y: panStartOffset.y + dy
      });
    }
  }, [isPanning, panStart, panStartOffset]);

  const handleMouseUp = useCallback(() => {
    setIsPanning(false);
  }, []);

  // Double-click on empty canvas space deselects the current card
  const handleCanvasDoubleClick = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const isCanvasBackground = target === canvasRef.current ||
                                target === contentRef.current ||
                                target.classList.contains('canvas') ||
                                target.classList.contains('canvas-content');
    if (isCanvasBackground) {
      onSelect(null);
    }
  }, [onSelect]);

  // Keyboard shortcuts for canvas navigation
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    // Don't intercept when an input/textarea/select is focused
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    // Mind map: arrows walk the tree while a card is selected.
    if (layoutMode === 'mindmap' && mindmapUi.handleKey(e)) return;
    // 3D corpus owns its camera: 2D pan/zoom/minimap keys would only move the hidden canvas.
    if (layoutMode === 'corpus3d') {
      // Arrow keys walk the hierarchy here too (no folds); Enter opens.
      if (selectedId && corpusTree?.info.has(selectedId)) {
        if (e.key.startsWith('Arrow')) {
          e.preventDefault();
          const next = treeMove(selectedId, e.key as TreeKey, corpusTree).select;
          if (next) onSelect(next);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          onOpenDetail(selectedId);
          return;
        }
      }
      if (CORPUS_IGNORED_KEYS.has(e.key)) return;
    }

    const PAN_STEP = 60;
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        setPan(p => ({ ...p, y: p.y + PAN_STEP }));
        break;
      case 'ArrowDown':
        e.preventDefault();
        setPan(p => ({ ...p, y: p.y - PAN_STEP }));
        break;
      case 'ArrowLeft':
        e.preventDefault();
        setPan(p => ({ ...p, x: p.x + PAN_STEP }));
        break;
      case 'ArrowRight':
        e.preventDefault();
        setPan(p => ({ ...p, x: p.x - PAN_STEP }));
        break;
      case '+':
      case '=':
        e.preventDefault();
        setZoom(z => Math.min(2, z * 1.2));
        break;
      case '-':
        e.preventDefault();
        setZoom(z => Math.max(0.25, z * 0.8));
        break;
      case '0':
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
        break;
      case 'm':
      case 'M':
        e.preventDefault();
        setShowMinimap(v => !v);
        break;
      case 'f':
      case 'F':
        e.preventDefault();
        if (selectedId) {
          setFocusMode(fm => !fm);
        }
        break;
      case 't':
      case 'T':
        e.preventDefault();
        setShowFilterBar(v => !v);
        break;
      case 'l':
      case 'L':
        e.preventDefault();
        // Cycle: lanes → mindmap → corpus3d → lanes.
        // Pan + zoom are deliberately preserved across the swap (canvas
        // view is persisted via vscode.setState) so the user returns to
        // the same board position after toggling. To reset, press `0`.
        setLayoutMode(m => {
          if (m === 'lanes') return 'mindmap';
          if (m === 'mindmap') return 'corpus3d';
          return 'lanes';
        });
        break;
      case '/':
        e.preventDefault();
        onOpenSearch?.();
        break;
      case 'Escape':
        e.preventDefault();
        if (showFilterBar) {
          setShowFilterBar(false);
        } else if (focusMode) {
          setFocusMode(false);
        } else {
          onSelect(null);
        }
        break;
    }
  }, [onSelect, selectedId, focusMode, showFilterBar, onOpenSearch, layoutMode]);

  // Prevent context menu on right click
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
  }, []);

  // ── Multi-line inline handler useEvents (stable identity, latest closure)
  // Hoisted from JSX where the closures were 2–3 lines and would otherwise
  // recreate on every render. The 1-liner zoom/minimap/hint/layout toggles
  // (setZoom/setShowMinimap/setShowHint/setLayoutMode with single-state
  // setters) are kept inline — they don't benefit from the indirection.

  // Lane expand/collapse: stopPropagation so canvas-deselect-on-doubleclick
  // doesn't fire, then expand-or-collapse the lane's cards.
  const handleToggleLane = useEvent((e: React.MouseEvent, allExpanded: boolean, ids: string[]) => {
    e.stopPropagation();
    if (allExpanded) onCollapseLane(ids);
    else onExpandLane(ids);
  });

  // Hidden-lane show tab: re-add the lane to the visible set.
  const handleShowHiddenLane = useEvent((laneKey: string) => {
    setHiddenLanes(prev => { const next = new Set(prev); next.delete(laneKey); return next; });
  });

  // Hidden-lane hide button: stopPropagation + add lane to hidden set.
  const handleHideLane = useEvent((e: React.MouseEvent, laneKey: string) => {
    e.stopPropagation();
    setHiddenLanes(prev => { const next = new Set(prev); next.add(laneKey); return next; });
  });

  // Exit mindmap mode: reset layout to lanes. Zoom/pan are deliberately
  // NOT reset here \u2014 the onCanvasViewChange effect persists the current
  // view per-mode via App's canvasViewByMode, and a manual reset would
  // cause a double-state-update flicker.
  const handleExitMindmapMode = useEvent(() => {
    setLayoutMode('lanes');
  });

  // Filter-bar: type / status / line-category toggles. Each adds or removes
  // a single key from the corresponding Set state.
  const handleToggleHiddenType = useEvent((t: ArtifactType) => {
    setHiddenTypes(prev => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t); else next.add(t);
      return next;
    });
  });
  const handleToggleHiddenStatus = useEvent((idx: number) => {
    setHiddenStatusBuckets(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx); else next.add(idx);
      return next;
    });
  });
  const handleToggleHiddenLineCategory = useEvent((key: string) => {
    setHiddenLineCategories(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  });

  // Clear all active filters: reset all three Sets to empty.
  const handleClearAllFilters = useEvent(() => {
    setHiddenTypes(new Set());
    setHiddenStatusBuckets(new Set());
    setHiddenLineCategories(new Set());
  });

  // Renders a single expand/collapse toggle button for a lane header.
  // Shows "v" (expand all) unless every expandable card is already expanded,
  // in which case shows ">" (collapse all).
  const renderLaneButtons = (lane: string) => {
    const ids = laneExpandableIds[lane];
    if (!ids || ids.length === 0) return null;
    const allExpanded = ids.every(id => expandedIds.has(id));
    return (
      <span className="lane-toggle-btns">
        <button
          className="lane-btn"
          title={allExpanded ? 'Collapse all in lane' : 'Expand all in lane'}
          onClick={(e) => handleToggleLane(e, allExpanded, ids)}
        >{allExpanded ? <Icon name="chevron-right" size={12} /> : <Icon name="chevron-down" size={12} />}</button>
      </span>
    );
  };

  // ---------------------------------------------------------------------------
  // Type/status filter: compute hidden status set from bucket indices
  // ---------------------------------------------------------------------------
  const hiddenStatuses = useMemo<Set<ArtifactStatus>>(() => {
    if (hiddenStatusBuckets.size === 0) return new Set();
    const result = new Set<ArtifactStatus>();
    hiddenStatusBuckets.forEach(idx => {
      const bucket = STATUS_BUCKETS[idx];
      if (bucket) bucket.statuses.forEach(s => result.add(s));
    });
    return result;
  }, [hiddenStatusBuckets]);

  const hasActiveFilters = hiddenTypes.size > 0 || hiddenStatuses.size > 0 || hiddenLineCategories.size > 0;

  // ---------------------------------------------------------------------------
  // Focus-mode filtering: when focus mode is active, show only tree members.
  // Type/status filters also applied here.
  // Also determines the effective highlight set for dependency arrows.
  // ---------------------------------------------------------------------------
  const displayArtifacts = useMemo(() => {
    let result = visibleArtifacts;

    // Focus mode filter
    if (focusTreeIds) {
      result = result.filter(a => focusTreeIds.has(a.id));
    }

    // Type/status filter (skip if no active filters)
    if (hasActiveFilters) {
      result = result.filter(a => {
        if (hiddenTypes.has(a.type)) return false;
        if (hiddenStatuses.has(a.status)) return false;
        return true;
      });
    }

    // Lane hiding: remove cards in hidden lanes and shift x-positions
    if (hiddenLanes.size > 0) {
      result = result.filter(a => !laneLayout.hiddenCardTypes.has(a.type));

      if (laneXOffsets) {
        result = result.map(a => {
          const laneKey = laneXOffsets.typeToLane.get(a.type);
          const dx = laneKey ? (laneXOffsets.offsets.get(laneKey) ?? 0) : 0;
          if (dx === 0) return a;
          return { ...a, position: { ...a.position, x: a.position.x + dx } };
        });
      }
    }

    // ── Tree-nest visual-plan cards beneath their parent ──
    // If a plan's metadata.plan.sourceArtifactId points to a parent that's
    // currently visible, reposition the plan to render directly below that
    // parent at indented position + reduced width — giving a clear visual
    // "this belongs to that" hierarchy. Plans without a parent reference
    // (or whose parent is hidden/filtered) stay in their Discovery position.
    // CSS class .artifact-card.tree-nested provides the visual treatment.
    if (childPlanMap && childPlanMap.size > 0) {
      result = result.map(a => {
        if (a.type !== 'visual-plan') return a;
        const meta = a.metadata as { plan?: { sourceArtifactId?: string } } | undefined;
        const parentId = meta?.plan?.sourceArtifactId;
        if (!parentId) return a;
        const parent = result.find(b => b.id === parentId);
        if (!parent) return a; // parent not currently visible — keep Discovery position
        const TREE_INSET = 20;
        // Use nullish coalescing to prevent TypeError crashes when
        // artifact size or position is undefined (fresh / incomplete data).
        const parentW = parent.size?.width ?? 280;
        const parentX = parent.position?.x ?? 0;
        const parentY = parent.position?.y ?? 0;
        const parentH = parent.size?.height ?? 100;
        const planH = a.size?.height ?? 100;
        // Clamp width so the plan card stays within the parent's horizontal
        // bounds (prevents overflow into adjacent lanes) and doesn't exceed
        // a reasonable max for legibility.  The parent.size.width cap prevents
        // overflow when the parent card is narrower than the plan minimum.
        const planWidth = Math.min(
          280,
          parentW,
          Math.max(120, parentW - TREE_INSET * 2),
        );
        // Keep right edge inside parent bounds; shift x left if needed.
        let planX = parentX + TREE_INSET;
        if (planX + planWidth > parentX + parentW) {
          planX = Math.max(
            parentX,
            parentX + parentW - planWidth,
          );
        }
        return {
          ...a,
          position: {
            x: planX,
            y: parentY + parentH + TREE_PLAN_OFFSET_Y,
          },
          size: {
            width: planWidth,
            height: Math.max(TREE_PLAN_MIN_HEIGHT, planH * TREE_PLAN_SCALE),
          },
        };
      });
    }

    return result;
  }, [visibleArtifacts, focusTreeIds, hasActiveFilters, hiddenTypes, hiddenStatuses, hiddenLanes, laneLayout, laneXOffsets, childPlanMap]);

  // When in mindmap mode, recompute positions using the tree layout engine.
  // In lanes mode, pass through displayArtifacts unchanged.
  // The mind map and 3D corpus show every artifact (the lanes' expand/collapse
  // and lane hiding don't apply there), but honour focus mode and filters.
  const mindmapSource = useMemo(() => {
    if (layoutMode === 'lanes') return displayArtifacts;
    return artifacts.filter(a =>
      (!focusTreeIds || focusTreeIds.has(a.id))
      && (!hasActiveFilters || (!hiddenTypes.has(a.type) && !hiddenStatuses.has(a.status))));
  }, [layoutMode, displayArtifacts, artifacts, focusTreeIds, hasActiveFilters, hiddenTypes, hiddenStatuses]);

  const mindmapUi = useMindmapInteraction({
    active: layoutMode === 'mindmap',
    artifacts: mindmapSource,
    selectedId,
    centerOnId,
    onSelect,
    onOpenDetail,
    onRefineWithAI,
    onElicit,
    zoom,
    pan,
    setPan,
    viewport: viewportSize,
  });
  // "Problems only" is shared: the mind map prunes to problem paths, the
  // 3D corpus fades everything else.
  const problemIds = useMemo(
    () => (mindmapUi.problemsOnly && layoutMode === 'corpus3d'
      ? new Set(problemBranches(mindmapSource).map(a => a.id))
      : null),
    [mindmapUi.problemsOnly, layoutMode, mindmapSource],
  );
  // The 3D graph follows the mind map's folds: folded-away cards are hidden
  // there too, and keyboard moves walk the same (folded) tree.
  const corpusTree = useMemo(
    () => (layoutMode === 'corpus3d' ? computeMindmap(mindmapSource, { collapsed: mindmapUi.folds }) : null),
    [layoutMode, mindmapSource, mindmapUi.folds],
  );
  const corpusArtifacts = useMemo(
    () => (corpusTree ? mindmapSource.filter(a => corpusTree.info.get(a.id)?.visible !== false) : mindmapSource),
    [corpusTree, mindmapSource],
  );
  // Kept here (Canvas stays mounted) so they survive switching views.
  const [corpusLegend, setCorpusLegend] = useState<LegendFilter>(EMPTY_LEGEND_FILTER);
  const corpusCameraRef = useRef<CorpusCamera | null>(null);
  const mindmap = mindmapUi.layout;
  const finalArtifacts = mindmap ? mindmap.nodes : displayArtifacts;
  const mindmapColumns = mindmap?.columns ?? EMPTY_COLUMNS;
  const mindmapGroups = mindmap?.groups ?? EMPTY_GROUPS;
  const mindmapPinned = mindmap != null && headersArePinned(mindmapColumns, pan.y, zoom);

  // Pan to center on an artifact and briefly flash it when centerOnId is set
  useEffect(() => {
    if (!centerOnId) return;
    // Use adjusted positions so centering matches the visible card location.
    // In the mind map a folded card is unfolded first; this effect re-runs
    // with the new layout once it is visible.
    const mmLayout = mindmapUi.layout;
    const art = mmLayout
      ? mmLayout.nodes.find(a => a.id === centerOnId)
      : visibleArtifacts.find(a => a.id === centerOnId) || artifacts.find(a => a.id === centerOnId);
    if (!art || !canvasRef.current) return;

    const viewportW = canvasRef.current.clientWidth;
    const viewportH = canvasRef.current.clientHeight;
    const newPanX = viewportW / 2 - (art.position.x + art.size.width / 2) * zoom;
    const newPanY = viewportH / 2 - (art.position.y + art.size.height / 2) * zoom;

    setPan({ x: newPanX, y: newPanY });
    setFlashId(centerOnId);
    onCentered?.();

    const t = setTimeout(() => setFlashId(null), 1200);
    return () => clearTimeout(t);
  }, [centerOnId, mindmapUi.layout]); // eslint-disable-line react-hooks/exhaustive-deps

  // The mindmap tree can be much taller than the lanes layout; size the
  // content layer (and the arrows SVG inside it) to whichever is in use.
  const contentSize = useMemo(() => {
    if (!mindmap) return canvasContentSize;
    let maxRight = 0;
    let maxBottom = 0;
    for (const a of mindmap.nodes) {
      maxRight = Math.max(maxRight, a.position.x + a.size.width);
      maxBottom = Math.max(maxBottom, a.position.y + a.size.height);
    }
    return {
      width: Math.max(canvasContentSize.width, maxRight + 200),
      height: Math.max(canvasContentSize.height, maxBottom + 200),
    };
  }, [mindmap, canvasContentSize]);

  // Lane head counts: displayed artifacts whose card sits inside the lane's
  // horizontal bounds. Counted by position, not cardTypes, because types
  // outside every lane's cardTypes (risks, retrospective, …) still render
  // inside a lane and the count must match what the user sees.
  const laneCounts = useMemo(() => {
    const counts = new Map<string, number>(LANE_DEFS.map(lane => [lane.key, 0]));
    for (const lane of LANE_DEFS) {
      const pos = laneLayout.positions[lane.key];
      if (!pos || !pos.visible) continue;
      const right = pos.left + (lane.key === 'implementation' ? implLaneWidth : pos.width);
      counts.set(lane.key, displayArtifacts.filter(a => a.position.x >= pos.left && a.position.x < right).length);
    }
    return counts;
  }, [displayArtifacts, laneLayout.positions, implLaneWidth]);

  // Auto fit-to-view in mindmap mode while the user has no saved mindmap
  // view. The fitted view is reported up, which makes the slot custom, so
  // this runs once; afterwards re-entering mindmap restores the saved view
  // and the user's own zoom/pan is never overwritten.
  useEffect(() => {
    if (layoutMode !== 'mindmap') return;
    if (hasCustomMindmapView) return;
    if (finalArtifacts.length === 0) return;
    const el = canvasRef.current;
    if (!el) return;
    const vpW = el.clientWidth;
    const vpH = el.clientHeight;
    if (vpW === 0 || vpH === 0) return;


    let minX = Infinity, minY = Infinity, maxX = 0, maxY = 0;
    for (const a of finalArtifacts) {
      const ax = a.position?.x ?? 0;
      const ay = a.position?.y ?? 0;
      const aw = a.size?.width ?? 170;
      const ah = a.size?.height ?? 72;
      if (ax < minX) minX = ax;
      if (ay < minY) minY = ay;
      if (ax + aw > maxX) maxX = ax + aw;
      if (ay + ah > maxY) maxY = ay + ah;
    }
    // Include the column headers so they're not clipped
    for (const col of mindmapColumns) {
      if (col.y < minY) minY = col.y;
    }
    const contentW = maxX - minX;
    const contentH = maxY - minY;
    if (contentW === 0 || contentH === 0) return;
    const FIT_PADDING = 80;
    const fitZoomW = (vpW - FIT_PADDING * 2) / contentW;
    const fitZoomH = (vpH - FIT_PADDING * 2) / contentH;
    const fitZoom = Math.max(0.25, Math.min(1, Math.min(fitZoomW, fitZoomH)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const panX = vpW / 2 - centerX * fitZoom;
    const panY = vpH / 2 - centerY * fitZoom;
    setZoom(fitZoom);
    setPan({ x: panX, y: panY });
  }, [layoutMode, finalArtifacts]); // eslint-disable-line react-hooks/exhaustive-deps

  // In focus mode use the tree for arrow highlighting; otherwise use single-hop connectedIds
  // In the mind map, hovering a card (with nothing selected) lights up its branch.
  const arrowHighlightIds = focusTreeIds ?? connectedIds ?? mindmapUi.branchIds;

  // Set of visual-plan artifact ids whose position has been overridden to
  // render beneath their parent. Pass from App via `childPlanMap` (parent → plan).
  // We invert it here so the artifact-render loop can do a Set.has lookup per id.
  //
  // IMPORTANT: only include plans whose parent is currently visible.  App
  // computes `childPlanMap` from ALL artifacts (including ones filtered out by
  // focus mode / type filters / hidden lanes), so we have to intersect with
  // `displayArtifacts` here.  Without this intersection, plans whose parent
  // is hidden still get the `.tree-nested` CSS class even though their position
  // was NOT overridden (the position branch correctly returns `a` unchanged
  // when `parent` isn't found).  Mismatched class + position looks broken.
  const treeNestedPlanIds = useMemo(() => {
    if (!childPlanMap) return new Set<string>();
    const ids = new Set<string>();
    for (const [parentId, planId] of childPlanMap.entries()) {
      if (displayArtifacts.some(a => a.id === parentId)) {
        ids.add(planId);
      }
    }
    return ids;
  }, [childPlanMap, displayArtifacts]);

  // Look up the plan id (if any) whose sourceArtifactId == artifact.id.
  // Passed to ArtifactCard so the "Show Plan" shortcut button on the parent
  // header can open the modal without going through child lookups again.
  const childPlanFor = useCallback(
    (id: string): string | undefined => childPlanMap?.get(id),
    [childPlanMap]
  );

  // Search match IDs now come from the SearchBox component via props.
  // Provide a stable default so downstream code doesn't need to null-check.
  const effectiveSearchMatchIds = searchMatchIds ?? new Set<string>();

  return (
    <div
      ref={canvasRef}
      className={`canvas ${isPanning ? 'panning' : ''} ${focusMode ? 'focus-mode' : ''} ${layoutMode === 'mindmap' ? 'mindmap-mode' : ''} ${layoutMode === 'mindmap' && zoom < MINDMAP_FAR_ZOOM ? 'mindmap-lod-far' : ''}`}
      tabIndex={0}
      {...(layoutMode === 'mindmap' ? {
        role: 'tree',
        'aria-label': 'Artifact hierarchy. With a card selected, arrow keys move through the tree, Space folds, Enter opens.',
        'aria-activedescendant': selectedId && mindmap?.info.get(selectedId)?.visible ? mindmapNodeDomId(selectedId) : undefined,
      } : {})}
      onKeyDown={handleKeyDown}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onDoubleClick={handleCanvasDoubleClick}
      onContextMenu={handleContextMenu}
    >
      {layoutMode === 'corpus3d' ? (
        <Corpus3DView
          artifacts={corpusArtifacts}
          onSelect={onSelect}
          onOpenDetail={onOpenDetail}
          selectedId={selectedId}
          searchMatchIds={effectiveSearchMatchIds}
          centerOnId={centerOnId}
          problemIds={problemIds}
          problemsOnly={mindmapUi.problemsOnly}
          onToggleProblems={() => mindmapUi.setProblemsOnly(!mindmapUi.problemsOnly)}
          legend={corpusLegend}
          onLegendChange={setCorpusLegend}
          initialCamera={corpusCameraRef.current}
          onCameraChange={camera => { corpusCameraRef.current = camera; }}
        />
      ) : (
      <div
        ref={contentRef}
        className="canvas-content"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          width: contentSize.width,
          height: contentSize.height,
          ['--canvas-zoom' as string]: zoom,
        }}
      >
        {/* Mindmap column + group headers (in content, so they pan/zoom and screenshot). */}
        {layoutMode === 'mindmap' && (
          <MindmapHeaders columns={mindmapColumns} groups={mindmapGroups} hidden={mindmapPinned} />
        )}

        {/* Dependency arrows layer - only for displayed artifacts */}
        <DependencyArrows artifacts={finalArtifacts} highlightedIds={arrowHighlightIds} layoutMode={layoutMode} hiddenLineCategories={hiddenLineCategories} />
        
        {/* Render visible artifacts with absolute positioning */}
        {mindmap && finalArtifacts.map(artifact => (
          <MindmapCard
            key={artifact.id}
            artifact={artifact}
            info={mindmap.info.get(artifact.id)}
            isSelected={artifact.id === selectedId}
            isFlashing={artifact.id === flashId}
            isDimmed={!focusMode && connectedIds != null && !connectedIds.has(artifact.id)}
            isSearchMatch={effectiveSearchMatchIds.has(artifact.id)}
            inBranch={!selectedId && (mindmapUi.branchIds?.has(artifact.id) ?? false)}
            childPlanId={childPlanFor(artifact.id)}
            onShowPlan={onShowPlan}
            onSelect={onSelect}
            onOpenDetail={onOpenDetail}
            onUpdate={onUpdate}
            onRefineWithAI={onRefineWithAI}
            onElicit={onElicit}
            onToggleFold={mindmapUi.toggleFold}
            onHover={mindmapUi.setHovered}
            isPicked={mindmapUi.picked.has(artifact.id)}
            onTogglePick={mindmapUi.togglePick}
            onDropCard={mindmapUi.dropCard}
          />
        ))}
        {!mindmap && finalArtifacts.map(artifact => (
          <ArtifactCard
            key={artifact.id}
            artifact={artifact}
            isSelected={artifact.id === selectedId}
            isExpanded={expandedIds.has(artifact.id)}
            expandedCategories={expandedCategories.get(artifact.id)}
            isFlashing={artifact.id === flashId}
            isDimmed={!focusMode && connectedIds != null && !connectedIds.has(artifact.id)}
            isSearchMatch={effectiveSearchMatchIds.has(artifact.id)}
            treeNested={treeNestedPlanIds.has(artifact.id)}
            childPlanId={childPlanFor(artifact.id)}
            onShowPlan={onShowPlan}
            onSelect={onSelect}
            onUpdate={onUpdate}
            onOpenDetail={onOpenDetail}
            onToggleExpand={onToggleExpand}
            onToggleCategoryExpand={onToggleCategoryExpand}
            isStoryExpanded={expandedStoryIds.has(artifact.id)}
            onToggleStoryExpand={handleToggleStoryExpand}
            onRefineWithAI={onRefineWithAI}
            onElicit={onElicit}
          />
        ))}

        {/* ── Lane chrome (column view only) ── */}
        {layoutMode === 'lanes' && (<>
        {/* Column headers for visual guidance - BMAD workflow phases */}
        <div className="column-headers">
          {LANE_DEFS.map((lane, laneIndex) => {
            const pos = laneLayout.positions[lane.key];
            if (!pos) return null;
            if (!pos.visible) {
              // Hidden lane: render a collapsed indicator tab
              return (
                <button
                  key={`hidden-${lane.key}`}
                  className={`lane-hidden-tab ${lane.key}`}
                  style={{ left: pos.left }}
                  title={`Show ${lane.key} lane`}
                  onClick={() => handleShowHiddenLane(lane.key)}
                >
                  <Icon name="chevron-right" size={10} />
                  <span className="lane-hidden-tab-label">{lane.key.charAt(0).toUpperCase() + lane.key.slice(1)}</span>
                </button>
              );
            }
            return (
              <div key={lane.key} className={`column-header ${lane.key}`} style={{ left: pos.left + 20 }}>
                <span className="column-header-num" aria-hidden="true">{String(laneIndex + 1).padStart(2, '0')}</span>
                <span className="column-header-label">{lane.key.charAt(0).toUpperCase() + lane.key.slice(1)}</span>
                <span className="column-header-count" title={`${laneCounts.get(lane.key) ?? 0} artifacts in this lane`}>{laneCounts.get(lane.key) ?? 0}</span>
                {renderLaneButtons(lane.key)}
                <button
                  className="lane-hide-btn"
                  title={`Hide ${lane.key} lane`}
                  onClick={(e) => handleHideLane(e, lane.key)}
                >
                  <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}><Icon name="chevron-right" size={10} /></span>
                </button>
              </div>
            );
          })}
        </div>
        
        {/* Sub-headers showing artifact types */}
        <div className="column-subheaders">
          {laneLayout.positions.discovery?.visible && (
            <div className="column-subheader" style={{ left: laneLayout.positions.discovery.left + 20 }}>Brief / Vision</div>
          )}
          {laneLayout.positions.planning?.visible && (
            <div className="column-subheader" style={{ left: laneLayout.positions.planning.left + 20 }}>PRD / Risks / Reqs</div>
          )}
          {laneLayout.positions.solutioning?.visible && (
            <div className="column-subheader" style={{ left: laneLayout.positions.solutioning.left + 20 }}>Architecture / Decisions / Components</div>
          )}
          {laneLayout.positions.implementation?.visible && (
            <>
              <div className="column-subheader" style={{ left: laneLayout.positions.implementation.left + 20 }}>Epics</div>
              <div className="column-subheader" style={{ left: laneLayout.positions.implementation.left + 340 }}>Stories | Tasks | Use Cases | Tests</div>
            </>
          )}
        </div>
        
        {/* Epic row bands — horizontal swimlanes showing which stories/use-cases belong to each epic */}
        {laneLayout.positions.implementation?.visible && adjustedRowBands.map(({ epic, adjustedRowY, adjustedRowHeight }, i) => {
            const epicMeta = epic.metadata as EpicMetadata;
            const total = epicMeta?.totalStoryCount ?? 0;
            const done = epicMeta?.doneStoryCount ?? 0;
            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
            const subGroups = epicMeta?.subGroups;
            const isEpicExpanded = expandedIds.has(epic.id);
            // Band wraps around the cards with visible margin from lane edges.
            // Cards are inset 20px from the lane left; band sits 10px outside cards.
            const BAND_H_INSET = 10;
            const BAND_V_INSET = 6;
            const implPos = laneLayout.positions.implementation;
            const bandLeft = implPos.left + BAND_H_INSET;
            const bandWidth = implLaneWidth - BAND_H_INSET * 2;
            return (
              <div
                key={`row-band-${epic.id}`}
                className={`epic-row-band ${i % 2 === 0 ? 'even' : 'odd'}`}
                style={{
                  top: adjustedRowY + BAND_V_INSET,
                  height: Math.max(0, adjustedRowHeight - BAND_V_INSET * 2),
                  left: bandLeft,
                  width: bandWidth,
                  right: 'unset',
                }}
              >
                {isEpicExpanded && subGroups?.useCases && (
                  <div
                    className="epic-subgroup-label"
                    style={{
                      left: subGroups.useCases.x - bandLeft,
                      top: (subGroups.useCases.y - (epic.rowY ?? 0)) - 28,
                      width: subGroups.useCases.width,
                    }}
                  >
                    Use Cases
                  </div>
                )}
                {isEpicExpanded && subGroups?.risks && (
                  <div
                    className="epic-subgroup-label"
                    style={{
                      left: subGroups.risks.x - bandLeft,
                      top: (subGroups.risks.y - (epic.rowY ?? 0)) - 28,
                      width: subGroups.risks.width,
                    }}
                  >
                    Risks
                  </div>
                )}
                {isEpicExpanded && subGroups?.testing && (
                  <div
                    className="epic-subgroup-label"
                    style={{
                      left: subGroups.testing.x - bandLeft,
                      top: (subGroups.testing.y - (epic.rowY ?? 0)) - 28,
                      width: subGroups.testing.width,
                    }}
                  >
                    Testing
                  </div>
                )}
                {isEpicExpanded && subGroups?.stories && (
                  <div
                    className="epic-subgroup-label"
                    style={{
                      left: subGroups.stories.x - bandLeft,
                      top: (subGroups.stories.y - (epic.rowY ?? 0)) - 28,
                      width: subGroups.stories.width,
                    }}
                  >
                    Stories
                  </div>
                )}
                {total > 0 && (
                  <div className="epic-row-progress">
                    <div
                      className="epic-row-progress-fill"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })
        }

        {/* Testing row band — horizontal swimlane for orphan test-strategy / test-case cards */}
        {laneLayout.positions.implementation?.visible && adjustedTestBands.map(({ artifact: ts, adjustedRowY, adjustedRowHeight }) => {
            const BAND_H_INSET = 10;
            const BAND_V_INSET = 6;
            const bandLeft = laneLayout.positions.implementation.left + BAND_H_INSET;
            const bandWidth = implLaneWidth - BAND_H_INSET * 2;
            return (
              <div
                key={`testing-row-band-${ts.id}`}
                className="testing-row-band"
                style={{
                  top: adjustedRowY + BAND_V_INSET,
                  height: Math.max(0, adjustedRowHeight - BAND_V_INSET * 2),
                  left: bandLeft,
                  width: bandWidth,
                  right: 'unset',
                }}
              >
                <div className="testing-row-label">Testing</div>
              </div>
            );
          })
        }

        {/* Swim lane column backgrounds */}
        <div className="swim-lanes">
          {LANE_DEFS.map(lane => {
            const pos = laneLayout.positions[lane.key];
            if (!pos || !pos.visible) return null;
            const w = lane.key === 'implementation' ? implLaneWidth : pos.width;
            return (
              <div
                key={lane.key}
                className={`swim-lane ${lane.key}`}
                style={{ left: pos.left, width: w, top: LANE_TOP, height: laneHeights[lane.key] ?? 200 }}
              />
            );
          })}
        </div>
        </>)}
        {/* ── End lane chrome ── */}
      </div>
      )}
      {/* ── End canvas content ── */}
      
      {/* Interactive minimap for spatial navigation */}
      {showMinimap && layoutMode !== 'corpus3d' && (
        <Minimap
          artifacts={layoutMode === 'mindmap' ? finalArtifacts : artifacts}
          visibleArtifacts={layoutMode === 'mindmap' ? finalArtifacts : visibleArtifacts}
          pan={pan}
          zoom={zoom}
          viewportWidth={viewportSize.width}
          viewportHeight={viewportSize.height}
          onPanTo={setPan}
          selectedId={selectedId}
        />
      )}

      {/* Focus mode indicator */}
      {focusMode && (
        <div className="focus-mode-indicator">
          <span className="focus-mode-label">Focus Mode</span>
          <span className="focus-mode-count">{focusTreeIds ? focusTreeIds.size : 0} cards</span>
          <button className="focus-mode-exit" onClick={() => setFocusMode(false)}>
            <kbd>Esc</kbd> Exit
          </button>
        </div>
      )}

      {/* Mind-map column headers pinned below the toolbar once scrolled away */}
      {mindmapPinned && <PinnedMindmapHeaders columns={mindmapColumns} pan={pan} zoom={zoom} />}

      {/* Actions for the mind map's Ctrl/Cmd-click selection */}
      {layoutMode === 'mindmap' && <PickedActions ui={mindmapUi} />}

      {/* 3D mode bar: the same fold / level / problems controls as the mind map */}
      {layoutMode === 'corpus3d' && (
        <div className="corpus-mode-indicator">
          <span className="mindmap-mode-label">3D Graph</span>
          <span className="mindmap-mode-count" role="status">
            {countOf(corpusArtifacts.length, 'card')}{mindmapSource.length > corpusArtifacts.length ? ` · ${mindmapSource.length - corpusArtifacts.length} folded` : ''}
          </span>
          <MindmapToolbar ui={mindmapUi} />
        </div>
      )}

      {/* Mind-map mode indicator */}
      {layoutMode === 'mindmap' && (
        <div className="mindmap-mode-indicator">
          <span className="mindmap-mode-label">Mind Map</span>
          <span className="mindmap-mode-count" role="status">
            {mindmapUi.problemsOnly
              ? (mindmapUi.problemCount > 0 ? `${countOf(finalArtifacts.length, 'node')} on problem paths` : 'No problems found')
              : `${countOf(finalArtifacts.length, 'node')}${mindmapUi.hiddenCount > 0 ? ` · ${mindmapUi.hiddenCount} folded` : ''}`}
          </span>
          <MindmapToolbar ui={mindmapUi} />
          <button className="mindmap-mode-exit" onClick={handleExitMindmapMode}>
            <kbd>L</kbd> Exit
          </button>
        </div>
      )}

      {/* Type/status filter bar */}
      {showFilterBar && (
        <div className="filter-bar">
          <div className="filter-bar-section">
            <span className="filter-bar-label">Types</span>
            <div className="filter-bar-buttons">
              {FILTER_TYPE_GROUPS.map(group => (
                <span key={group.label} className="filter-group">
                  {group.types.map(t => {
                    const active = !hiddenTypes.has(t);
                    return (
                      <button
                        key={t}
                        className={`filter-btn type-filter ${t} ${active ? 'active' : 'inactive'}`}
                        title={`${active ? 'Hide' : 'Show'} ${FILTER_TYPE_LABELS[t]}`}
                        onClick={() => handleToggleHiddenType(t)}
                      >
                        {FILTER_TYPE_LABELS[t]}
                      </button>
                    );
                  })}
                </span>
              ))}
            </div>
          </div>
          <div className="filter-bar-section">
            <span className="filter-bar-label">Status</span>
            <div className="filter-bar-buttons">
              {STATUS_BUCKETS.map((bucket, idx) => {
                const active = !hiddenStatusBuckets.has(idx);
                return (
                  <button
                    key={bucket.label}
                    className={`filter-btn status-filter ${active ? 'active' : 'inactive'}`}
                    title={`${active ? 'Hide' : 'Show'} ${bucket.label} (${bucket.statuses.join(', ')})`}
                    onClick={() => handleToggleHiddenStatus(idx)}
                  >
                    {bucket.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="filter-bar-section">
            <span className="filter-bar-label">Lines</span>
            <div className="filter-bar-buttons">
              {LINE_CATEGORIES.map(cat => {
                const active = !hiddenLineCategories.has(cat.key);
                return (
                  <button
                    key={cat.key}
                    className={`filter-btn line-filter ${cat.key} ${active ? 'active' : 'inactive'}`}
                    title={`${active ? 'Hide' : 'Show'} ${cat.label} lines`}
                    onClick={() => handleToggleHiddenLineCategory(cat.key)}
                  >
                    <span className={`line-swatch ${cat.key}`} />
                    {cat.label}
                  </button>
                );
              })}
            </div>
          </div>
          {hasActiveFilters && (
            <button
              className="filter-bar-clear"
              onClick={handleClearAllFilters}
            >
              Clear all
            </button>
          )}
          <div className="filter-bar-count">
            {finalArtifacts.length}/{visibleArtifacts.length} visible
          </div>
        </div>
      )}

      {/* Zoom controls */}
      <div className="zoom-controls">
        {layoutMode !== 'corpus3d' && (<>
        <button onClick={() => setZoom(z => Math.min(2, z * 1.2))}>+</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button onClick={() => setZoom(z => Math.max(0.25, z * 0.8))}>−</button>
        </>)}
        <button
          className={`mindmap-toggle ${layoutMode !== 'lanes' ? 'active' : ''}`}
          title={
            layoutMode === 'lanes' ? 'Switch to mind map (L)' :
            layoutMode === 'mindmap' ? 'Switch to 3D corpus (L)' :
            'Switch to lane view (L)'
          }
          onClick={() => {
            // Persist (zoom, pan) across layout-mode switches:
            // cycling into another view (mindmap / corpus3d / lanes) deliberately
            // keeps the user's position on the board.  The seeded initial state
            // recomputes from `vscode.getState` whenever Canvas remounts, so a
            // navigation remount (e.g. from another webview surface) restores
            // the same view.  Press `0` to reset view explicitly.
            setLayoutMode(m => {
              if (m === 'lanes') return 'mindmap';
              if (m === 'mindmap') return 'corpus3d';
              return 'lanes';
            });
          }}
        >
          <Icon name="split" size={14} />
        </button>
        {layoutMode !== 'corpus3d' && (<>
        <button
          className="minimap-toggle"
          title={showMinimap ? 'Hide minimap' : 'Show minimap'}
          onClick={() => setShowMinimap(v => !v)}
        >
          <Icon name="search" size={14} />
        </button>
        <button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>Reset</button>
        </>)}
      </div>

      {/* Pan instructions – collapsible */}
      <div className={`canvas-hint${showHint ? '' : ' collapsed'}`}>
        <button
          className="canvas-hint-toggle"
          onClick={() => setShowHint(v => !v)}
          title={showHint ? 'Hide keyboard shortcuts' : 'Show keyboard shortcuts'}
          aria-expanded={showHint}
          aria-label="Canvas keyboard shortcuts"
        >
          <span className="canvas-hint-icon">&#9000;</span>
          {!showHint && <span className="canvas-hint-label">Keys</span>}
        </button>
        {showHint && layoutMode === 'corpus3d' && (
          <div className="canvas-hint-items">
            <span className="canvas-hint-item"><kbd>Drag</kbd> Rotate</span>
            <span className="canvas-hint-item"><kbd>Right-drag</kbd> Pan</span>
            <span className="canvas-hint-item"><kbd>Scroll</kbd> Zoom</span>
            <span className="canvas-hint-item"><kbd>Click</kbd> Select</span>
            <span className="canvas-hint-item"><kbd>Double-click</kbd> Open</span>
            <span className="canvas-hint-item"><kbd>Arrows</kbd> Move selection</span>
            <span className="canvas-hint-item"><kbd>L</kbd> Lanes</span>
            <span className="canvas-hint-item"><kbd>/</kbd> Search</span>
            <span className="canvas-hint-item"><kbd>Esc</kbd> Deselect</span>
          </div>
        )}
        {showHint && layoutMode !== 'corpus3d' && (
          <div className="canvas-hint-items">
            <span className="canvas-hint-item"><kbd>Drag</kbd> Pan</span>
            <span className="canvas-hint-item"><kbd>Scroll</kbd> Pan</span>
            <span className="canvas-hint-item"><kbd>Ctrl+Scroll</kbd> Zoom</span>
            <span className="canvas-hint-item"><kbd>Arrows</kbd> {layoutMode === 'mindmap' && selectedId ? 'Move in tree' : 'Pan'}</span>
            {layoutMode === 'mindmap' && (<>
              <span className="canvas-hint-item"><kbd>Space</kbd> Fold</span>
              <span className="canvas-hint-item"><kbd>R</kbd>/<kbd>E</kbd>/<kbd>D</kbd> Refine/Elicit/Docs</span>
              <span className="canvas-hint-item"><kbd>Ctrl+Click</kbd> Pick</span>
            </>)}
            <span className="canvas-hint-item"><kbd>+/−</kbd> Zoom</span>
            <span className="canvas-hint-item"><kbd>0</kbd> Reset</span>
            <span className="canvas-hint-item"><kbd>M</kbd> Minimap</span>
            <span className="canvas-hint-item"><kbd>F</kbd> Focus</span>
            <span className="canvas-hint-item"><kbd>T</kbd> Filters</span>
            <span className="canvas-hint-item"><kbd>L</kbd> {layoutMode === 'lanes' ? 'Mind Map' : layoutMode === 'mindmap' ? '3D Corpus' : 'Lanes'}</span>
            <span className="canvas-hint-item"><kbd>/</kbd> Search</span>
            <span className="canvas-hint-item"><kbd>Esc</kbd> {focusMode ? 'Exit focus' : showFilterBar ? 'Close filters' : 'Deselect'}</span>
          </div>
        )}
      </div>
      {/* Screenshot capture overlay */}
      {capturing && (
        <div className="canvas-capture-overlay">
          <div className="canvas-capture-spinner" />
          <span className="canvas-capture-label">{captureProgress || 'Exporting canvas…'}</span>
        </div>
      )}
    </div>
  );
}
